//! Video probing and frame tables against the real video sidecar (`MEDIA_CORE_FFMPEG_VIDEO`).
//! Test files are generated with the sidecar's own LGPL encoders.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::path::Path;

use media_core::{CancellationToken, Container, MediaError, frame_table, probe_media};
use support::{make_media, video_ffmpeg};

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
