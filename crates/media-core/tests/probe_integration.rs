//! Probing and waveform peaks against the real FFmpeg.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use media_core::{
    AudioInput, CancellationToken, Ffmpeg, MediaError, MpegVersion, compute_peaks, probe,
    probe_within,
};
use support::{ffmpeg, fixture, mp3_frames::Mp3File};

#[tokio::test]
async fn reports_version_of_the_engine() {
    let Some(ff) = ffmpeg() else { return };
    let version = ff.version().await.unwrap();
    assert!(version.starts_with("ffmpeg version"), "{version}");
}

#[tokio::test]
async fn a_missing_engine_is_reported() {
    let ff = Ffmpeg::new("this-ffmpeg-does-not-exist");
    assert!(matches!(
        ff.version().await,
        Err(MediaError::FfmpegMissing { .. })
    ));
}

#[tokio::test]
async fn probes_a_tagged_cbr_file_with_cover_art() {
    let Some(ff) = ffmpeg() else { return };
    let path = fixture("cbr-44k-stereo-tagged.mp3");
    let info = probe(&ff, &path, &CancellationToken::new()).await.unwrap();
    let truth = Mp3File::read(&path);
    assert_eq!(info.frame_count, truth.frames.len() as u64);
    assert_eq!(info.duration_secs, truth.duration_secs());
    assert_eq!((info.sample_rate, info.samples_per_frame), (44_100, 1152));
    assert_eq!(info.mpeg_version, MpegVersion::Mpeg1);
    assert_eq!(info.channel_layout, "stereo");
    assert_eq!(info.bitrate_kbps, Some(128));
    assert_eq!(info.tags.title.as_deref(), Some("Harbour Session"));
    assert_eq!(info.tags.artist.as_deref(), Some("Night Owls"));
    assert_eq!(info.tags.album.as_deref(), Some("Live at the Harbour"));
    assert!(info.has_cover_art);
}

#[tokio::test]
async fn probes_mpeg2_files_with_576_samples_per_frame() {
    let Some(ff) = ffmpeg() else { return };
    let path = fixture("mpeg2-22k-mono.mp3");
    let info = probe(&ff, &path, &CancellationToken::new()).await.unwrap();
    assert_eq!((info.sample_rate, info.samples_per_frame), (22_050, 576));
    assert_eq!(info.mpeg_version, MpegVersion::Mpeg2);
    assert_eq!(info.channel_layout, "mono");
    assert_eq!(info.frame_count, Mp3File::read(&path).frames.len() as u64);
    assert!(!info.has_cover_art);
}

#[tokio::test]
async fn measures_the_true_duration_of_vbr_without_a_header() {
    let Some(ff) = ffmpeg() else { return };
    let path = fixture("vbr-44k-no-xing.mp3");
    let truth = Mp3File::read(&path);
    assert_eq!(
        truth.header_frame_count, None,
        "fixture must have no duration header"
    );
    let info = probe(&ff, &path, &CancellationToken::new()).await.unwrap();
    assert_eq!(info.frame_count, truth.frames.len() as u64);
    assert_eq!(info.duration_secs, truth.duration_secs());
}

#[tokio::test]
async fn rejects_a_file_that_is_not_mp3() {
    let Some(ff) = ffmpeg() else { return };
    let result = probe(&ff, &fixture("not-an-mp3.mp3"), &CancellationToken::new()).await;
    assert!(matches!(result, Err(MediaError::NotMp3(_))), "{result:?}");
}

#[tokio::test]
async fn reports_a_missing_file() {
    let Some(ff) = ffmpeg() else { return };
    let result = probe(&ff, &fixture("no-such-file.mp3"), &CancellationToken::new()).await;
    assert!(matches!(result, Err(MediaError::FileNotFound(_))));
}

#[tokio::test]
async fn peaks_follow_the_loudness_of_the_audio() {
    let Some(ff) = ffmpeg() else { return };
    let path = fixture("three-tones.mp3");
    let info = probe(&ff, &path, &CancellationToken::new()).await.unwrap();
    let peaks = compute_peaks(
        &ff,
        &path,
        &AudioInput::mp3(),
        info.duration_secs,
        130,
        &CancellationToken::new(),
    )
    .await
    .unwrap();
    assert!(
        (129..=132).contains(&peaks.peaks.len()),
        "{} peaks",
        peaks.peaks.len()
    );
    assert!(peaks.peaks.iter().all(|p| (0.0..=1.0).contains(p)));
    // Tones fill 0-3 s, 5-8 s and 10-13 s; silence fills 3-5 s and 8-10 s. The fixture's tones
    // peak near 0.08 of full scale (FFmpeg's sine source is generated at 1/8 amplitude).
    let at = |secs: f64| peaks.peaks[(secs / peaks.seconds_per_peak) as usize];
    for silent in [3.5, 4.0, 4.5, 8.5, 9.5] {
        assert!(at(silent) < 0.002, "peak at {silent}s is {}", at(silent));
    }
    for loud in [1.0, 6.5, 11.5] {
        assert!(at(loud) > 0.04, "peak at {loud}s is {}", at(loud));
    }
}

#[tokio::test]
async fn a_cancelled_probe_stops() {
    let Some(ff) = ffmpeg() else { return };
    let cancel = CancellationToken::new();
    cancel.cancel();
    let result = probe(&ff, &fixture("long-30s-mono.mp3"), &cancel).await;
    assert!(matches!(result, Err(MediaError::Cancelled)));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_mp3_probe_that_never_answers_stops_at_its_time_limit() {
    // An engine that never answers stands in for a file on a stalled network drive.
    let dir = tempfile::tempdir().unwrap();
    let ff = Ffmpeg::new(support::hanging_engine(dir.path()));
    let file = dir.path().join("stalled.mp3");
    std::fs::write(&file, b"x").unwrap();
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(30),
        probe_within(
            &ff,
            &file,
            &CancellationToken::new(),
            std::time::Duration::from_millis(300),
        ),
    )
    .await
    .expect("the time limit ends the probe");
    assert!(
        matches!(&result, Err(MediaError::TimedOut(path)) if *path == file),
        "{result:?}"
    );
}
