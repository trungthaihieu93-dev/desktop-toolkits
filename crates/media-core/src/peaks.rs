//! Waveform peaks: FFmpeg decodes to low-rate mono PCM on stdout, and Rust reduces it to one peak
//! per bucket while streaming, so a multi-hour file never sits in memory.

use std::path::Path;

use serde::Serialize;
use tokio_util::sync::CancellationToken;

use crate::audio_input::AudioInput;
use crate::error::{MediaError, Result};
use crate::ffmpeg::{Ffmpeg, run_bytes};
use crate::frames::first_packet_secs;

/// Sample rate of the decoded audio used for peaks. High enough for a waveform overview.
pub const PEAK_SAMPLE_RATE: u32 = 8_000;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Peaks {
    /// Peak amplitude per bucket, from 0.0 (silence) to 1.0 (full scale).
    pub peaks: Vec<f32>,
    /// Seconds of audio each peak covers.
    pub seconds_per_peak: f64,
    /// Time of the first peak in FFmpeg's seek coordinates: where the audio starts, which in a
    /// video can be after the video's start.
    pub start_secs: f64,
}

/// Computes about `peak_count` peaks of the audio `input` of a file of `duration_secs`.
pub async fn compute_peaks(
    ff: &Ffmpeg,
    path: &Path,
    input: &AudioInput,
    duration_secs: f64,
    peak_count: usize,
    cancel: &CancellationToken,
) -> Result<Peaks> {
    if !path.is_file() {
        return Err(MediaError::FileNotFound(path.to_path_buf()));
    }
    if peak_count == 0 || duration_secs.is_nan() || duration_secs <= 0.0 {
        return Err(MediaError::InvalidSettings(
            "peaks need a positive duration and peak count".into(),
        ));
    }
    // An MP3's audio is the whole file; another file's audio may start after its video.
    let start_secs = if input.is_mp3() {
        0.0
    } else {
        first_packet_secs(ff, path, input, cancel).await?
    };
    let mut reducer = PeakReducer::new(samples_per_bucket(duration_secs, peak_count));
    let mut args: Vec<std::ffi::OsString> = ["-hide_banner", "-nostdin", "-v", "error"]
        .map(Into::into)
        .to_vec();
    args.extend(input.input_args(path));
    args.extend(input.map_args());
    args.extend(
        [
            "-ac".to_owned(),
            "1".to_owned(),
            "-ar".to_owned(),
            PEAK_SAMPLE_RATE.to_string(),
            "-c:a".to_owned(),
            "pcm_s16le".to_owned(),
            "-f".to_owned(),
            "s16le".to_owned(),
            "pipe:1".to_owned(),
        ]
        .map(Into::into),
    );
    let out = run_bytes(ff, &args, cancel, |chunk| reducer.feed(chunk)).await?;
    if !out.status.success() {
        return Err(out.failure());
    }
    Ok(reducer.finish(start_secs))
}

fn samples_per_bucket(duration_secs: f64, peak_count: usize) -> usize {
    let total = (duration_secs * f64::from(PEAK_SAMPLE_RATE))
        .ceil()
        .max(1.0);
    ((total / peak_count as f64).ceil() as usize).max(1)
}

/// Turns a stream of little-endian 16-bit samples into peaks, in constant memory per bucket.
#[derive(Debug)]
struct PeakReducer {
    samples_per_bucket: usize,
    in_bucket: usize,
    bucket_max: u16,
    carry: Option<u8>,
    peaks: Vec<f32>,
}

impl PeakReducer {
    fn new(samples_per_bucket: usize) -> Self {
        Self {
            samples_per_bucket,
            in_bucket: 0,
            bucket_max: 0,
            carry: None,
            peaks: Vec::new(),
        }
    }

    fn feed(&mut self, mut bytes: &[u8]) {
        if let (Some(low), Some((&high, rest))) = (self.carry.take(), bytes.split_first()) {
            self.sample(i16::from_le_bytes([low, high]));
            bytes = rest;
        }
        let (pairs, rest) = bytes.as_chunks::<2>();
        for &pair in pairs {
            self.sample(i16::from_le_bytes(pair));
        }
        self.carry = rest.first().copied();
    }

    fn sample(&mut self, value: i16) {
        self.bucket_max = self.bucket_max.max(value.unsigned_abs());
        self.in_bucket += 1;
        if self.in_bucket == self.samples_per_bucket {
            self.push_bucket();
        }
    }

    fn push_bucket(&mut self) {
        self.peaks
            .push((f32::from(self.bucket_max) / 32_768.0).min(1.0));
        self.in_bucket = 0;
        self.bucket_max = 0;
    }

    fn finish(mut self, start_secs: f64) -> Peaks {
        if self.in_bucket > 0 {
            self.push_bucket();
        }
        Peaks {
            peaks: self.peaks,
            seconds_per_peak: self.samples_per_bucket as f64 / f64::from(PEAK_SAMPLE_RATE),
            start_secs,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn le(samples: &[i16]) -> Vec<u8> {
        samples.iter().flat_map(|s| s.to_le_bytes()).collect()
    }

    #[test]
    fn keeps_the_largest_magnitude_per_bucket() {
        let mut r = PeakReducer::new(2);
        r.feed(&le(&[100, -16_384, 0, 8_192, i16::MIN]));
        let p = r.finish(0.0);
        assert_eq!(p.peaks, vec![0.5, 0.25, 1.0]);
        assert_eq!(p.seconds_per_peak, 2.0 / 8_000.0);
    }

    #[test]
    fn joins_samples_split_across_chunks() {
        let bytes = le(&[1_000, -2_000, 3_000]);
        let mut whole = PeakReducer::new(3);
        whole.feed(&bytes);
        let mut split = PeakReducer::new(3);
        split.feed(&bytes[..1]);
        split.feed(&bytes[1..3]);
        split.feed(&bytes[3..]);
        assert_eq!(whole.finish(0.0), split.finish(0.0));
    }

    #[test]
    fn sizes_buckets_from_duration() {
        assert_eq!(samples_per_bucket(10.0, 1_000), 80);
        assert_eq!(samples_per_bucket(0.0001, 1_000), 1);
        assert_eq!(samples_per_bucket(7_200.0, 4_000), 14_400);
    }
}
