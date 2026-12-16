//! Turning markers on a video's frames into a validated split plan.
//!
//! - **Lossless:** each part starts on the keyframe at or before its marker, so the streams can be
//!   copied unchanged. The plan reports how far each start moved. Parts keep the source container.
//! - **Precise:** each part starts on its marker's frame and is re-encoded with an encoder of the
//!   source's codec when this computer has one that suits the source. Otherwise the plan asks the
//!   user to choose WebM (VP9 and Opus) or a lossless cut.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::encoders::{EncoderSupport, VideoCodec, encoder_fits};
use crate::encoding::{AudioCodec, VideoEncoder};
use crate::error::{MediaError, Result};
use crate::frames::FrameTable;
use crate::media_info::{Container, MediaInfo};
use crate::naming::{NameContext, Template, unique_file_names};
use crate::output::would_overwrite_source;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CutMode {
    #[default]
    Lossless,
    Precise,
}

/// What a precise cut writes when no encoder of the source's codec suits it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PreciseFallback {
    /// Not chosen yet: the plan asks.
    #[default]
    Ask,
    /// VP9 and Opus in WebM.
    Webm,
}

/// The re-encoding a precise cut uses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reencode {
    pub video: VideoEncoder,
    pub audio: AudioCodec,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSegment {
    /// 1-based part number.
    pub index: usize,
    /// First frame of the part as written: the snapped keyframe when lossless.
    pub start_frame: usize,
    /// Frame after the part's last frame.
    pub end_frame: usize,
    pub start_secs: f64,
    pub end_secs: f64,
    /// The keyframe the engine seeks to: the start itself when lossless, the keyframe before the
    /// start when precise, which decodes from there.
    pub seek_secs: f64,
    /// Time from `seek_secs` to the next keyframe, or to the end of the video.
    pub keyframe_gap_secs: f64,
    /// Half the duration of the part's first frame: the margin a precise cut uses so the frame
    /// it starts on is kept and the one before it is not.
    pub half_frame_secs: f64,
    /// How much earlier than its marker the part starts; zero when precise.
    pub shift_secs: f64,
    pub file_name: String,
    pub path: PathBuf,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSplitPlan {
    pub input: PathBuf,
    pub demuxer: String,
    pub video_stream: usize,
    /// FFmpeg's name for the source's video codec.
    pub video_codec: String,
    pub video_height: u32,
    pub has_audio: bool,
    pub mode: CutMode,
    pub output_container: Container,
    /// The re-encoding of a precise cut; `None` when lossless.
    pub reencode: Option<Reencode>,
    /// Why a precise cut cannot run yet: no suitable encoder and no fallback chosen.
    pub needs_choice: Option<String>,
    pub output_dir: PathBuf,
    pub segments: Vec<VideoSegment>,
    /// Outputs whose names already exist and would be replaced.
    pub conflicts: Vec<PathBuf>,
}

impl VideoSplitPlan {
    /// The plan can run: a precise cut has its encoder.
    pub fn is_ready(&self) -> bool {
        self.needs_choice.is_none()
    }

    pub fn source_is_hevc(&self) -> bool {
        self.video_codec == "hevc"
    }
}

/// What the user asked for.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSplitRequest {
    /// Markers as frame indices into the frame table.
    pub markers: Vec<usize>,
    pub mode: CutMode,
    #[serde(default)]
    pub fallback: PreciseFallback,
    pub template: String,
    pub output_dir: PathBuf,
}

/// Builds the plan for splitting `info.path` as `request` asks.
pub fn build_video_plan(
    info: &MediaInfo,
    table: &FrameTable,
    encoders: Option<&EncoderSupport>,
    request: &VideoSplitRequest,
) -> Result<VideoSplitPlan> {
    let template = Template::parse(&request.template)?;
    if !request.output_dir.is_dir() {
        return Err(MediaError::OutputFolderNotWritable(
            request.output_dir.clone(),
        ));
    }
    let video = info
        .video
        .as_ref()
        .ok_or_else(|| MediaError::NotMedia(info.path.clone()))?;
    let markers = checked_markers(&request.markers, table)?;

    // Part starts: frame 0, then each marker, snapped back to a keyframe when lossless.
    let mut starts = vec![0usize];
    for &marker in &markers {
        let start = match request.mode {
            CutMode::Lossless => table.keyframe_at_or_before(marker),
            CutMode::Precise => marker,
        };
        if starts.last() == Some(&start) {
            return Err(MediaError::InvalidMarkers(format!(
                "two markers would start parts at the same keyframe ({}); move one past the next keyframe or use a precise cut",
                clock(table.time_secs(start))
            )));
        }
        starts.push(start);
    }

    let (output_container, reencode, needs_choice) = match request.mode {
        CutMode::Lossless => (info.container, None, None),
        CutMode::Precise => precise_output(info, video, encoders, request.fallback),
    };

    let stem = info
        .path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let count = starts.len();
    let raw: Vec<String> = starts
        .iter()
        .enumerate()
        .map(|(i, &start)| {
            template.render(&NameContext {
                name: &stem,
                title: info.tags.title.as_deref(),
                artist: info.tags.artist.as_deref(),
                album: info.tags.album.as_deref(),
                index: i + 1,
                count,
                start_secs: table.time_secs(start),
            })
        })
        .collect();
    let extension = output_container.extension();
    let names = unique_file_names(&raw, extension);

    let mut segments = Vec::with_capacity(count);
    let mut conflicts = Vec::new();
    for (i, file_name) in names.into_iter().enumerate() {
        let start_frame = starts[i];
        let end_frame = starts.get(i + 1).copied().unwrap_or(table.len());
        let path = request.output_dir.join(&file_name);
        if would_overwrite_source(&path, &info.path) {
            return Err(MediaError::WouldOverwriteSource(path));
        }
        if path.symlink_metadata().is_ok() {
            conflicts.push(path.clone());
        }
        let wanted = if i == 0 { 0 } else { markers[i - 1] };
        let start_secs = table.time_secs(start_frame);
        segments.push(VideoSegment {
            index: i + 1,
            start_frame,
            end_frame,
            start_secs,
            end_secs: if end_frame >= table.len() {
                table.end_secs()
            } else {
                table.time_secs(end_frame)
            },
            seek_secs: table.time_secs(table.keyframe_at_or_before(start_frame)),
            half_frame_secs: {
                let next = if start_frame + 1 < table.len() {
                    table.time_secs(start_frame + 1)
                } else {
                    table.end_secs()
                };
                ((next - start_secs) / 2.0).max(0.0005)
            },
            keyframe_gap_secs: {
                let seek = table.keyframe_at_or_before(start_frame);
                let next = table
                    .next_keyframe(seek)
                    .map_or(table.end_secs(), |k| table.time_secs(k));
                next - table.time_secs(seek)
            },
            shift_secs: (table.time_secs(wanted) - start_secs).max(0.0),
            title: file_name
                .strip_suffix(&format!(".{extension}"))
                .unwrap_or(&file_name)
                .to_owned(),
            file_name,
            path,
        });
    }
    Ok(VideoSplitPlan {
        input: info.path.clone(),
        demuxer: info.demuxer.clone(),
        video_stream: video.index,
        video_codec: video.codec.clone(),
        video_height: video.height,
        has_audio: !info.audio.is_empty(),
        mode: request.mode,
        output_container,
        reencode,
        needs_choice,
        output_dir: request.output_dir.clone(),
        segments,
        conflicts,
    })
}

/// Markers sorted, distinct, and strictly inside the video.
fn checked_markers(markers: &[usize], table: &FrameTable) -> Result<Vec<usize>> {
    if markers.is_empty() {
        return Err(MediaError::InvalidMarkers("add at least one marker".into()));
    }
    let mut sorted = markers.to_vec();
    sorted.sort_unstable();
    if let Some(&bad) = sorted.iter().find(|&&m| m == 0 || m >= table.len()) {
        return Err(MediaError::InvalidMarkers(format!(
            "the marker at frame {bad} is at or beyond the start or end of the video"
        )));
    }
    if let Some(w) = sorted.windows(2).find(|w| w[0] == w[1]) {
        return Err(MediaError::InvalidMarkers(format!(
            "two markers are on the same frame at {}",
            clock(table.time_secs(w[0]))
        )));
    }
    Ok(sorted)
}

/// The container, re-encoding and any open question for a precise cut.
fn precise_output(
    info: &MediaInfo,
    video: &crate::media_info::VideoStream,
    encoders: Option<&EncoderSupport>,
    fallback: PreciseFallback,
) -> (Container, Option<Reencode>, Option<String>) {
    let matching = match VideoCodec::from_ffmpeg(&video.codec) {
        Some(VideoCodec::Vp9) => Ok(VideoEncoder::Vp9),
        Some(VideoCodec::Av1) => Ok(VideoEncoder::Av1),
        Some(codec @ (VideoCodec::H264 | VideoCodec::Hevc)) => {
            match encoders.and_then(|e| e.for_codec(codec)) {
                Some(availability) => match availability.encoder() {
                    Some(encoder) => match encoder_fits(encoder, video) {
                        Ok(()) => Ok(VideoEncoder::Os {
                            encoder: encoder.clone(),
                        }),
                        Err(reason) => Err(reason),
                    },
                    None => Err(match availability {
                        crate::encoders::Availability::Unavailable { reason }
                        | crate::encoders::Availability::Unknown { reason } => reason.clone(),
                        crate::encoders::Availability::Available { .. } => String::new(),
                    }),
                },
                None => Err(format!(
                    "The {} encoders have not been checked yet",
                    codec.label()
                )),
            }
        }
        None => Err(format!(
            "No encoder for {} on this computer",
            video.codec.to_uppercase()
        )),
    };
    match matching {
        Ok(video_encoder) => {
            let container = precise_container(info.container, video_encoder.codec());
            let audio = audio_for(container);
            (
                container,
                Some(Reencode {
                    video: video_encoder,
                    audio,
                }),
                None,
            )
        }
        Err(reason) => match fallback {
            PreciseFallback::Webm => (
                Container::Webm,
                Some(Reencode {
                    video: VideoEncoder::Vp9,
                    audio: AudioCodec::Opus,
                }),
                None,
            ),
            PreciseFallback::Ask => (info.container, None, Some(reason)),
        },
    }
}

/// The source's container when it can hold `codec`, otherwise MKV, which holds every codec the
/// app writes.
fn precise_container(source: Container, codec: VideoCodec) -> Container {
    let fits = match source {
        Container::Mp4 | Container::Mov | Container::Mkv => true,
        Container::Webm => matches!(codec, VideoCodec::Vp9 | VideoCodec::Av1),
        Container::Ts => matches!(codec, VideoCodec::H264 | VideoCodec::Hevc),
        _ => false,
    };
    if fits { source } else { Container::Mkv }
}

/// The audio codec a re-encoded part gets in `container`.
fn audio_for(container: Container) -> AudioCodec {
    match container {
        Container::Webm => AudioCodec::Opus,
        _ => AudioCodec::Aac,
    }
}

/// `M:SS.cc` or `H:MM:SS.cc`, for messages.
fn clock(secs: f64) -> String {
    crate::split_plan::display_clock(secs)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;
    use crate::encoders::{Availability, Framework, OsEncoder};
    use crate::media_info::VideoStream;
    use crate::probe::Tags;

    /// 100 frames at 25 fps, keyframes every 25 frames.
    fn table() -> FrameTable {
        let mut listing = String::from("#tb 0: 1/1000\n");
        for i in 0..100 {
            let flags = if i % 25 == 0 { "" } else { ", F=0x0" };
            listing.push_str(&format!("0, {0}, {0}, 40, 100, 0x0{flags}\n", i * 40));
        }
        FrameTable::from_framecrc(listing.lines()).unwrap()
    }

    fn info(dir: &Path, codec: &str, container: Container) -> MediaInfo {
        MediaInfo {
            path: dir.join(format!("talk.{}", container.extension())),
            container,
            demuxer: "matroska".into(),
            duration_secs: Some(4.0),
            bitrate_kbps: None,
            video: Some(VideoStream {
                index: 0,
                codec: codec.into(),
                profile: None,
                width: 1920,
                height: 1080,
                pixel_format: Some("yuv420p".into()),
                bit_depth: 8,
                frame_rate: Some(25.0),
            }),
            audio: Vec::new(),
            other_stream_count: 0,
            tags: Tags::default(),
            has_cover_art: false,
            cover_art_stream: None,
        }
    }

    fn request(dir: &Path, markers: &[usize], mode: CutMode) -> VideoSplitRequest {
        VideoSplitRequest {
            markers: markers.to_vec(),
            mode,
            fallback: PreciseFallback::Ask,
            template: "{name} - {index:02}".into(),
            output_dir: dir.to_path_buf(),
        }
    }

    fn mf_support() -> EncoderSupport {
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
    fn lossless_parts_start_on_the_keyframe_before_each_marker() {
        let dir = tempfile::tempdir().unwrap();
        let plan = build_video_plan(
            &info(dir.path(), "h264", Container::Mkv),
            &table(),
            None,
            &request(dir.path(), &[60, 30], CutMode::Lossless),
        )
        .unwrap();
        let parts: Vec<_> = plan
            .segments
            .iter()
            .map(|s| (s.start_frame, s.end_frame))
            .collect();
        assert_eq!(parts, vec![(0, 25), (25, 50), (50, 100)]);
        // Marker 30 is 5 frames (0.2 s) after keyframe 25; marker 60 is 10 frames after 50.
        assert!((plan.segments[1].shift_secs - 0.2).abs() < 1e-9);
        assert!((plan.segments[2].shift_secs - 0.4).abs() < 1e-9);
        assert_eq!(plan.segments[2].file_name, "talk - 03.mkv");
        assert_eq!(plan.segments[2].title, "talk - 03");
        assert!((plan.segments[2].end_secs - 4.0).abs() < 1e-9);
        assert_eq!(plan.output_container, Container::Mkv);
        assert!(plan.reencode.is_none() && plan.is_ready());
    }

    #[test]
    fn a_marker_on_a_keyframe_does_not_move() {
        let dir = tempfile::tempdir().unwrap();
        let plan = build_video_plan(
            &info(dir.path(), "h264", Container::Mp4),
            &table(),
            None,
            &request(dir.path(), &[50], CutMode::Lossless),
        )
        .unwrap();
        assert_eq!(plan.segments[1].start_frame, 50);
        assert_eq!(plan.segments[1].shift_secs, 0.0);
    }

    #[test]
    fn markers_that_snap_to_one_keyframe_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let result = build_video_plan(
            &info(dir.path(), "h264", Container::Mkv),
            &table(),
            None,
            &request(dir.path(), &[30, 40], CutMode::Lossless),
        );
        assert!(
            matches!(result, Err(MediaError::InvalidMarkers(m)) if m.contains("same keyframe"))
        );
        // A marker before the first keyframe after the start snaps to frame 0.
        let result = build_video_plan(
            &info(dir.path(), "h264", Container::Mkv),
            &table(),
            None,
            &request(dir.path(), &[10], CutMode::Lossless),
        );
        assert!(matches!(result, Err(MediaError::InvalidMarkers(_))));
    }

    #[test]
    fn markers_must_be_distinct_and_inside() {
        let dir = tempfile::tempdir().unwrap();
        let info = info(dir.path(), "vp9", Container::Webm);
        for markers in [vec![], vec![0], vec![100], vec![30, 30]] {
            assert!(
                matches!(
                    build_video_plan(
                        &info,
                        &table(),
                        None,
                        &request(dir.path(), &markers, CutMode::Precise)
                    ),
                    Err(MediaError::InvalidMarkers(_))
                ),
                "{markers:?}"
            );
        }
    }

    #[test]
    fn precise_parts_start_on_the_marked_frame_with_a_matching_encoder() {
        let dir = tempfile::tempdir().unwrap();
        let plan = build_video_plan(
            &info(dir.path(), "h264", Container::Mp4),
            &table(),
            Some(&mf_support()),
            &request(dir.path(), &[30, 60], CutMode::Precise),
        )
        .unwrap();
        let starts: Vec<_> = plan.segments.iter().map(|s| s.start_frame).collect();
        assert_eq!(starts, vec![0, 30, 60]);
        // Frame 30 decodes from keyframe 25 (1.0 s); frame 60 from keyframe 50 (2.0 s).
        let seeks: Vec<_> = plan.segments.iter().map(|s| s.seek_secs).collect();
        assert_eq!(seeks, vec![0.0, 1.0, 2.0]);
        assert!(plan.segments.iter().all(|s| s.shift_secs == 0.0));
        let reencode = plan.reencode.unwrap();
        assert!(
            matches!(reencode.video, VideoEncoder::Os { ref encoder } if encoder.ffmpeg_name == "h264_mf")
        );
        assert_eq!(reencode.audio, AudioCodec::Aac);
        assert_eq!(plan.output_container, Container::Mp4);
    }

    #[test]
    fn software_codecs_always_have_an_encoder() {
        let dir = tempfile::tempdir().unwrap();
        for (codec, container, encoder) in [
            ("vp9", Container::Webm, VideoEncoder::Vp9),
            ("av1", Container::Mp4, VideoEncoder::Av1),
        ] {
            let plan = build_video_plan(
                &info(dir.path(), codec, container),
                &table(),
                None,
                &request(dir.path(), &[30], CutMode::Precise),
            )
            .unwrap();
            assert_eq!(plan.reencode.unwrap().video, encoder);
            assert_eq!(plan.output_container, container);
        }
    }

    #[test]
    fn without_a_suitable_encoder_the_plan_asks_then_uses_webm() {
        let dir = tempfile::tempdir().unwrap();
        let mut request = request(dir.path(), &[30], CutMode::Precise);
        let plan = build_video_plan(
            &info(dir.path(), "hevc", Container::Mp4),
            &table(),
            Some(&mf_support()),
            &request,
        )
        .unwrap();
        assert_eq!(
            plan.needs_choice.as_deref(),
            Some("No HEVC encoder on this computer")
        );
        assert!(!plan.is_ready());

        request.fallback = PreciseFallback::Webm;
        let plan = build_video_plan(
            &info(dir.path(), "mpeg4", Container::Avi),
            &table(),
            Some(&mf_support()),
            &request,
        )
        .unwrap();
        assert!(plan.is_ready());
        assert_eq!(plan.output_container, Container::Webm);
        assert_eq!(plan.segments[0].file_name, "talk - 01.webm");
        assert_eq!(
            plan.reencode,
            Some(Reencode {
                video: VideoEncoder::Vp9,
                audio: AudioCodec::Opus
            })
        );
    }

    #[test]
    fn a_ten_bit_source_does_not_fit_an_operating_system_encoder() {
        let dir = tempfile::tempdir().unwrap();
        let mut deep = info(dir.path(), "h264", Container::Mp4);
        if let Some(v) = deep.video.as_mut() {
            v.bit_depth = 10;
        }
        let plan = build_video_plan(
            &deep,
            &table(),
            Some(&mf_support()),
            &request(dir.path(), &[30], CutMode::Precise),
        )
        .unwrap();
        assert!(plan.needs_choice.unwrap().contains("10-bit"));
    }

    #[test]
    fn transport_streams_keep_h264_but_not_vp9() {
        assert_eq!(
            precise_container(Container::Ts, VideoCodec::H264),
            Container::Ts
        );
        assert_eq!(
            precise_container(Container::Ts, VideoCodec::Vp9),
            Container::Mkv
        );
        assert_eq!(
            precise_container(Container::Avi, VideoCodec::H264),
            Container::Mkv
        );
        assert_eq!(
            precise_container(Container::Webm, VideoCodec::H264),
            Container::Mkv
        );
    }

    #[test]
    fn refuses_to_overwrite_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let info = info(dir.path(), "h264", Container::Mkv);
        std::fs::write(&info.path, b"source").unwrap();
        let mut request = request(dir.path(), &[30], CutMode::Lossless);
        request.template = "{name}".into();
        // Two parts both named after the source: the first would be the source itself.
        assert!(matches!(
            build_video_plan(&info, &table(), None, &request),
            Err(MediaError::WouldOverwriteSource(_))
        ));
    }

    #[test]
    fn lists_existing_outputs_as_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("talk - 02.mkv"), b"existing").unwrap();
        let plan = build_video_plan(
            &info(dir.path(), "h264", Container::Mkv),
            &table(),
            None,
            &request(dir.path(), &[30], CutMode::Lossless),
        )
        .unwrap();
        assert_eq!(plan.conflicts, vec![dir.path().join("talk - 02.mkv")]);
    }
}
