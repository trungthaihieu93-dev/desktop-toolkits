//! Silence detection with FFmpeg's `silencedetect` filter, and markers suggested from it.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::audio_input::AudioInput;
use crate::error::{MediaError, Result};
use crate::ffmpeg::{Ffmpeg, StdinMode, run_lines};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SilenceOptions {
    /// Level below which audio counts as silent, in dB (negative).
    pub threshold_db: f64,
    /// Shortest silence that counts, in seconds.
    pub min_duration_secs: f64,
}

impl Default for SilenceOptions {
    fn default() -> Self {
        Self {
            threshold_db: -50.0,
            min_duration_secs: 1.5,
        }
    }
}

impl SilenceOptions {
    fn validate(&self) -> Result<()> {
        if !(self.threshold_db.is_finite() && (-120.0..0.0).contains(&self.threshold_db)) {
            return Err(MediaError::InvalidSettings(
                "the silence threshold must be between -120 dB and 0 dB".into(),
            ));
        }
        if !(self.min_duration_secs.is_finite() && self.min_duration_secs > 0.0) {
            return Err(MediaError::InvalidSettings(
                "the minimum silence must be longer than 0 seconds".into(),
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SilenceSpan {
    pub start_secs: f64,
    pub end_secs: f64,
}

/// Finds silent spans in the audio `input` of a file of `duration_secs`. Times are in FFmpeg's
/// seek coordinates, the same as a video's frame table.
pub async fn detect_silence(
    ff: &Ffmpeg,
    path: &Path,
    input: &AudioInput,
    options: SilenceOptions,
    duration_secs: f64,
    cancel: &CancellationToken,
) -> Result<Vec<SilenceSpan>> {
    options.validate()?;
    if !path.is_file() {
        return Err(MediaError::FileNotFound(path.to_path_buf()));
    }
    let filter = format!(
        "silencedetect=noise={}dB:duration={}",
        options.threshold_db, options.min_duration_secs
    );
    let mut args: Vec<std::ffi::OsString> =
        ["-hide_banner", "-nostdin", "-nostats", "-loglevel", "info"]
            .map(Into::into)
            .to_vec();
    args.extend(input.input_args(path));
    args.extend(input.map_args());
    args.extend([
        "-af".into(),
        filter.into(),
        "-f".into(),
        "null".into(),
        "-".into(),
    ]);
    let out = run_lines(ff, &args, cancel, StdinMode::Null, |_| {}).await?;
    if !out.status.success() {
        return Err(out.failure());
    }
    // silencedetect reports times with only this stream mapped; move them to a cut's timeline.
    let (offset, _) = input.offset_secs(ff, path, cancel).await?;
    let mut spans = parse_silencedetect(&out.stderr, duration_secs - offset);
    for span in &mut spans {
        span.start_secs += offset;
        span.end_secs += offset;
    }
    Ok(spans)
}

/// Parses `silence_start: S` and `silence_end: E | silence_duration: D` lines. A start without an
/// end is silence that runs to the end of the file.
pub fn parse_silencedetect(stderr: &str, duration_secs: f64) -> Vec<SilenceSpan> {
    let mut spans = Vec::new();
    let mut open: Option<f64> = None;
    for line in stderr.lines() {
        if let Some(value) = after(line, "silence_start:") {
            open = Some(value.max(0.0));
        } else if let Some(value) = after(line, "silence_end:") {
            let start = open.take().unwrap_or(0.0);
            spans.push(SilenceSpan {
                start_secs: start,
                end_secs: value.min(duration_secs),
            });
        }
    }
    if let Some(start) = open {
        spans.push(SilenceSpan {
            start_secs: start,
            end_secs: duration_secs,
        });
    }
    spans
}

fn after(line: &str, key: &str) -> Option<f64> {
    let rest = line.split(key).nth(1)?.trim_start();
    let number: String = rest
        .chars()
        .take_while(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | 'e' | 'E' | '+'))
        .collect();
    number.parse().ok()
}

/// Suggests one marker in the middle of each silent span. Spans touching the start or end of the
/// file give no marker, since a cut there would leave a segment of only silence.
///
/// `silencedetect` reports times on the decoded audio, which omits the encoder's delay and padding
/// (together under two frames), while `duration_secs` counts every frame. A span within three frames
/// of an edge therefore counts as touching it.
pub fn markers_from_silence(
    spans: &[SilenceSpan],
    duration_secs: f64,
    frame_duration_secs: f64,
) -> Vec<f64> {
    let edge = 3.0 * frame_duration_secs;
    spans
        .iter()
        .filter(|s| s.start_secs > edge)
        .filter(|s| s.end_secs < duration_secs - edge)
        .map(|s| (s.start_secs + s.end_secs) / 2.0)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    const FRAME: f64 = 1152.0 / 44_100.0;

    fn fixture(name: &str) -> String {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/ffmpeg-output")
            .join(name);
        std::fs::read_to_string(path).expect("captured FFmpeg output exists")
    }

    #[test]
    fn parses_two_gaps_between_three_tones() {
        let spans = parse_silencedetect(&fixture("silence-three-tones.stderr.txt"), 13.0);
        assert_eq!(
            spans,
            vec![
                SilenceSpan {
                    start_secs: 3.0,
                    end_secs: 5.0
                },
                SilenceSpan {
                    start_secs: 8.0,
                    end_secs: 10.0
                },
            ]
        );
        assert_eq!(markers_from_silence(&spans, 13.0, FRAME), vec![4.0, 9.0]);
    }

    #[test]
    fn silence_at_the_edges_gives_no_marker() {
        let spans = parse_silencedetect(&fixture("silence-edge.stderr.txt"), 12.068);
        assert_eq!(spans.len(), 3);
        assert_eq!(spans[0].start_secs, 0.0);
        // The frame timeline (12.068 s) is longer than the decoded audio (12.0 s).
        assert_eq!(markers_from_silence(&spans, 12.068, FRAME), vec![6.0]);
    }

    #[test]
    fn an_unfinished_silence_runs_to_the_end() {
        let stderr = "[silencedetect @ 0x1] silence_start: 10.5\n";
        assert_eq!(
            parse_silencedetect(stderr, 12.0),
            vec![SilenceSpan {
                start_secs: 10.5,
                end_secs: 12.0
            }]
        );
    }

    #[test]
    fn reads_mono_channel_prefixed_lines() {
        let stderr = "[silencedetect @ 0x1] channel: 0 | silence_start: 1.25\n\
                      [silencedetect @ 0x1] channel: 0 | silence_end: 2.75 | silence_duration: 1.5\n";
        assert_eq!(
            parse_silencedetect(stderr, 5.0),
            vec![SilenceSpan {
                start_secs: 1.25,
                end_secs: 2.75
            }]
        );
    }

    #[test]
    fn rejects_unusable_settings() {
        let bad = [
            SilenceOptions {
                threshold_db: 3.0,
                min_duration_secs: 1.0,
            },
            SilenceOptions {
                threshold_db: f64::NAN,
                min_duration_secs: 1.0,
            },
            SilenceOptions {
                threshold_db: -50.0,
                min_duration_secs: 0.0,
            },
        ];
        for options in bad {
            assert!(matches!(
                options.validate(),
                Err(MediaError::InvalidSettings(_))
            ));
        }
        assert!(SilenceOptions::default().validate().is_ok());
    }
}
