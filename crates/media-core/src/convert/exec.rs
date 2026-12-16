//! Planning and running a conversion, and the preview copy.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use super::target::{Target, remux_options};
use crate::encoders::{Availability, EncoderSupport, VideoCodec, encoder_fits};
use crate::encoding::{AudioCodec, Quality, VideoEncoder};
use crate::error::{MediaError, Result};
use crate::ffmpeg::{Ffmpeg, ProgressClock, StdinMode, run_lines};
use crate::frames::cut_maps;
use crate::media_info::{Container, MediaInfo};
use crate::naming::sanitize_stem;
use crate::output::{
    TempFiles, check_writable, move_into_place, sweep_stale_temps, would_overwrite_source,
};

/// What the user asked for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionRequest {
    pub target: Target,
    pub output_dir: PathBuf,
    /// The output name without its extension; empty for the default.
    #[serde(default)]
    pub file_stem: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionPlan {
    pub input: PathBuf,
    pub demuxer: String,
    pub target: Target,
    pub container: Container,
    pub output: PathBuf,
    pub file_name: String,
    /// A file with the output's name already exists and would be replaced.
    pub conflict: bool,
    pub video_encoder: Option<VideoEncoder>,
    pub audio_codec: Option<AudioCodec>,
    /// Why the conversion cannot run on this computer, such as a missing encoder.
    pub unavailable: Option<String>,
    /// Streams the output leaves out, in words.
    pub left_out: Vec<String>,
    pub duration_secs: Option<f64>,
    #[serde(skip)]
    streams: Streams,
}

/// Which streams the output reads.
#[derive(Debug, Clone, Default, PartialEq)]
struct Streams {
    video: Option<usize>,
    audio: Option<usize>,
    cover: Option<usize>,
    /// Height to scale to; `None` keeps the source's.
    scale_to: Option<u32>,
    out_height: u32,
    /// A remux copies HEVC, which MP4 and MOV must tag `hvc1` for Apple's players.
    copy_hevc: bool,
}

impl ConversionPlan {
    pub fn is_ready(&self) -> bool {
        self.unavailable.is_none()
    }
}

/// The default output name: the source's name, or `name (converted)` when the output would
/// otherwise be the source itself.
fn default_stem(info: &MediaInfo, container: Container, output_dir: &Path) -> String {
    let stem = info
        .path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let candidate = output_dir.join(format!("{stem}.{}", container.extension()));
    if would_overwrite_source(&candidate, &info.path) {
        format!("{stem} (converted)")
    } else {
        stem
    }
}

/// Checks `request` against `info` and this computer's encoders, and names the output.
pub fn plan_conversion(
    info: &MediaInfo,
    encoders: Option<&EncoderSupport>,
    request: &ConversionRequest,
) -> Result<ConversionPlan> {
    if !request.output_dir.is_dir() {
        return Err(MediaError::OutputFolderNotWritable(
            request.output_dir.clone(),
        ));
    }
    let container = request.target.container();
    let mut streams = Streams {
        out_height: info.video.as_ref().map_or(0, |v| v.height),
        ..Streams::default()
    };
    let mut video_encoder = None;
    let mut audio_codec = None;
    let mut unavailable = None;
    let mut left_out = Vec::new();
    match &request.target {
        Target::Remux { container } => {
            let option = remux_options(info)
                .into_iter()
                .find(|o| o.container == *container)
                .ok_or_else(|| {
                    MediaError::InvalidSettings(format!(
                        "the streams of this file cannot be copied into {}",
                        container.extension().to_uppercase()
                    ))
                })?;
            left_out = option.left_out;
            streams.video = info.video.as_ref().map(|v| v.index);
            streams.copy_hevc = info.video.as_ref().is_some_and(|v| v.codec == "hevc");
        }
        Target::Video {
            format,
            codec,
            resolution,
            quality: _,
            audio,
        } => {
            let video = info.video.as_ref().ok_or_else(|| {
                MediaError::InvalidSettings("this file has no video to convert".into())
            })?;
            if !format.codecs().contains(codec) {
                return Err(MediaError::InvalidSettings(format!(
                    "{} cannot hold {}",
                    container.extension().to_uppercase(),
                    codec.label()
                )));
            }
            if let Some(height) = resolution.height() {
                if height > video.height {
                    return Err(MediaError::InvalidSettings(
                        "video is never upscaled; choose the source's resolution or lower".into(),
                    ));
                }
                if height < video.height {
                    streams.scale_to = Some(height);
                    streams.out_height = height;
                }
            }
            if let Some(audio) = audio
                && !format.audio_codecs().contains(audio)
            {
                return Err(MediaError::InvalidSettings(format!(
                    "{} cannot hold this audio codec",
                    container.extension().to_uppercase()
                )));
            }
            streams.video = Some(video.index);
            audio_codec = (!info.audio.is_empty())
                .then(|| audio.unwrap_or_else(|| format.audio_codec(*codec)));
            match choose_encoder(*codec, video, encoders) {
                Ok(encoder) => video_encoder = Some(encoder),
                Err(reason) => unavailable = Some(reason),
            }
            if info.other_stream_count > 0 {
                left_out.push(format!(
                    "{} other stream(s) (subtitles or data)",
                    info.other_stream_count
                ));
            }
        }
        Target::Audio { format, quality: _ } => {
            let audio = info.audio.first().ok_or_else(|| {
                MediaError::InvalidSettings("this file has no audio to convert".into())
            })?;
            streams.audio = Some(audio.index);
            audio_codec = Some(format.codec(&audio.codec));
            if format.holds_cover_art() {
                streams.cover = info.cover_art_stream;
            }
            if info.video.is_some() {
                left_out.push("the video".to_owned());
            }
            if info.audio.len() > 1 {
                left_out.push(format!("{} more audio stream(s)", info.audio.len() - 1));
            }
        }
    }

    let stem = if request.file_stem.trim().is_empty() {
        default_stem(info, container, &request.output_dir)
    } else {
        request.file_stem.clone()
    };
    let file_name = format!("{}.{}", sanitize_stem(&stem), container.extension());
    let output = request.output_dir.join(&file_name);
    if would_overwrite_source(&output, &info.path) {
        return Err(MediaError::WouldOverwriteSource(output));
    }
    Ok(ConversionPlan {
        input: info.path.clone(),
        demuxer: info.demuxer.clone(),
        target: request.target.clone(),
        container,
        conflict: output.symlink_metadata().is_ok(),
        output,
        file_name,
        video_encoder,
        audio_codec,
        unavailable,
        left_out,
        duration_secs: info.duration_secs,
        streams,
    })
}

/// The encoder for `codec`: VP9 and AV1 always; H.264 and HEVC only through an operating-system
/// encoder that works here and suits the source.
fn choose_encoder(
    codec: VideoCodec,
    video: &crate::media_info::VideoStream,
    encoders: Option<&EncoderSupport>,
) -> std::result::Result<VideoEncoder, String> {
    match codec {
        VideoCodec::Vp9 => Ok(VideoEncoder::Vp9),
        VideoCodec::Av1 => Ok(VideoEncoder::Av1),
        VideoCodec::H264 | VideoCodec::Hevc => {
            let availability = encoders.and_then(|e| e.for_codec(codec)).ok_or_else(|| {
                format!("The {} encoders have not been checked yet", codec.label())
            })?;
            match availability {
                Availability::Available { encoder } => {
                    encoder_fits(encoder, video)?;
                    Ok(VideoEncoder::Os {
                        encoder: encoder.clone(),
                    })
                }
                Availability::Unavailable { reason } | Availability::Unknown { reason } => {
                    Err(reason.clone())
                }
            }
        }
    }
}

/// The FFmpeg arguments that write `plan` to `dest`.
fn conversion_args(plan: &ConversionPlan, dest: &Path) -> Vec<OsString> {
    // No `-nostdin`: the run's stdin is piped so that a cancel can ask FFmpeg to finish with `q`.
    let mut args: Vec<String> = ["-hide_banner", "-nostats", "-loglevel", "error"]
        .map(String::from)
        .to_vec();
    args.extend(["-progress".into(), "pipe:1".into()]);
    if let Some(encoder) = &plan.video_encoder {
        args.extend(encoder.input_args());
    }
    args.extend(["-f".into(), plan.demuxer.clone(), "-i".into()]);
    let mut out: Vec<OsString> = args.into_iter().map(Into::into).collect();
    out.push(plan.input.clone().into());

    let mut rest: Vec<String> = Vec::new();
    let streams = &plan.streams;
    match &plan.target {
        Target::Remux { .. } => {
            rest.extend(cut_maps(streams.video));
            rest.extend(["-c".into(), "copy".into()]);
        }
        Target::Video { quality, .. } => {
            rest.extend(cut_maps(streams.video));
            let mut filters = Vec::new();
            if let Some(height) = streams.scale_to {
                filters.push(format!("scale=-2:{height}"));
            }
            if let Some(encoder) = &plan.video_encoder {
                if let Some(suffix) = encoder.filter_suffix() {
                    filters.push(suffix.to_owned());
                }
                if !filters.is_empty() {
                    rest.extend(["-vf".into(), filters.join(",")]);
                }
                rest.extend(encoder.output_args(*quality, streams.out_height));
            }
            if let Some(audio) = plan.audio_codec {
                rest.extend(audio.output_args(*quality));
            }
        }
        Target::Audio { quality, .. } => {
            if let Some(audio) = streams.audio {
                rest.extend(["-map".into(), format!("0:{audio}")]);
            }
            match streams.cover {
                Some(cover) => rest.extend([
                    "-map".into(),
                    format!("0:{cover}"),
                    "-c:v".into(),
                    "copy".into(),
                    "-disposition:v:0".into(),
                    "attached_pic".into(),
                ]),
                None => rest.push("-vn".into()),
            }
            if let Some(audio) = plan.audio_codec {
                rest.extend(audio.output_args(*quality));
            }
            if plan.container == Container::Mp3 {
                rest.extend(["-id3v2_version".into(), "3".into()]);
            }
        }
    }
    rest.extend(["-map_metadata".into(), "0".into()]);
    if matches!(
        plan.container,
        Container::Mp4 | Container::Mov | Container::M4a
    ) {
        rest.extend(["-movflags".into(), "+faststart".into()]);
        let hevc = match &plan.video_encoder {
            Some(encoder) => encoder.codec() == VideoCodec::Hevc,
            None => false,
        };
        if hevc || streams.copy_hevc {
            rest.extend(["-tag:v".into(), "hvc1".into()]);
        }
    }
    rest.extend(["-f".into(), plan.container.muxer().into()]);
    out.extend(rest.into_iter().map(Into::into));
    out.push(dest.as_os_str().to_owned());
    out
}

/// Runs `plan`, replacing an existing output only with `allow_overwrite`. `on_progress` gets the
/// fraction done, 0 to 1.
pub async fn execute_conversion(
    ff: &Ffmpeg,
    plan: &ConversionPlan,
    allow_overwrite: bool,
    cancel: &CancellationToken,
    mut on_progress: impl FnMut(f64),
) -> Result<PathBuf> {
    if let Some(reason) = &plan.unavailable {
        return Err(MediaError::InvalidSettings(reason.clone()));
    }
    if !plan.input.is_file() {
        return Err(MediaError::FileNotFound(plan.input.clone()));
    }
    let dir = plan
        .output
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    check_writable(&dir)?;
    sweep_stale_temps(&dir);
    let temps = TempFiles::new(&dir);
    let temp = temps.path("convert", 1);
    let result = async {
        run_to(
            ff,
            &conversion_args(plan, &temp),
            plan.duration_secs,
            cancel,
            &mut on_progress,
        )
        .await?;
        move_into_place(&temp, &plan.output, allow_overwrite, &plan.input)?;
        on_progress(1.0);
        Ok(plan.output.clone())
    }
    .await;
    temps.remove().await;
    result
}

async fn run_to(
    ff: &Ffmpeg,
    args: &[OsString],
    duration_secs: Option<f64>,
    cancel: &CancellationToken,
    on_progress: &mut impl FnMut(f64),
) -> Result<()> {
    let mut clock = ProgressClock::default();
    on_progress(0.0);
    let out = run_lines(ff, args, cancel, StdinMode::Piped, |line| {
        if let (Some(t), Some(total)) = (clock.feed(line), duration_secs)
            && total > 0.0
        {
            on_progress((t / total).clamp(0.0, 0.99));
        }
    })
    .await?;
    if !out.status.success() {
        return Err(out.failure());
    }
    Ok(())
}

/// Writes a 360p VP9 and Opus WebM copy of `info`'s video into `dir` for preview playback, and
/// returns its path. The copy keeps the source's streams and timeline; cuts still read the source.
pub async fn create_preview_copy(
    ff: &Ffmpeg,
    info: &MediaInfo,
    dir: &Path,
    cancel: &CancellationToken,
    mut on_progress: impl FnMut(f64),
) -> Result<PathBuf> {
    let video = info
        .video
        .as_ref()
        .ok_or_else(|| MediaError::InvalidSettings("this file has no video to preview".into()))?;
    check_writable(dir)?;
    let temps = TempFiles::new(dir);
    let temp = temps.path("preview", 1);
    let stem = info
        .path
        .file_stem()
        .map(|s| sanitize_stem(&s.to_string_lossy()))
        .unwrap_or_else(|| "video".into());
    let dest = dir.join(format!("{stem} preview {}.webm", std::process::id()));
    // No `-nostdin`, as for conversions: a cancel asks FFmpeg to finish with `q`.
    let mut args: Vec<String> = ["-hide_banner", "-nostats", "-loglevel", "error"]
        .map(String::from)
        .to_vec();
    args.extend([
        "-progress".into(),
        "pipe:1".into(),
        "-f".into(),
        info.demuxer.clone(),
        "-i".into(),
    ]);
    let mut out: Vec<OsString> = args.into_iter().map(Into::into).collect();
    out.push(info.path.clone().into());
    let mut rest = cut_maps(Some(video.index));
    let height = video.height.min(360);
    rest.extend([
        "-vf".into(),
        format!("scale=-2:{height}"),
        "-c:v".into(),
        "libvpx-vp9".into(),
        "-deadline".into(),
        "realtime".into(),
        "-cpu-used".into(),
        "8".into(),
        "-row-mt".into(),
        "1".into(),
        "-g".into(),
        "30".into(),
        "-b:v".into(),
        "0".into(),
        "-crf".into(),
        "40".into(),
    ]);
    rest.extend(AudioCodec::Opus.output_args(Quality::Small));
    rest.extend(["-f".into(), "webm".into()]);
    out.extend(rest.into_iter().map(Into::into));
    out.push(temp.as_os_str().to_owned());
    let result = async {
        run_to(ff, &out, info.duration_secs, cancel, &mut on_progress).await?;
        // The preview folder is the app's own; a previous copy of the same file is replaced.
        std::fs::rename(&temp, &dest).map_err(|e| crate::output::io_error(&dest, e))?;
        on_progress(1.0);
        Ok(dest)
    }
    .await;
    temps.remove().await;
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::convert::target::{AudioFormat, Resolution, VideoFormat};
    use crate::encoders::{Framework, OsEncoder};
    use crate::media_info::{AudioStream, VideoStream};
    use crate::probe::Tags;

    fn media(dir: &Path, container: Container, video: Option<&str>, audio: &[&str]) -> MediaInfo {
        MediaInfo {
            path: dir.join(format!("clip.{}", container.extension())),
            container,
            demuxer: "matroska".into(),
            duration_secs: Some(10.0),
            bitrate_kbps: None,
            video: video.map(|codec| VideoStream {
                index: 0,
                codec: codec.into(),
                profile: None,
                width: 1920,
                height: 1080,
                pixel_format: None,
                bit_depth: 8,
                frame_rate: None,
            }),
            audio: audio
                .iter()
                .enumerate()
                .map(|(i, codec)| AudioStream {
                    index: i + 1,
                    codec: (*codec).into(),
                    sample_rate: None,
                    channel_layout: None,
                })
                .collect(),
            other_stream_count: 0,
            tags: Tags::default(),
            has_cover_art: true,
            cover_art_stream: Some(3),
        }
    }

    fn request(dir: &Path, target: Target) -> ConversionRequest {
        ConversionRequest {
            target,
            output_dir: dir.to_path_buf(),
            file_stem: String::new(),
        }
    }

    fn joined(plan: &ConversionPlan) -> String {
        conversion_args(plan, Path::new("out.part"))
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn mf() -> EncoderSupport {
        EncoderSupport {
            h264: Availability::Available {
                encoder: OsEncoder {
                    codec: VideoCodec::H264,
                    ffmpeg_name: "h264_mf".into(),
                    framework: Framework::MediaFoundation { hardware: true },
                },
            },
            hevc: Availability::Unavailable {
                reason: "No HEVC encoder on this computer".into(),
            },
        }
    }

    #[test]
    fn same_format_in_the_same_folder_gets_a_converted_name() {
        let dir = tempfile::tempdir().unwrap();
        let info = media(dir.path(), Container::Mkv, Some("h264"), &["aac"]);
        let target = Target::Video {
            format: VideoFormat::Mkv,
            codec: VideoCodec::Vp9,
            resolution: Resolution::Source,
            quality: Quality::Balanced,
            audio: None,
        };
        let plan = plan_conversion(&info, None, &request(dir.path(), target)).unwrap();
        assert_eq!(plan.file_name, "clip (converted).mkv");
    }

    #[test]
    fn naming_the_output_like_the_source_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let info = media(dir.path(), Container::Mkv, Some("h264"), &["aac"]);
        std::fs::write(&info.path, b"source").unwrap();
        let mut req = request(
            dir.path(),
            Target::Video {
                format: VideoFormat::Mkv,
                codec: VideoCodec::Vp9,
                resolution: Resolution::Source,
                quality: Quality::Balanced,
                audio: None,
            },
        );
        req.file_stem = "CLIP".into();
        assert!(matches!(
            plan_conversion(&info, None, &req),
            Err(MediaError::WouldOverwriteSource(_))
        ));
    }

    #[test]
    fn remux_copies_and_is_refused_when_codecs_do_not_fit() {
        let dir = tempfile::tempdir().unwrap();
        let info = media(dir.path(), Container::Mkv, Some("h264"), &["aac"]);
        let plan = plan_conversion(
            &info,
            None,
            &request(
                dir.path(),
                Target::Remux {
                    container: Container::Mp4,
                },
            ),
        )
        .unwrap();
        let args = joined(&plan);
        assert!(args.contains("-map 0:0 -map 0:a? -c copy"), "{args}");
        // FFmpeg reads `q` from stdin when the conversion is cancelled.
        assert!(!args.contains("-nostdin"), "{args}");
        assert!(
            args.contains("-movflags +faststart") && args.ends_with("-f mp4 out.part"),
            "{args}"
        );
        assert!(matches!(
            plan_conversion(
                &info,
                None,
                &request(
                    dir.path(),
                    Target::Remux {
                        container: Container::Webm
                    }
                )
            ),
            Err(MediaError::InvalidSettings(_))
        ));
    }

    #[test]
    fn video_downscales_and_uses_the_operating_system_encoder() {
        let dir = tempfile::tempdir().unwrap();
        let info = media(dir.path(), Container::Mkv, Some("h264"), &["aac"]);
        let plan = plan_conversion(
            &info,
            Some(&mf()),
            &request(
                dir.path(),
                Target::Video {
                    format: VideoFormat::Mp4,
                    codec: VideoCodec::H264,
                    resolution: Resolution::P720,
                    quality: Quality::High,
                    audio: None,
                },
            ),
        )
        .unwrap();
        assert!(plan.is_ready());
        let args = joined(&plan);
        assert!(
            args.contains("-vf scale=-2:720 -pix_fmt nv12 -c:v h264_mf -hw_encoding 1"),
            "{args}"
        );
        assert!(args.contains("-c:a aac -b:a 256k"), "{args}");
    }

    #[test]
    fn mkv_takes_either_audio_codec_and_mp4_only_aac() {
        let dir = tempfile::tempdir().unwrap();
        let info = media(dir.path(), Container::Mp4, Some("h264"), &["aac"]);
        let video = |format, audio| Target::Video {
            format,
            codec: VideoCodec::Vp9,
            resolution: Resolution::Source,
            quality: Quality::Balanced,
            audio,
        };
        let mkv = plan_conversion(
            &info,
            None,
            &request(dir.path(), video(VideoFormat::Mkv, Some(AudioCodec::Aac))),
        )
        .unwrap();
        assert_eq!(mkv.audio_codec, Some(AudioCodec::Aac));
        assert!(joined(&mkv).contains("-c:a aac"), "{}", joined(&mkv));
        let paired = plan_conversion(
            &info,
            None,
            &request(dir.path(), video(VideoFormat::Mkv, None)),
        )
        .unwrap();
        assert_eq!(paired.audio_codec, Some(AudioCodec::Opus));
        assert!(matches!(
            plan_conversion(
                &info,
                None,
                &request(dir.path(), video(VideoFormat::Webm, Some(AudioCodec::Aac)))
            ),
            Err(MediaError::InvalidSettings(_))
        ));
    }

    #[test]
    fn an_unavailable_encoder_is_explained_and_upscaling_refused() {
        let dir = tempfile::tempdir().unwrap();
        let info = media(dir.path(), Container::Mkv, Some("h264"), &["aac"]);
        let hevc = Target::Video {
            format: VideoFormat::Mp4,
            codec: VideoCodec::Hevc,
            resolution: Resolution::Source,
            quality: Quality::Balanced,
            audio: None,
        };
        let plan = plan_conversion(&info, Some(&mf()), &request(dir.path(), hevc)).unwrap();
        assert_eq!(
            plan.unavailable.as_deref(),
            Some("No HEVC encoder on this computer")
        );
        let upscale = Target::Video {
            format: VideoFormat::Webm,
            codec: VideoCodec::Vp9,
            resolution: Resolution::P2160,
            quality: Quality::Balanced,
            audio: None,
        };
        assert!(matches!(
            plan_conversion(&info, None, &request(dir.path(), upscale)),
            Err(MediaError::InvalidSettings(_))
        ));
    }

    #[test]
    fn audio_keeps_cover_art_where_the_format_holds_it() {
        let dir = tempfile::tempdir().unwrap();
        let info = media(dir.path(), Container::Flac, None, &["flac"]);
        let to_mp3 = plan_conversion(
            &info,
            None,
            &request(
                dir.path(),
                Target::Audio {
                    format: AudioFormat::Mp3,
                    quality: Quality::Balanced,
                },
            ),
        )
        .unwrap();
        let args = joined(&to_mp3);
        assert!(
            args.contains("-map 0:1 -map 0:3 -c:v copy -disposition:v:0 attached_pic"),
            "{args}"
        );
        assert!(
            args.contains("-c:a libmp3lame -q:a 2") && args.contains("-id3v2_version 3"),
            "{args}"
        );
        let to_opus = plan_conversion(
            &info,
            None,
            &request(
                dir.path(),
                Target::Audio {
                    format: AudioFormat::Opus,
                    quality: Quality::Balanced,
                },
            ),
        )
        .unwrap();
        assert!(joined(&to_opus).contains("-map 0:1 -vn"));
    }
}
