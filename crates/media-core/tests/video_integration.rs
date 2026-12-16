//! Video probing and frame tables against the real video sidecar (`MEDIA_CORE_FFMPEG_VIDEO`).
//! Test files are generated with the sidecar's own LGPL encoders.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::path::Path;
use std::time::{Duration, Instant};

use media_core::{
    AudioInput, Availability, CancellationToken, Container, Ffmpeg, MediaError, SilenceOptions,
    StillKind, compute_peaks, detect_silence, frame_jpeg, frame_table, probe_encoders, probe_media,
    probe_media_within,
};
use support::{hanging_engine, make_media, video_ffmpeg};

/// Four seconds of 320x240 video at 25 fps with a keyframe every 10 frames, and a tone.
const AV_SOURCE: &str = "testsrc2=s=320x240:r=25:d=4[v];sine=f=440:d=4[a]";

fn vp9_webm(ff: &media_core::Ffmpeg, dir: &Path) -> std::path::PathBuf {
    let path = dir.join("clip.webm");
    make_media(
        ff,
        &[
            "-filter_complex",
            AV_SOURCE,
            "-map",
            "[v]",
            "-map",
            "[a]",
            "-g",
            "10",
            "-c:v",
            "libvpx-vp9",
            "-deadline",
            "realtime",
            "-cpu-used",
            "8",
            "-c:a",
            "libopus",
            "-metadata",
            "title=Test clip",
            path.to_str().unwrap(),
        ],
    );
    path
}

#[tokio::test]
async fn probes_a_webm_file() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let path = vp9_webm(&ff, dir.path());
    let info = probe_media(&ff, &path, &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(info.container, Container::Webm);
    assert_eq!(info.demuxer, "matroska");
    let video = info.video.unwrap();
    assert_eq!(video.codec, "vp9");
    assert_eq!((video.width, video.height), (320, 240));
    assert_eq!(video.bit_depth, 8);
    assert_eq!(video.frame_rate, Some(25.0));
    assert_eq!(info.audio.len(), 1);
    assert_eq!(info.audio[0].codec, "opus");
    assert_eq!(info.tags.title.as_deref(), Some("Test clip"));
    let duration = info.duration_secs.unwrap();
    assert!((duration - 4.0).abs() < 0.1, "{duration}");
}

#[tokio::test]
async fn probes_an_audio_only_file() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tone.flac");
    make_media(
        &ff,
        &[
            "-filter_complex",
            "sine=f=440:d=2",
            "-c:a",
            "flac",
            path.to_str().unwrap(),
        ],
    );
    let info = probe_media(&ff, &path, &CancellationToken::new())
        .await
        .unwrap();
    assert_eq!(info.container, Container::Flac);
    assert!(info.video.is_none());
    assert_eq!(info.audio[0].codec, "flac");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_probe_that_never_answers_stops_at_its_time_limit() {
    // An engine that never answers stands in for a file on a stalled network drive.
    let dir = tempfile::tempdir().unwrap();
    let ff = Ffmpeg::new(hanging_engine(dir.path()));
    let file = dir.path().join("stalled.mkv");
    std::fs::write(&file, b"x").unwrap();

    let limit = Duration::from_millis(300);
    let started = Instant::now();
    let result = tokio::time::timeout(
        Duration::from_secs(30),
        probe_media_within(&ff, &file, &CancellationToken::new(), limit),
    )
    .await
    .expect("the time limit ends the probe");
    assert!(
        matches!(&result, Err(MediaError::TimedOut(path)) if *path == file),
        "{result:?}"
    );
    assert!(started.elapsed() >= limit);

    // A cancel from the caller is still reported as a cancel.
    let cancel = CancellationToken::new();
    cancel.cancel();
    assert!(matches!(
        probe_media_within(&ff, &file, &cancel, Duration::from_secs(60)).await,
        Err(MediaError::Cancelled)
    ));
}

#[tokio::test]
async fn refuses_files_that_are_not_media() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notes.mp4");
    std::fs::write(&path, b"these are plain words, not a video").unwrap();
    assert!(matches!(
        probe_media(&ff, &path, &CancellationToken::new()).await,
        Err(MediaError::NotMedia(_))
    ));
    assert!(matches!(
        probe_media(
            &ff,
            &dir.path().join("missing.mp4"),
            &CancellationToken::new()
        )
        .await,
        Err(MediaError::FileNotFound(_))
    ));
}

#[tokio::test]
async fn lists_every_frame_and_the_keyframes() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let path = vp9_webm(&ff, dir.path());
    let table = frame_table(
        &ff,
        &path,
        Some("matroska"),
        0,
        &CancellationToken::new(),
        |_| {},
    )
    .await
    .unwrap();
    assert_eq!(table.len(), 100);
    assert_eq!(table.keyframes()[0], 0);
    assert!(table.keyframes().len() >= 10, "{:?}", table.keyframes());
    assert!(table.keyframes().windows(2).all(|w| w[1] - w[0] <= 10));
    assert!((table.time_secs(25) - 1.0).abs() < 1e-6);
    assert!((table.end_secs() - 4.0).abs() < 0.05);
}

#[tokio::test]
async fn keeps_the_start_of_a_video_that_follows_its_audio() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let video = vp9_webm(&ff, dir.path());
    let late = dir.path().join("late.mkv");
    // The same video shifted half a second later than its audio.
    make_media(
        &ff,
        &[
            "-itsoffset",
            "0.5",
            "-i",
            video.to_str().unwrap(),
            "-i",
            video.to_str().unwrap(),
            "-map",
            "0:v",
            "-map",
            "1:a",
            "-c",
            "copy",
            late.to_str().unwrap(),
        ],
    );
    let table = frame_table(
        &ff,
        &late,
        Some("matroska"),
        0,
        &CancellationToken::new(),
        |_| {},
    )
    .await
    .unwrap();
    assert!(
        (table.video_start_secs() - 0.5).abs() < 0.01,
        "{}",
        table.video_start_secs()
    );
}

#[tokio::test]
async fn makes_still_frames_at_keyframes_and_exact_frames() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let path = vp9_webm(&ff, dir.path());
    let cancel = CancellationToken::new();
    let table = frame_table(&ff, &path, Some("matroska"), 0, &cancel, |_| {})
        .await
        .unwrap();
    for kind in [StillKind::Keyframe, StillKind::Exact] {
        // Inside the video, and in the last group of pictures, where a seek past the last
        // keyframe must still return a picture.
        for time in [1.3, table.time_secs(table.len() - 1)] {
            let jpeg = frame_jpeg(&ff, &path, "matroska", 0, &table, time, 160, kind, &cancel)
                .await
                .unwrap();
            assert!(jpeg.starts_with(&[0xFF, 0xD8]), "{kind:?} at {time}");
        }
    }
}

#[tokio::test]
async fn refuses_still_frames_out_of_range() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let path = vp9_webm(&ff, dir.path());
    let cancel = CancellationToken::new();
    let table = frame_table(&ff, &path, Some("matroska"), 0, &cancel, |_| {})
        .await
        .unwrap();
    for (time, width) in [
        (1.0, 8),
        (1.0, 4000),
        (f64::NAN, 160),
        (-1.0, 160),
        (60.0, 160),
    ] {
        assert!(
            matches!(
                frame_jpeg(
                    &ff,
                    &path,
                    "matroska",
                    0,
                    &table,
                    time,
                    width,
                    StillKind::Exact,
                    &cancel
                )
                .await,
                Err(MediaError::InvalidSettings(_))
            ),
            "{time} {width}"
        );
    }
}

#[tokio::test]
async fn finds_which_operating_system_encoders_work() {
    let Some(ff) = video_ffmpeg() else { return };
    let support = probe_encoders(&ff, &CancellationToken::new())
        .await
        .unwrap();
    for availability in [&support.h264, &support.hevc] {
        match availability {
            Availability::Available { encoder } => {
                assert!(encoder.ffmpeg_name.ends_with(if cfg!(windows) {
                    "_mf"
                } else if cfg!(target_os = "macos") {
                    "_videotoolbox"
                } else {
                    "_vaapi"
                }));
            }
            Availability::Unavailable { reason } | Availability::Unknown { reason } => {
                eprintln!("{reason}");
                assert!(!reason.is_empty());
            }
        }
    }
    eprintln!("{support:?}");
}

/// A 6-second video whose tone stops between 2 and 4 seconds. The audio is written here as a WAV
/// file, because the video sidecar has no filter that silences part of a tone.
fn video_with_a_gap(ff: &media_core::Ffmpeg, dir: &Path) -> std::path::PathBuf {
    let rate = 48_000u32;
    let samples: Vec<i16> = (0..6 * rate)
        .map(|i| {
            let t = f64::from(i) / f64::from(rate);
            if (2.0..4.0).contains(&t) {
                0
            } else {
                ((t * 440.0 * std::f64::consts::TAU).sin() * 4_000.0) as i16
            }
        })
        .collect();
    let wav = dir.join("gap.wav");
    let data_len = (samples.len() * 2) as u32;
    let mut bytes = Vec::with_capacity(44 + data_len as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes()); // PCM
    bytes.extend_from_slice(&1u16.to_le_bytes()); // mono
    bytes.extend_from_slice(&rate.to_le_bytes());
    bytes.extend_from_slice(&(rate * 2).to_le_bytes());
    bytes.extend_from_slice(&2u16.to_le_bytes());
    bytes.extend_from_slice(&16u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_len.to_le_bytes());
    for sample in samples {
        bytes.extend_from_slice(&sample.to_le_bytes());
    }
    std::fs::write(&wav, bytes).unwrap();
    let path = dir.join("gap.mkv");
    make_media(
        ff,
        &[
            "-filter_complex",
            "testsrc2=s=160x120:r=25:d=6[v]",
            "-i",
            wav.to_str().unwrap(),
            "-map",
            "[v]",
            "-map",
            "0:a",
            "-g",
            "25",
            "-c:v",
            "libvpx-vp9",
            "-deadline",
            "realtime",
            "-cpu-used",
            "8",
            "-c:a",
            "libopus",
            path.to_str().unwrap(),
        ],
    );
    path
}

#[tokio::test]
async fn finds_silence_in_a_videos_audio() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let path = video_with_a_gap(&ff, dir.path());
    let info = probe_media(&ff, &path, &CancellationToken::new())
        .await
        .unwrap();
    let audio = AudioInput::from_media(&info, 0).unwrap();
    let spans = detect_silence(
        &ff,
        &path,
        &audio,
        SilenceOptions::default(),
        6.0,
        &CancellationToken::new(),
    )
    .await
    .unwrap();
    assert_eq!(spans.len(), 1, "{spans:?}");
    assert!((spans[0].start_secs - 2.0).abs() < 0.1, "{spans:?}");
    assert!((spans[0].end_secs - 4.0).abs() < 0.1, "{spans:?}");
}

#[tokio::test]
async fn peaks_of_a_videos_audio_know_where_the_audio_starts() {
    let Some(ff) = video_ffmpeg() else { return };
    let dir = tempfile::tempdir().unwrap();
    let cancel = CancellationToken::new();
    let on_time = video_with_a_gap(&ff, dir.path());
    let info = probe_media(&ff, &on_time, &cancel).await.unwrap();
    let audio = AudioInput::from_media(&info, 0).unwrap();
    let peaks = compute_peaks(&ff, &on_time, &audio, 6.0, 60, &cancel)
        .await
        .unwrap();
    assert!(peaks.start_secs.abs() < 0.05, "{}", peaks.start_secs);
    // The tone (written at about 1/8 of full scale), silence from 2 to 4 seconds, then the tone.
    let at = |secs: f64| peaks.peaks[((secs - peaks.start_secs) / peaks.seconds_per_peak) as usize];
    assert!(
        at(1.0) > 0.1 && at(3.0) < 0.01 && at(5.0) > 0.1,
        "{:?}",
        peaks.peaks
    );
}
