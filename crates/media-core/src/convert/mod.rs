//! Converting one media file: remux into another container, re-encode video, or write audio,
//! through the shared safe output. Also the small WebM preview copy the video splitter plays
//! when the webview cannot play the source.

mod exec;
mod target;

pub use exec::{
    ConversionPlan, ConversionRequest, create_preview_copy, execute_conversion, plan_conversion,
};
pub use target::{
    AudioFormat, RemuxOption, Resolution, Target, VideoFormat, container_holds, remux_options,
};
