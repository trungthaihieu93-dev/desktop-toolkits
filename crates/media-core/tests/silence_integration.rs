//! Silence detection against the real FFmpeg.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use media_core::{
    AudioInput, CancellationToken, MediaError, SilenceOptions, detect_silence,
    markers_from_silence, probe,
};
use support::{ffmpeg, fixture};

#[tokio::test]
async fn suggests_one_marker_inside_each_gap_between_tracks() {
    let Some(ff) = ffmpeg() else { return };
    let path = fixture("three-tones.mp3");
    let cancel = CancellationToken::new();
    let info = probe(&ff, &path, &cancel).await.unwrap();
    let spans = detect_silence(
        &ff,
        &path,
        &AudioInput::mp3(),
        SilenceOptions::default(),
        info.duration_secs,
        &cancel,
    )
    .await
    .unwrap();
    let markers = markers_from_silence(&spans, info.duration_secs, info.frame_duration_secs());
    assert_eq!(markers.len(), 2, "{spans:?}");
    assert!((3.0..5.0).contains(&markers[0]), "{markers:?}");
    assert!((8.0..10.0).contains(&markers[1]), "{markers:?}");
}

#[tokio::test]
async fn silence_at_the_start_and_end_gives_no_marker() {
    let Some(ff) = ffmpeg() else { return };
    let path = fixture("edge-silence.mp3");
    let cancel = CancellationToken::new();
    let info = probe(&ff, &path, &cancel).await.unwrap();
    let spans = detect_silence(
        &ff,
        &path,
        &AudioInput::mp3(),
        SilenceOptions::default(),
        info.duration_secs,
        &cancel,
    )
    .await
    .unwrap();
    assert_eq!(spans.len(), 3, "{spans:?}");
    let markers = markers_from_silence(&spans, info.duration_secs, info.frame_duration_secs());
    assert_eq!(markers.len(), 1, "{markers:?}");
    assert!((5.0..7.0).contains(&markers[0]));
}

#[tokio::test]
async fn a_stricter_threshold_finds_no_silence_in_noisy_audio() {
    let Some(ff) = ffmpeg() else { return };
    let path = fixture("long-30s-mono.mp3");
    let cancel = CancellationToken::new();
    let options = SilenceOptions {
        threshold_db: -90.0,
        min_duration_secs: 1.5,
    };
    let spans = detect_silence(&ff, &path, &AudioInput::mp3(), options, 30.0, &cancel)
        .await
        .unwrap();
    assert!(spans.is_empty(), "{spans:?}");
}

#[tokio::test]
async fn detection_can_be_cancelled() {
    let Some(ff) = ffmpeg() else { return };
    let cancel = CancellationToken::new();
    cancel.cancel();
    let result = detect_silence(
        &ff,
        &fixture("long-30s-mono.mp3"),
        &AudioInput::mp3(),
        SilenceOptions::default(),
        30.0,
        &cancel,
    )
    .await;
    assert!(matches!(result, Err(MediaError::Cancelled)));
}
