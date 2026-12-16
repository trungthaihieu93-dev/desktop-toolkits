//! Media core for Desktop Toolkits: MP3 probing, waveform peaks, silence detection and lossless
//! splitting, driven through an FFmpeg executable whose path the caller supplies.
//!
//! This crate has no Tauri dependency, so everything here is testable without the app.

mod audio_input;
pub mod convert;
pub mod encoders;
pub mod encoding;
pub mod error;
pub mod ffmpeg;
pub mod frames;
pub mod markers;
pub mod media_info;
pub mod naming;
mod output;
pub mod peaks;
pub mod preview;
pub mod probe;
pub mod silence;
pub mod split_exec;
pub mod split_plan;
pub mod video_split_exec;
pub mod video_split_plan;

pub use audio_input::AudioInput;
pub use convert::{
    AudioFormat, ConversionPlan, ConversionRequest, RemuxOption, Resolution, Target, VideoFormat,
    create_preview_copy, execute_conversion, plan_conversion, remux_options,
};
pub use encoders::{
    Availability, EncoderSupport, Framework, OsEncoder, VideoCodec, encoder_fits, probe_encoders,
};
pub use encoding::{AudioCodec, Quality, VideoEncoder};
pub use error::{MediaError, Result};
pub use ffmpeg::Ffmpeg;
pub use frames::{FrameTable, frame_table};
pub use markers::{equal_part_markers, interval_markers};
pub use media_info::{
    AudioStream, Container, MediaInfo, PROBE_TIME_LIMIT, VideoStream, probe_media,
    probe_media_within,
};
pub use peaks::{Peaks, compute_peaks};
pub use preview::{StillKind, frame_jpeg};
pub use probe::{AudioInfo, MpegVersion, Tags, probe, probe_within};
pub use silence::{SilenceOptions, SilenceSpan, detect_silence, markers_from_silence};
pub use split_exec::{SplitOutcome, SplitProgress, SplitStage, SplitStatus, execute_split};
pub use split_plan::{PlannedSegment, SplitPlan, build_plan, snap_to_frame};
pub use video_split_exec::execute_video_split;
pub use video_split_plan::{
    CutMode, PreciseFallback, Reencode, VideoSegment, VideoSplitPlan, VideoSplitRequest,
    build_video_plan,
};

/// Cancellation token used by every long operation.
pub use tokio_util::sync::CancellationToken;
