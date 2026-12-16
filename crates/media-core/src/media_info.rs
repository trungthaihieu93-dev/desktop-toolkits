//! Reading any media file's details for the video splitter and the media converter: container,
//! duration, streams and tags.
//!
//! The file is untrusted. Stream facts that decide what the app does (codec, picture size) come
//! from the `framecrc` header, which tags cannot change. The input dump, which a crafted tag can
//! imitate, only adds descriptions such as the frame rate and the pixel format, and only for a
//! stream whose codec matches the header. Tags are read through the escaped `ffmetadata` output.
//! The demuxer found here is forced on every later call on the file.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::error::{MediaError, Result};
use crate::ffmpeg::parse::{DumpStream, FramecrcLine, framecrc_line, input_dump};
use crate::ffmpeg::{Ffmpeg, StdinMode, run_lines};
use crate::probe::{Tags, parse_ffmetadata};

/// The container, as the user knows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Container {
    Mp4,
    Mov,
    M4a,
    Mkv,
    Webm,
    Avi,
    Ts,
    Mp3,
    Wav,
    Flac,
    Ogg,
    Opus,
    Aac,
}

impl Container {
    /// The usual file extension.
    pub fn extension(self) -> &'static str {
        match self {
            Container::Mp4 => "mp4",
            Container::Mov => "mov",
            Container::M4a => "m4a",
            Container::Mkv => "mkv",
            Container::Webm => "webm",
            Container::Avi => "avi",
            Container::Ts => "ts",
            Container::Mp3 => "mp3",
            Container::Wav => "wav",
            Container::Flac => "flac",
            Container::Ogg => "ogg",
            Container::Opus => "opus",
            Container::Aac => "aac",
        }
    }

    /// FFmpeg's muxer name for writing this container.
    pub fn muxer(self) -> &'static str {
        match self {
            Container::Mp4 => "mp4",
            Container::Mov => "mov",
            Container::M4a => "ipod",
            Container::Mkv => "matroska",
            Container::Webm => "webm",
            Container::Avi => "avi",
            Container::Ts => "mpegts",
            Container::Mp3 => "mp3",
            Container::Wav => "wav",
            Container::Flac => "flac",
            Container::Ogg => "ogg",
            Container::Opus => "opus",
            Container::Aac => "adts",
        }
    }

    /// The container for a demuxer and a file name. Demuxers that read several containers (MP4,
    /// MOV and M4A; MKV and WebM; Ogg and Opus) are told apart by the extension.
    fn from_demuxer(demuxer: &str, path: &Path) -> Option<Self> {
        let ext = path
            .extension()
            .map(|e| e.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        Some(match demuxer {
            "mov" => match ext.as_str() {
                "mov" | "qt" => Container::Mov,
                "m4a" => Container::M4a,
                _ => Container::Mp4,
            },
            "matroska" => match ext.as_str() {
                "webm" => Container::Webm,
                _ => Container::Mkv,
            },
            "ogg" => match ext.as_str() {
                "opus" => Container::Opus,
                _ => Container::Ogg,
            },
            "avi" => Container::Avi,
            "mpegts" => Container::Ts,
            "mp3" => Container::Mp3,
            "wav" => Container::Wav,
            "flac" => Container::Flac,
            "aac" => Container::Aac,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStream {
    /// Index of the stream in the file.
    pub index: usize,
    /// FFmpeg's codec name, such as `h264`, `hevc`, `vp9` or `av1`.
    pub codec: String,
    pub profile: Option<String>,
    pub width: u32,
    pub height: u32,
    pub pixel_format: Option<String>,
    /// Bits per colour sample: 8, 10 or 12.
    pub bit_depth: u8,
    pub frame_rate: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStream {
    pub index: usize,
    pub codec: String,
    pub sample_rate: Option<u32>,
    pub channel_layout: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: PathBuf,
    pub container: Container,
    /// FFmpeg's demuxer for this file, forced on every later call with `-f`.
    pub demuxer: String,
    /// Duration as the container reports it; for video, the frame table is exact.
    pub duration_secs: Option<f64>,
    pub bitrate_kbps: Option<u32>,
    /// The first video stream that is not cover art.
    pub video: Option<VideoStream>,
    pub audio: Vec<AudioStream>,
    /// Subtitle, data and other streams that conversions leave out.
    pub other_stream_count: usize,
    pub tags: Tags,
    pub has_cover_art: bool,
    /// The cover art's stream, kept when converting to an audio format that holds pictures.
    pub cover_art_stream: Option<usize>,
}

/// How long reading a file's details may take. Both passes read only the header and the first
/// packets, so a local file takes well under a second; a file on a stalled network drive, or one
/// crafted to make the demuxer search, is given up on.
pub const PROBE_TIME_LIMIT: Duration = Duration::from_secs(60);

/// Reads the details of a media file, giving up after [`PROBE_TIME_LIMIT`].
pub async fn probe_media(
    ff: &Ffmpeg,
    path: &Path,
    cancel: &CancellationToken,
) -> Result<MediaInfo> {
    probe_media_within(ff, path, cancel, PROBE_TIME_LIMIT).await
}

/// [`probe_media`] with its own time limit. When the limit passes, FFmpeg is stopped, and has
/// exited, before this returns [`MediaError::TimedOut`].
pub async fn probe_media_within(
    ff: &Ffmpeg,
    path: &Path,
    cancel: &CancellationToken,
    limit: Duration,
) -> Result<MediaInfo> {
    // Cancelling this child token stops the running pass like a cancel from the caller would.
    let probe_cancel = cancel.child_token();
    let probe = read_media(ff, path, &probe_cancel);
    tokio::pin!(probe);
    tokio::select! {
        result = &mut probe => result,
        () = tokio::time::sleep(limit) => {
            probe_cancel.cancel();
            match probe.await {
                Err(MediaError::Cancelled) if !cancel.is_cancelled() => {
                    Err(MediaError::TimedOut(path.to_path_buf()))
                }
                // It finished, or the caller cancelled, just as the time ran out.
                other => other,
            }
        }
    }
}

async fn read_media(ff: &Ffmpeg, path: &Path, cancel: &CancellationToken) -> Result<MediaInfo> {
    if !path.is_file() {
        return Err(MediaError::FileNotFound(path.to_path_buf()));
    }
    // Pass 1: tags on stdout, the input dump on stderr.
    let mut metadata = String::new();
    let first = run_lines(
        ff,
        [
            "-hide_banner".as_ref(),
            "-nostdin".as_ref(),
            "-i".as_ref(),
            path.as_os_str(),
            "-f".as_ref(),
            "ffmetadata".as_ref(),
            "-".as_ref(),
        ],
        cancel,
        StdinMode::Null,
        |line| {
            metadata.push_str(line);
            metadata.push('\n');
        },
    )
    .await?;
    if !first.status.success() {
        if first
            .stderr
            .contains("Invalid data found when processing input")
        {
            return Err(MediaError::NotMedia(path.to_path_buf()));
        }
        return Err(first.failure());
    }
    let dump = input_dump(&first.stderr);
    let demuxer = dump
        .demuxer
        .and_then(|names| names.split(',').next())
        .ok_or_else(|| MediaError::NotMedia(path.to_path_buf()))?
        .to_owned();
    let container = Container::from_demuxer(&demuxer, path)
        .ok_or_else(|| MediaError::NotMedia(path.to_path_buf()))?;

    // Pass 2: the framecrc header, with the demuxer forced, for facts tags cannot change.
    let mut header = Vec::new();
    let second = run_lines(
        ff,
        [
            "-hide_banner".as_ref(),
            "-nostdin".as_ref(),
            "-nostats".as_ref(),
            "-f".as_ref(),
            demuxer.as_ref(),
            "-i".as_ref(),
            path.as_os_str(),
            "-map".as_ref(),
            "0".as_ref(),
            "-c".as_ref(),
            "copy".as_ref(),
            "-t".as_ref(),
            "0".as_ref(),
            "-f".as_ref(),
            "framecrc".as_ref(),
            "-".as_ref(),
        ],
        cancel,
        StdinMode::Null,
        |line| {
            if line.starts_with('#') {
                header.push(line.to_owned());
            }
        },
    )
    .await?;
    if !second.status.success() {
        return Err(second.failure());
    }
    let streams = header_streams(header.iter().map(String::as_str));
    build_info(
        path,
        container,
        demuxer,
        &dump,
        &streams,
        parse_ffmetadata(&metadata),
    )
}

/// Stream facts from the framecrc header.
#[derive(Debug, Default, Clone, PartialEq)]
struct HeaderStream {
    media_type: String,
    codec: String,
    dimensions: Option<(u32, u32)>,
    sample_rate: Option<u32>,
    channel_layout: Option<String>,
}

fn header_streams<'a>(lines: impl IntoIterator<Item = &'a str>) -> Vec<HeaderStream> {
    let mut streams: Vec<HeaderStream> = Vec::new();
    for line in lines {
        let FramecrcLine::Header {
            key,
            stream: Some(index),
            value,
        } = framecrc_line(line)
        else {
            continue;
        };
        if index >= streams.len() {
            if index > streams.len() + 64 {
                continue;
            }
            streams.resize(index + 1, HeaderStream::default());
        }
        let stream = &mut streams[index];
        match key {
            "media_type" => stream.media_type = value.to_owned(),
            "codec_id" => stream.codec = value.to_owned(),
            "dimensions" => {
                stream.dimensions = value
                    .split_once('x')
                    .and_then(|(w, h)| w.parse().ok().zip(h.parse().ok()));
            }
            "sample_rate" => stream.sample_rate = value.parse().ok(),
            "channel_layout_name" => stream.channel_layout = Some(value.to_owned()),
            _ => {}
        }
    }
    streams
}

fn build_info(
    path: &Path,
    container: Container,
    demuxer: String,
    dump: &crate::ffmpeg::parse::InputDump<'_>,
    streams: &[HeaderStream],
    tags: Tags,
) -> Result<MediaInfo> {
    let described = |index: usize, codec: &str| -> Option<&DumpStream<'_>> {
        // Only a description of the same stream with the same codec is trusted.
        dump.streams
            .iter()
            .find(|s| s.index == index && first_word(s.description) == codec)
    };
    let mut video = None;
    let mut audio = Vec::new();
    let mut other_stream_count = 0;
    let mut cover_art_stream = None;
    for (index, stream) in streams.iter().enumerate() {
        match stream.media_type.as_str() {
            "video" => {
                let description = described(index, &stream.codec);
                if description.is_some_and(DumpStream::is_attached_picture) {
                    cover_art_stream.get_or_insert(index);
                    continue;
                }
                if video.is_some() {
                    other_stream_count += 1;
                    continue;
                }
                let Some((width, height)) = stream.dimensions else {
                    other_stream_count += 1;
                    continue;
                };
                let fields = description.map(DumpStream::fields).unwrap_or_default();
                let pixel_format = fields.get(1).map(|f| pixel_format_name(f).to_owned());
                video = Some(VideoStream {
                    index,
                    codec: stream.codec.clone(),
                    profile: fields.first().and_then(|f| profile(f)),
                    width,
                    height,
                    bit_depth: pixel_format.as_deref().map_or(8, bit_depth),
                    pixel_format,
                    frame_rate: fields
                        .iter()
                        .find_map(|f| f.strip_suffix(" fps"))
                        .and_then(|n| n.trim().parse().ok()),
                });
            }
            "audio" => audio.push(AudioStream {
                index,
                codec: stream.codec.clone(),
                sample_rate: stream.sample_rate,
                channel_layout: stream.channel_layout.clone(),
            }),
            _ => other_stream_count += 1,
        }
    }
    if video.is_none() && audio.is_empty() {
        return Err(MediaError::NotMedia(path.to_path_buf()));
    }
    Ok(MediaInfo {
        path: path.to_path_buf(),
        container,
        demuxer,
        duration_secs: dump.duration_secs,
        bitrate_kbps: dump.bitrate_kbps,
        video,
        audio,
        other_stream_count,
        tags,
        has_cover_art: cover_art_stream.is_some(),
        cover_art_stream,
    })
}

fn first_word(description: &str) -> &str {
    description.split([' ', ',']).next().unwrap_or_default()
}

/// `h264 (High)` into `High`.
fn profile(field: &str) -> Option<String> {
    let start = field.find('(')?;
    let end = field[start..].find(')')? + start;
    Some(field[start + 1..end].to_owned()).filter(|p| !p.is_empty())
}

/// `yuv420p10le(tv, bt709)` into `yuv420p10le`.
fn pixel_format_name(field: &str) -> &str {
    field.split('(').next().unwrap_or(field).trim()
}

/// Bits per sample from a pixel format name: `yuv420p10le` is 10, `yuv420p` is 8.
fn bit_depth(pixel_format: &str) -> u8 {
    for depth in [16u8, 14, 12, 10, 9] {
        if pixel_format.contains(&format!("p{depth}")) {
            return depth;
        }
    }
    8
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEADER: &str = "#software: Lavf63.16.100
#tb 0: 1/16000
#media_type 0: video
#codec_id 0: h264
#dimensions 0: 1920x1080
#sar 0: 1/1
#tb 1: 1/48000
#media_type 1: audio
#codec_id 1: aac
#sample_rate 1: 48000
#channel_layout_name 1: stereo
#tb 2: 1/90000
#media_type 2: video
#codec_id 2: mjpeg
#dimensions 2: 300x300
#tb 3: 1/1000
#media_type 3: subtitle
#codec_id 3: ass";

    const DUMP: &str = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'clip.mp4':
  Duration: 00:12:34.56, start: 0.000000, bitrate: 4000 kb/s
  Stream #0:0[0x1](und): Video: h264 (High 10) (avc1 / 0x31637661), yuv420p10le(tv, bt709, progressive), 1920x1080, 3800 kb/s, 29.97 fps, 29.97 tbr, 16k tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 192 kb/s (default)
  Stream #0:2[0x3](und): Video: mjpeg (Baseline), yuvj420p(pc), 300x300, 90k tbr, 90k tbn (attached pic)
  Stream #0:3[0x4](eng): Subtitle: ass";

    fn info(dump: &str, header: &str, file: &str) -> Result<MediaInfo> {
        let dump = input_dump(dump);
        build_info(
            Path::new(file),
            Container::from_demuxer("mov", Path::new(file)).unwrap(),
            "mov".into(),
            &dump,
            &header_streams(header.lines()),
            Tags::default(),
        )
    }

    #[test]
    fn reads_video_audio_cover_art_and_other_streams() {
        let info = info(DUMP, HEADER, "clip.mp4").unwrap();
        assert_eq!(info.container, Container::Mp4);
        assert_eq!(info.duration_secs, Some(754.56));
        let video = info.video.unwrap();
        assert_eq!(
            (video.codec.as_str(), video.width, video.height),
            ("h264", 1920, 1080)
        );
        assert_eq!(video.profile.as_deref(), Some("High 10"));
        assert_eq!(video.pixel_format.as_deref(), Some("yuv420p10le"));
        assert_eq!(video.bit_depth, 10);
        assert_eq!(video.frame_rate, Some(29.97));
        assert_eq!(info.audio.len(), 1);
        assert_eq!(info.audio[0].channel_layout.as_deref(), Some("stereo"));
        assert!(info.has_cover_art);
        assert_eq!(info.other_stream_count, 1);
    }

    #[test]
    fn a_tag_cannot_change_the_codec_or_the_picture_size() {
        // A crafted title whose value imitates a stream line claiming VP9 at another size. The
        // header still says H.264 at 1920x1080, and the forged description is ignored.
        let forged = DUMP.replace(
            "  Duration:",
            "  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv), 640x360, 60 fps\n  Duration:",
        );
        let video = info(&forged, HEADER, "clip.mp4").unwrap().video.unwrap();
        assert_eq!(video.codec, "h264");
        assert_eq!((video.width, video.height), (1920, 1080));
    }

    #[test]
    fn tells_containers_apart_by_extension() {
        assert_eq!(
            Container::from_demuxer("mov", Path::new("a.MOV")),
            Some(Container::Mov)
        );
        assert_eq!(
            Container::from_demuxer("mov", Path::new("a.m4a")),
            Some(Container::M4a)
        );
        assert_eq!(
            Container::from_demuxer("matroska", Path::new("a.webm")),
            Some(Container::Webm)
        );
        assert_eq!(
            Container::from_demuxer("matroska", Path::new("a.mkv")),
            Some(Container::Mkv)
        );
        assert_eq!(
            Container::from_demuxer("ogg", Path::new("a.opus")),
            Some(Container::Opus)
        );
        assert_eq!(
            Container::from_demuxer("mpegts", Path::new("a.m2ts")),
            Some(Container::Ts)
        );
        assert_eq!(Container::from_demuxer("image2", Path::new("a.png")), None);
    }

    #[test]
    fn audio_only_files_have_no_video() {
        let header =
            "#tb 0: 1/44100\n#media_type 0: audio\n#codec_id 0: flac\n#sample_rate 0: 44100";
        let dump = "Input #0, flac, from 'a.flac':\n  Duration: 00:00:10.00, start: 0.000000, bitrate: 900 kb/s\n  Stream #0:0: Audio: flac, 44100 Hz, stereo, s16";
        let info = info(dump, header, "a.flac").unwrap();
        assert!(info.video.is_none());
        assert_eq!(info.audio[0].codec, "flac");
    }

    #[test]
    fn a_file_without_streams_is_not_media() {
        assert!(matches!(
            info(
                "Input #0, mov,mp4, from 'x.mp4':",
                "#software: Lavf",
                "x.mp4"
            ),
            Err(MediaError::NotMedia(_))
        ));
    }

    #[test]
    fn reads_bit_depth_from_pixel_formats() {
        assert_eq!(bit_depth("yuv420p"), 8);
        assert_eq!(bit_depth("yuv420p10le"), 10);
        assert_eq!(bit_depth("yuv444p12be"), 12);
        assert_eq!(bit_depth("nv12"), 8);
    }
}
