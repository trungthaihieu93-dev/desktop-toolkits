//! Conversions against the real video sidecar (`MEDIA_CORE_FFMPEG_VIDEO`). Every output is checked
//! by probing its container, codecs and duration.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::path::{Path, PathBuf};
use std::time::Instant;

use media_core::ffmpeg::GRACEFUL_STOP;
use media_core::{
    AudioFormat, Availability, CancellationToken, Container, ConversionRequest, Ffmpeg, MediaError,
    MediaInfo, Quality, Resolution, Target, VideoCodec, VideoFormat, create_preview_copy,
    execute_conversion, plan_conversion, probe_encoders, probe_media,
};
use support::{fixture, make_media, temp_files, video_ffmpeg};

/// A 2-second 1280x720 VP9 and Opus WebM with a title tag.
fn source(ff: &Ffmpeg, dir: &Path) -> PathBuf {
    let path = dir.join("source.webm");
    make_media(
        ff,
        &[
            "-filter_complex",
            "testsrc2=s=1280x720:r=25:d=2[v];sine=f=440:d=2[a]",
            "-map",
            "[v]",
            "-map",
            "[a]",
            "-c:v",
            "libvpx-vp9",
            "-deadline",
            "realtime",
            "-cpu-used",
            "8",
            "-c:a",
            "libopus",
            "-metadata",
            "title=Source title",
            path.to_str().unwrap(),
        ],
    );
    path
}

async fn probe(ff: &Ffmpeg, path: &Path) -> MediaInfo {
    probe_media(ff, path, &CancellationToken::new())
        .await
        .unwrap()
}

/// Converts `input` as `target` into `out` and returns the probed result.
async fn convert(ff: &Ffmpeg, input: &Path, out: &Path, target: Target) -> MediaInfo {
    let info = probe(ff, input).await;
    let encoders = probe_encoders(ff, &CancellationToken::new()).await.unwrap();
    let plan = plan_conversion(
        &info,
        Some(&encoders),
        &ConversionRequest {
            target,
            output_dir: out.to_path_buf(),
            file_stem: String::new(),
        },
    )
    .unwrap();
    let mut last = 0.0;
    let written = execute_conversion(ff, &plan, false, &CancellationToken::new(), |f| last = f)
        .await
        .unwrap();
    assert_eq!(last, 1.0);
    assert!(temp_files(out).is_empty());
    let result = probe(ff, &written).await;
    let (a, b) = (info.duration_secs.unwrap(), result.duration_secs.unwrap());
    assert!(
        (a - b).abs() < 0.15,
        "duration {b} against the source's {a}"
    );
    result
}

#[tokio::test]
async fn converts_video_to_av1_webm_at_a_lower_resolution() {
    let Some(ff) = video_ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let result = convert(
        &ff,
        &source(&ff, work.path()),
        out.path(),
        Target::Video {
            format: VideoFormat::Webm,
            codec: VideoCodec::Av1,
            resolution: Resolution::P480,
            quality: Quality::Small,
            audio: None,
        },
    )
    .await;
    assert_eq!(result.container, Container::Webm);
    let video = result.video.unwrap();
    assert_eq!((video.codec.as_str(), video.height), ("av1", 480));
    assert_eq!(result.audio[0].codec, "opus");
    assert_eq!(result.tags.title.as_deref(), Some("Source title"));
}

#[tokio::test]
async fn remuxes_h264_from_mkv_to_mp4_unchanged() {
    let Some(ff) = video_ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let result = convert(
        &ff,
        &fixture("video/h264-bframes.mkv"),
        out.path(),
        Target::Remux {
            container: Container::Mp4,
        },
    )
    .await;
    assert_eq!(result.container, Container::Mp4);
    assert_eq!(result.video.unwrap().codec, "h264");
    assert_eq!(result.audio[0].codec, "aac");
}

#[tokio::test]
async fn extracts_the_soundtrack_in_every_audio_format() {
    let Some(ff) = video_ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let video = source(&ff, work.path());
    for (format, container, codec) in [
        (AudioFormat::Mp3, Container::Mp3, "mp3"),
        (AudioFormat::M4a, Container::M4a, "aac"),
        (AudioFormat::Wav, Container::Wav, "pcm_s16le"),
        (AudioFormat::Flac, Container::Flac, "flac"),
        (AudioFormat::Opus, Container::Opus, "opus"),
    ] {
        let out = tempfile::tempdir().unwrap();
        let result = convert(
            &ff,
            &video,
            out.path(),
            Target::Audio {
                format,
                quality: Quality::Balanced,
            },
        )
        .await;
        assert_eq!(result.container, container, "{format:?}");
        assert!(result.video.is_none(), "{format:?}");
        assert_eq!(result.audio[0].codec, codec, "{format:?}");
    }
}

#[tokio::test]
async fn converts_audio_both_ways_keeping_tags() {
    let Some(ff) = video_ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let flac = work.path().join("tone.flac");
    make_media(
        &ff,
        &[
            "-filter_complex",
            "sine=f=440:d=2",
            "-metadata",
            "artist=Night Owls",
            "-c:a",
            "flac",
            flac.to_str().unwrap(),
        ],
    );
    let out = tempfile::tempdir().unwrap();
    let mp3 = convert(
        &ff,
        &flac,
        out.path(),
        Target::Audio {
            format: AudioFormat::Mp3,
            quality: Quality::High,
        },
    )
    .await;
    assert_eq!(mp3.audio[0].codec, "mp3");
    assert_eq!(mp3.tags.artist.as_deref(), Some("Night Owls"));
    let back = tempfile::tempdir().unwrap();
    let flac_again = convert(
        &ff,
        &mp3.path,
        back.path(),
        Target::Audio {
            format: AudioFormat::Flac,
            quality: Quality::Balanced,
        },
    )
    .await;
    assert_eq!(flac_again.audio[0].codec, "flac");
}

#[tokio::test]
async fn encodes_mp4_with_the_operating_systems_h264_encoder() {
    let Some(ff) = video_ffmpeg() else { return };
    let encoders = probe_encoders(&ff, &CancellationToken::new())
        .await
        .unwrap();
    if let Availability::Unavailable { reason } | Availability::Unknown { reason } = &encoders.h264
    {
        // macOS always has VideoToolbox, so its blocking CI job must run this test.
        assert!(
            !(cfg!(target_os = "macos") && std::env::var_os("CI").is_some()),
            "VideoToolbox did not encode on the macOS runner: {reason}"
        );
        eprintln!("skipping: {reason}");
        return;
    }
    let work = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let result = convert(
        &ff,
        &source(&ff, work.path()),
        out.path(),
        Target::Video {
            format: VideoFormat::Mp4,
            codec: VideoCodec::H264,
            resolution: Resolution::Source,
            quality: Quality::Balanced,
            audio: None,
        },
    )
    .await;
    assert_eq!(result.container, Container::Mp4);
    assert_eq!(result.video.unwrap().codec, "h264");
    assert_eq!(result.audio[0].codec, "aac");
}

#[tokio::test]
async fn never_touches_the_source_and_respects_existing_files() {
    let Some(ff) = video_ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let input = source(&ff, work.path());
    let original = std::fs::read(&input).unwrap();
    let info = probe(&ff, &input).await;
    let target = Target::Video {
        format: VideoFormat::Webm,
        codec: VideoCodec::Vp9,
        resolution: Resolution::Source,
        quality: Quality::Small,
        audio: None,
    };
    // Same format, same folder: the default name is not the source's.
    let plan = plan_conversion(
        &info,
        None,
        &ConversionRequest {
            target: target.clone(),
            output_dir: work.path().to_path_buf(),
            file_stem: String::new(),
        },
    )
    .unwrap();
    assert_eq!(plan.file_name, "source (converted).webm");
    // An existing output is not replaced without permission, and the source is never changed.
    std::fs::write(&plan.output, b"keep me").unwrap();
    let plan = plan_conversion(
        &info,
        None,
        &ConversionRequest {
            target,
            output_dir: work.path().to_path_buf(),
            file_stem: String::new(),
        },
    )
    .unwrap();
    assert!(plan.conflict);
    let result = execute_conversion(&ff, &plan, false, &CancellationToken::new(), |_| {}).await;
    assert!(matches!(result, Err(MediaError::NameConflict(_))));
    assert_eq!(std::fs::read(&plan.output).unwrap(), b"keep me");
    assert_eq!(std::fs::read(&input).unwrap(), original);
    assert!(temp_files(work.path()).is_empty());
}

#[tokio::test]
async fn cancelling_leaves_nothing_behind() {
    let Some(ff) = video_ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let info = probe(&ff, &source(&ff, work.path())).await;
    let plan = plan_conversion(
        &info,
        None,
        &ConversionRequest {
            target: Target::Audio {
                format: AudioFormat::Flac,
                quality: Quality::Balanced,
            },
            output_dir: out.path().to_path_buf(),
            file_stem: String::new(),
        },
    )
    .unwrap();
    let cancel = CancellationToken::new();
    cancel.cancel();
    let result = execute_conversion(&ff, &plan, false, &cancel, |_| {}).await;
    assert!(matches!(result, Err(MediaError::Cancelled)));
    assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cancelled_conversion_finishes_without_waiting_to_be_killed() {
    let Some(ff) = video_ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    // Quick to make, and slow enough to encode as VP9 that the cancel lands mid-run.
    let input = work.path().join("long.mkv");
    make_media(
        &ff,
        &[
            "-filter_complex",
            "testsrc2=s=1280x720:r=25:d=20[v]",
            "-map",
            "[v]",
            "-c:v",
            "mjpeg",
            input.to_str().unwrap(),
        ],
    );
    let info = probe(&ff, &input).await;
    let plan = plan_conversion(
        &info,
        None,
        &ConversionRequest {
            target: Target::Video {
                format: VideoFormat::Webm,
                codec: VideoCodec::Vp9,
                resolution: Resolution::Source,
                quality: Quality::High,
                audio: None,
            },
            output_dir: out.path().to_path_buf(),
            file_stem: String::new(),
        },
    )
    .unwrap();
    let cancel = CancellationToken::new();
    let mut cancelled_at = None;
    let result = execute_conversion(&ff, &plan, false, &cancel, |fraction| {
        if fraction > 0.0 && cancelled_at.is_none() {
            cancel.cancel();
            cancelled_at = Some(Instant::now());
        }
    })
    .await;
    assert!(matches!(result, Err(MediaError::Cancelled)), "{result:?}");
    // FFmpeg read `q` and stopped; it was not left to be killed after the graceful wait.
    let waited = cancelled_at
        .expect("the conversion reported progress")
        .elapsed();
    assert!(waited < GRACEFUL_STOP, "the cancel took {waited:?}");
    assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0);
}

#[tokio::test]
async fn makes_a_small_webm_preview_copy() {
    let Some(ff) = video_ffmpeg() else { return };
    let previews = tempfile::tempdir().unwrap();
    let info = probe(&ff, &fixture("video/mpeg4-mp3.avi")).await;
    let copy = create_preview_copy(
        &ff,
        &info,
        previews.path(),
        &CancellationToken::new(),
        |_| {},
    )
    .await
    .unwrap();
    let preview = probe(&ff, &copy).await;
    assert_eq!(preview.container, Container::Webm);
    let video = preview.video.unwrap();
    assert_eq!((video.codec.as_str(), video.height), ("vp9", 240));
    assert_eq!(preview.audio[0].codec, "opus");
    assert!(temp_files(previews.path()).is_empty());
}
