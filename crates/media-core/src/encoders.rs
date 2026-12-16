//! Which H.264 and HEVC encoders work on this computer.
//!
//! The app encodes H.264 and HEVC only through the operating system's encoders: Media Foundation
//! on Windows, VideoToolbox on macOS, VAAPI on Linux. That the video sidecar was built with them
//! says nothing about this computer, so each is tried with a real one-frame encode. Hardware
//! encoders are tried one at a time with a time limit; a busy or slow encoder is reported as
//! unknown, so the caller can try again, never as missing.

use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::error::{MediaError, Result};
use crate::ffmpeg::{Ffmpeg, StdinMode, run_lines};
use crate::media_info::VideoStream;

/// How long one trial encode may take.
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

/// Video codecs the converter and the precise cut write.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VideoCodec {
    H264,
    Hevc,
    Vp9,
    Av1,
}

impl VideoCodec {
    /// The codec for FFmpeg's codec name, if the app can write it.
    pub fn from_ffmpeg(codec: &str) -> Option<Self> {
        Some(match codec {
            "h264" => VideoCodec::H264,
            "hevc" => VideoCodec::Hevc,
            "vp9" => VideoCodec::Vp9,
            "av1" => VideoCodec::Av1,
            _ => return None,
        })
    }

    pub fn label(self) -> &'static str {
        match self {
            VideoCodec::H264 => "H.264",
            VideoCodec::Hevc => "HEVC",
            VideoCodec::Vp9 => "VP9",
            VideoCodec::Av1 => "AV1",
        }
    }
}

/// The operating-system encoder framework.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Framework {
    MediaFoundation {
        /// Whether the encoder needed `-hw_encoding 1`, which selects a hardware encoder.
        hardware: bool,
    },
    VideoToolbox {
        /// Whether the encoder needed `-allow_sw 1`, falling back to Apple's software encoder.
        software: bool,
    },
    Vaapi {
        device: PathBuf,
    },
}

impl Framework {
    pub fn label(&self) -> &'static str {
        match self {
            Framework::MediaFoundation { .. } => "Media Foundation",
            Framework::VideoToolbox { .. } => "VideoToolbox",
            Framework::Vaapi { .. } => "VAAPI",
        }
    }
}

/// An operating-system encoder that passed its trial.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsEncoder {
    pub codec: VideoCodec,
    /// FFmpeg's encoder name, such as `h264_mf`.
    pub ffmpeg_name: String,
    pub framework: Framework,
}

impl OsEncoder {
    /// Arguments that select this encoder for the output, after the input and before the output
    /// options. Every path feeds 8-bit 4:2:0 frames, which these encoders accept most widely.
    pub fn output_args(&self) -> Vec<String> {
        let mut args = Vec::new();
        match &self.framework {
            Framework::MediaFoundation { hardware } => {
                args.extend(["-pix_fmt".into(), "nv12".into()]);
                args.extend(["-c:v".into(), self.ffmpeg_name.clone()]);
                if *hardware {
                    args.extend(["-hw_encoding".into(), "1".into()]);
                }
            }
            Framework::VideoToolbox { software } => {
                args.extend(["-pix_fmt".into(), "nv12".into()]);
                args.extend(["-c:v".into(), self.ffmpeg_name.clone()]);
                if *software {
                    args.extend(["-allow_sw".into(), "1".into()]);
                }
            }
            Framework::Vaapi { .. } => args.extend(["-c:v".into(), self.ffmpeg_name.clone()]),
        }
        args
    }

    /// Arguments before the input: VAAPI needs its device.
    pub fn input_args(&self) -> Vec<String> {
        match &self.framework {
            Framework::Vaapi { device } => vec![
                "-init_hw_device".into(),
                format!("vaapi=va:{}", device.display()),
                "-filter_hw_device".into(),
                "va".into(),
            ],
            _ => Vec::new(),
        }
    }

    /// The last step of the video filter chain: VAAPI encodes frames uploaded to the device.
    pub fn filter_suffix(&self) -> Option<&'static str> {
        matches!(self.framework, Framework::Vaapi { .. }).then_some("format=nv12,hwupload")
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum Availability {
    Available {
        encoder: OsEncoder,
    },
    /// The encoder does not work on this computer.
    Unavailable {
        reason: String,
    },
    /// The trial did not finish or failed in a way that may pass later, such as a busy device.
    Unknown {
        reason: String,
    },
}

impl Availability {
    pub fn encoder(&self) -> Option<&OsEncoder> {
        match self {
            Availability::Available { encoder } => Some(encoder),
            _ => None,
        }
    }

    fn rank(&self) -> u8 {
        match self {
            Availability::Available { .. } => 2,
            Availability::Unknown { .. } => 1,
            Availability::Unavailable { .. } => 0,
        }
    }
}

/// What this computer can encode through the operating system.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EncoderSupport {
    pub h264: Availability,
    pub hevc: Availability,
}

impl EncoderSupport {
    pub fn for_codec(&self, codec: VideoCodec) -> Option<&Availability> {
        match codec {
            VideoCodec::H264 => Some(&self.h264),
            VideoCodec::Hevc => Some(&self.hevc),
            VideoCodec::Vp9 | VideoCodec::Av1 => None,
        }
    }

    /// Whether every result is settled, so the whole report can be kept for the session.
    pub fn is_settled(&self) -> bool {
        !matches!(self.h264, Availability::Unknown { .. })
            && !matches!(self.hevc, Availability::Unknown { .. })
    }
}

/// A candidate trial: encoder name and how it is selected.
struct Candidate {
    codec: VideoCodec,
    ffmpeg_name: &'static str,
    framework: Framework,
}

fn candidates() -> Vec<Candidate> {
    let mut list = Vec::new();
    if cfg!(windows) {
        for (codec, name) in [(VideoCodec::H264, "h264_mf"), (VideoCodec::Hevc, "hevc_mf")] {
            // Hardware first: HEVC through Media Foundation often works only that way.
            for hardware in [true, false] {
                list.push(Candidate {
                    codec,
                    ffmpeg_name: name,
                    framework: Framework::MediaFoundation { hardware },
                });
            }
        }
    } else if cfg!(target_os = "macos") {
        for (codec, name) in [
            (VideoCodec::H264, "h264_videotoolbox"),
            (VideoCodec::Hevc, "hevc_videotoolbox"),
        ] {
            for software in [false, true] {
                list.push(Candidate {
                    codec,
                    ffmpeg_name: name,
                    framework: Framework::VideoToolbox { software },
                });
            }
        }
    } else {
        for device in render_devices() {
            for (codec, name) in [
                (VideoCodec::H264, "h264_vaapi"),
                (VideoCodec::Hevc, "hevc_vaapi"),
            ] {
                list.push(Candidate {
                    codec,
                    ffmpeg_name: name,
                    framework: Framework::Vaapi {
                        device: device.clone(),
                    },
                });
            }
        }
    }
    list
}

/// Linux render nodes, such as `/dev/dri/renderD128`.
fn render_devices() -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir("/dev/dri") else {
        return Vec::new();
    };
    let mut devices: Vec<PathBuf> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("renderD"))
        .map(|e| e.path())
        .collect();
    devices.sort();
    devices
}

/// The trial encode's arguments for one candidate.
fn trial_args(candidate: &Candidate) -> Vec<String> {
    let encoder = OsEncoder {
        codec: candidate.codec,
        ffmpeg_name: candidate.ffmpeg_name.to_owned(),
        framework: candidate.framework.clone(),
    };
    let mut filter = "color=c=black:s=640x360:r=30:d=1,format=nv12".to_owned();
    if let Some(suffix) = encoder.filter_suffix() {
        filter = format!("{filter},{suffix}");
    }
    let mut args: Vec<String> = ["-hide_banner", "-nostdin", "-loglevel", "error"]
        .map(String::from)
        .to_vec();
    args.extend(encoder.input_args());
    args.extend([
        "-filter_complex".into(),
        filter,
        "-frames:v".into(),
        "1".into(),
    ]);
    // The source already is NV12; MF and VideoToolbox options other than the pixel format apply.
    let mut output = encoder.output_args();
    if let Some(i) = output.iter().position(|a| a == "-pix_fmt") {
        output.drain(i..i + 2);
    }
    args.extend(output);
    args.extend(["-f".into(), "null".into(), "-".into()]);
    args
}

/// Tries the operating system's H.264 and HEVC encoders, one at a time.
pub async fn probe_encoders(ff: &Ffmpeg, cancel: &CancellationToken) -> Result<EncoderSupport> {
    let none = |codec: VideoCodec| Availability::Unavailable {
        reason: if cfg!(target_os = "linux") {
            format!(
                "No {} hardware encoder: this computer has no VAAPI video device",
                codec.label()
            )
        } else {
            format!("No {} encoder on this computer", codec.label())
        },
    };
    let mut support = EncoderSupport {
        h264: none(VideoCodec::H264),
        hevc: none(VideoCodec::Hevc),
    };
    for candidate in candidates() {
        let current = match candidate.codec {
            VideoCodec::H264 => &support.h264,
            _ => &support.hevc,
        };
        if current.encoder().is_some() {
            continue;
        }
        let result = trial(ff, &candidate, cancel).await?;
        let slot = match candidate.codec {
            VideoCodec::H264 => &mut support.h264,
            _ => &mut support.hevc,
        };
        // Keep the most hopeful result across a codec's candidates.
        if result.rank() >= slot.rank() {
            *slot = result;
        }
    }
    Ok(support)
}

async fn trial(
    ff: &Ffmpeg,
    candidate: &Candidate,
    cancel: &CancellationToken,
) -> Result<Availability> {
    let args = trial_args(candidate);
    let token = cancel.child_token();
    let run = run_lines(ff, &args, &token, StdinMode::Null, |_| {});
    let label = format!(
        "{} through {}",
        candidate.codec.label(),
        candidate.framework.label()
    );
    match tokio::time::timeout(PROBE_TIMEOUT, run).await {
        Err(_) => {
            token.cancel();
            Ok(Availability::Unknown {
                reason: format!("The {label} encoder did not answer in time"),
            })
        }
        Ok(Err(MediaError::Cancelled)) if !cancel.is_cancelled() => Ok(Availability::Unknown {
            reason: format!("The {label} encoder did not answer in time"),
        }),
        Ok(Err(e)) => Err(e),
        Ok(Ok(out)) if out.status.success() => Ok(Availability::Available {
            encoder: OsEncoder {
                codec: candidate.codec,
                ffmpeg_name: candidate.ffmpeg_name.to_owned(),
                framework: candidate.framework.clone(),
            },
        }),
        Ok(Ok(out)) => {
            let error = out.failure();
            if let MediaError::EngineDependencyMissing { .. } = error {
                return Err(error);
            }
            Ok(classify_failure(&label, &out.stderr))
        }
    }
}

/// A failed trial: busy or out-of-resources errors may pass later; anything else means the encoder
/// does not work here.
fn classify_failure(label: &str, stderr: &str) -> Availability {
    let lower = stderr.to_ascii_lowercase();
    let transient = [
        "busy",
        "resource",
        "temporarily",
        "out of memory",
        "0x8007000e",
    ]
    .iter()
    .any(|word| lower.contains(word));
    let detail = stderr
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .map(|l| format!(" ({})", l.trim()))
        .unwrap_or_default();
    if transient {
        Availability::Unknown {
            reason: format!("The {label} encoder is busy{detail}"),
        }
    } else {
        Availability::Unavailable {
            reason: format!("The {label} encoder does not work on this computer{detail}"),
        }
    }
}

/// Whether `encoder` can encode `video`, or why not. The operating-system paths feed 8-bit
/// frames, so a deeper source would silently lose precision; and each has a largest picture.
pub fn encoder_fits(encoder: &OsEncoder, video: &VideoStream) -> std::result::Result<(), String> {
    if video.bit_depth > 8 {
        return Err(format!(
            "This video is {}-bit; the {} path encodes 8-bit only",
            video.bit_depth,
            encoder.framework.label()
        ));
    }
    let max = match encoder.codec {
        VideoCodec::H264 => 4096,
        _ => 8192,
    };
    if video.width > max || video.height > max {
        return Err(format!(
            "This video is {} × {}; {} encodes at most {max} pixels on a side",
            video.width,
            video.height,
            encoder.codec.label()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn video(bit_depth: u8, width: u32, height: u32) -> VideoStream {
        VideoStream {
            index: 0,
            codec: "h264".into(),
            profile: None,
            width,
            height,
            pixel_format: None,
            bit_depth,
            frame_rate: None,
        }
    }

    fn mf(hardware: bool) -> OsEncoder {
        OsEncoder {
            codec: VideoCodec::H264,
            ffmpeg_name: "h264_mf".into(),
            framework: Framework::MediaFoundation { hardware },
        }
    }

    #[test]
    fn media_foundation_gets_nv12_and_the_hardware_switch() {
        assert_eq!(
            mf(true).output_args(),
            ["-pix_fmt", "nv12", "-c:v", "h264_mf", "-hw_encoding", "1"]
        );
        assert_eq!(
            mf(false).output_args(),
            ["-pix_fmt", "nv12", "-c:v", "h264_mf"]
        );
        assert!(mf(true).input_args().is_empty());
        assert_eq!(mf(true).filter_suffix(), None);
    }

    #[test]
    fn videotoolbox_may_fall_back_to_software() {
        let vt = OsEncoder {
            codec: VideoCodec::Hevc,
            ffmpeg_name: "hevc_videotoolbox".into(),
            framework: Framework::VideoToolbox { software: true },
        };
        assert_eq!(
            vt.output_args(),
            [
                "-pix_fmt",
                "nv12",
                "-c:v",
                "hevc_videotoolbox",
                "-allow_sw",
                "1"
            ]
        );
    }

    #[test]
    fn vaapi_needs_its_device_and_an_upload() {
        let va = OsEncoder {
            codec: VideoCodec::H264,
            ffmpeg_name: "h264_vaapi".into(),
            framework: Framework::Vaapi {
                device: PathBuf::from("/dev/dri/renderD128"),
            },
        };
        assert_eq!(
            va.input_args(),
            [
                "-init_hw_device",
                "vaapi=va:/dev/dri/renderD128",
                "-filter_hw_device",
                "va"
            ]
        );
        assert_eq!(va.output_args(), ["-c:v", "h264_vaapi"]);
        assert_eq!(va.filter_suffix(), Some("format=nv12,hwupload"));
    }

    #[test]
    fn trial_encodes_one_nv12_frame_to_nowhere() {
        let args = trial_args(&Candidate {
            codec: VideoCodec::H264,
            ffmpeg_name: "h264_mf",
            framework: Framework::MediaFoundation { hardware: true },
        });
        let joined = args.join(" ");
        assert!(joined.contains("-filter_complex color=c=black:s=640x360:r=30:d=1,format=nv12"));
        assert!(
            joined.contains("-frames:v 1 -c:v h264_mf -hw_encoding 1 -f null -"),
            "{joined}"
        );
        assert!(!joined.contains("-pix_fmt"));
    }

    #[test]
    fn busy_encoders_are_unknown_and_others_unavailable() {
        assert!(matches!(
            classify_failure("H.264", "Error: device or resource busy"),
            Availability::Unknown { .. }
        ));
        let Availability::Unavailable { reason } =
            classify_failure("HEVC through Media Foundation", "could not create MFT\n")
        else {
            panic!("expected unavailable");
        };
        assert!(
            reason.contains("HEVC through Media Foundation")
                && reason.contains("could not create MFT")
        );
    }

    #[test]
    fn deep_or_huge_sources_do_not_fit() {
        assert!(encoder_fits(&mf(true), &video(8, 1920, 1080)).is_ok());
        assert!(
            encoder_fits(&mf(true), &video(10, 1920, 1080))
                .unwrap_err()
                .contains("10-bit")
        );
        assert!(
            encoder_fits(&mf(true), &video(8, 7680, 4320))
                .unwrap_err()
                .contains("4096")
        );
    }

    #[test]
    fn only_unknown_results_are_unsettled() {
        let settled = EncoderSupport {
            h264: Availability::Available { encoder: mf(true) },
            hevc: Availability::Unavailable { reason: "x".into() },
        };
        assert!(settled.is_settled());
        let unsettled = EncoderSupport {
            hevc: Availability::Unknown {
                reason: "busy".into(),
            },
            ..settled
        };
        assert!(!unsettled.is_settled());
    }
}
