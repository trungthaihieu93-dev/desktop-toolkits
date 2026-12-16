//! Encoder settings shared by the precise cut and the converter: which encoder, at which quality,
//! as FFmpeg arguments.
//!
//! Quality levels are comparable within one encoder, not across encoders. Each maps to one
//! documented setting: constant quality for VP9 and AV1, the operating-system encoder's quality or
//! bitrate control, LAME's VBR level, bitrates for AAC and Opus.

use serde::{Deserialize, Serialize};

use crate::encoders::{Framework, OsEncoder, VideoCodec};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Quality {
    /// Closest to the source; largest file.
    High,
    #[default]
    Balanced,
    /// Smallest file; some loss may show.
    Small,
}

/// A video encoder the app can use.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum VideoEncoder {
    /// H.264 or HEVC through the operating system.
    Os { encoder: OsEncoder },
    /// VP9 through libvpx.
    Vp9,
    /// AV1 through SVT-AV1.
    Av1,
}

impl VideoEncoder {
    pub fn codec(&self) -> VideoCodec {
        match self {
            VideoEncoder::Os { encoder } => encoder.codec,
            VideoEncoder::Vp9 => VideoCodec::Vp9,
            VideoEncoder::Av1 => VideoCodec::Av1,
        }
    }

    /// Arguments before the input (VAAPI's device).
    pub fn input_args(&self) -> Vec<String> {
        match self {
            VideoEncoder::Os { encoder } => encoder.input_args(),
            _ => Vec::new(),
        }
    }

    /// The last step of the video filter chain, if the encoder needs one.
    pub fn filter_suffix(&self) -> Option<&'static str> {
        match self {
            VideoEncoder::Os { encoder } => encoder.filter_suffix(),
            _ => None,
        }
    }

    /// Output arguments selecting the encoder at `quality`, for an output `height` pixels tall.
    pub fn output_args(&self, quality: Quality, height: u32) -> Vec<String> {
        let pick = |high: &str, balanced: &str, small: &str| {
            match quality {
                Quality::High => high,
                Quality::Balanced => balanced,
                Quality::Small => small,
            }
            .to_owned()
        };
        let mut args = Vec::new();
        match self {
            VideoEncoder::Vp9 => {
                args.extend(strings(&["-c:v", "libvpx-vp9", "-b:v", "0", "-crf"]));
                args.push(pick("24", "32", "40"));
                args.extend(strings(&[
                    "-deadline",
                    "good",
                    "-cpu-used",
                    "4",
                    "-row-mt",
                    "1",
                ]));
            }
            VideoEncoder::Av1 => {
                args.extend(strings(&["-c:v", "libsvtav1", "-crf"]));
                args.push(pick("24", "32", "40"));
                args.extend(strings(&["-preset", "8"]));
            }
            VideoEncoder::Os { encoder } => {
                args.extend(encoder.output_args());
                match &encoder.framework {
                    // Media Foundation's quality-based rate control, 0 to 100.
                    Framework::MediaFoundation { .. } => {
                        args.extend(strings(&["-rate_control", "quality", "-quality"]));
                        args.push(pick("80", "65", "50"));
                    }
                    // A bitrate: VideoToolbox's constant quality works on Apple silicon only.
                    Framework::VideoToolbox { .. } => {
                        let per_1080p: u64 = match quality {
                            Quality::High => 12_000,
                            Quality::Balanced => 8_000,
                            Quality::Small => 4_000,
                        };
                        let h = u64::from(height.max(144));
                        let kbps = (per_1080p * h * h / (1080 * 1080)).max(300);
                        args.push("-b:v".into());
                        args.push(format!("{kbps}k"));
                    }
                    // VAAPI's constant quantiser; lower is better.
                    Framework::Vaapi { .. } => {
                        args.extend(strings(&["-rc_mode", "CQP", "-qp"]));
                        args.push(pick("20", "25", "30"));
                    }
                }
            }
        }
        args
    }
}

/// Audio encoders the app writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AudioCodec {
    Aac,
    Opus,
    Mp3,
    Flac,
    /// 16-bit PCM, for WAV.
    Pcm16,
    /// 24-bit PCM, for WAV from deeper sources.
    Pcm24,
}

impl AudioCodec {
    /// Output arguments selecting the encoder at `quality`.
    pub fn output_args(self, quality: Quality) -> Vec<String> {
        let pick = |high: &str, balanced: &str, small: &str| {
            match quality {
                Quality::High => high,
                Quality::Balanced => balanced,
                Quality::Small => small,
            }
            .to_owned()
        };
        match self {
            AudioCodec::Aac => vec![
                "-c:a".into(),
                "aac".into(),
                "-b:a".into(),
                pick("256k", "192k", "128k"),
            ],
            AudioCodec::Opus => vec![
                "-c:a".into(),
                "libopus".into(),
                "-b:a".into(),
                pick("160k", "128k", "96k"),
            ],
            // LAME's VBR levels: 0 is best, 9 is smallest.
            AudioCodec::Mp3 => vec![
                "-c:a".into(),
                "libmp3lame".into(),
                "-q:a".into(),
                pick("0", "2", "5"),
            ],
            AudioCodec::Flac => vec![
                "-c:a".into(),
                "flac".into(),
                "-compression_level".into(),
                pick("5", "5", "8"),
            ],
            AudioCodec::Pcm16 => strings(&["-c:a", "pcm_s16le"]),
            AudioCodec::Pcm24 => strings(&["-c:a", "pcm_s24le"]),
        }
    }
}

fn strings(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|&p| p.to_owned()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn software_video_encoders_use_constant_quality() {
        assert_eq!(
            VideoEncoder::Vp9.output_args(Quality::Balanced, 1080),
            [
                "-c:v",
                "libvpx-vp9",
                "-b:v",
                "0",
                "-crf",
                "32",
                "-deadline",
                "good",
                "-cpu-used",
                "4",
                "-row-mt",
                "1"
            ]
        );
        assert_eq!(
            VideoEncoder::Av1.output_args(Quality::High, 1080),
            ["-c:v", "libsvtav1", "-crf", "24", "-preset", "8"]
        );
    }

    #[test]
    fn media_foundation_gets_its_quality_control() {
        let mf = VideoEncoder::Os {
            encoder: OsEncoder {
                codec: VideoCodec::H264,
                ffmpeg_name: "h264_mf".into(),
                framework: Framework::MediaFoundation { hardware: true },
            },
        };
        assert_eq!(
            mf.output_args(Quality::Small, 1080),
            [
                "-pix_fmt",
                "nv12",
                "-c:v",
                "h264_mf",
                "-hw_encoding",
                "1",
                "-rate_control",
                "quality",
                "-quality",
                "50"
            ]
        );
        assert_eq!(mf.codec(), VideoCodec::H264);
    }

    #[test]
    fn videotoolbox_gets_a_bitrate_for_the_picture_size() {
        let vt = VideoEncoder::Os {
            encoder: OsEncoder {
                codec: VideoCodec::Hevc,
                ffmpeg_name: "hevc_videotoolbox".into(),
                framework: Framework::VideoToolbox { software: false },
            },
        };
        let args = vt.output_args(Quality::Balanced, 1080);
        assert!(
            args.ends_with(&["-b:v".to_owned(), "8000k".to_owned()]),
            "{args:?}"
        );
        let args = vt.output_args(Quality::Balanced, 720);
        assert!(
            args.ends_with(&["-b:v".to_owned(), "3555k".to_owned()]),
            "{args:?}"
        );
    }

    #[test]
    fn audio_quality_levels_map_to_one_setting_each() {
        assert_eq!(
            AudioCodec::Aac.output_args(Quality::Balanced),
            ["-c:a", "aac", "-b:a", "192k"]
        );
        assert_eq!(
            AudioCodec::Mp3.output_args(Quality::High),
            ["-c:a", "libmp3lame", "-q:a", "0"]
        );
        assert_eq!(
            AudioCodec::Pcm16.output_args(Quality::Small),
            ["-c:a", "pcm_s16le"]
        );
    }
}
