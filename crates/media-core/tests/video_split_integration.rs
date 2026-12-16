//! Video splits against the real video sidecar (`MEDIA_CORE_FFMPEG_VIDEO`), on the committed
//! fixtures in `tests/fixtures/video/` (made by `scripts/fixtures/generate-video-fixtures.sh`) and on
//! files generated with the sidecar's own encoders.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::path::{Path, PathBuf};

use media_core::{
    CancellationToken, CutMode, Ffmpeg, FrameTable, MediaError, MediaInfo, PreciseFallback,
    SplitStatus, VideoSplitRequest, build_video_plan, execute_video_split, frame_table,
    probe_media,
};
use support::{fixture, make_media, temp_files, video_ffmpeg};

async fn open(ff: &Ffmpeg, path: &Path) -> (MediaInfo, FrameTable) {
    let cancel = CancellationToken::new();
    let info = probe_media(ff, path, &cancel).await.unwrap();
    let video = info.video.as_ref().unwrap().index;
    let table = frame_table(ff, path, Some(&info.demuxer), video, &cancel, |_| {})
        .await
        .unwrap();
    (info, table)
}

/// `(pts in seconds, crc)` of every video packet of `path` in file (decoding) order, read without
/// decoding, with the audio mapped too, as the app maps it, so times share the cut's zero point.
fn packets(ff: &Ffmpeg, path: &Path) -> Vec<(f64, String)> {
    let out = std::process::Command::new(ff.path())
        .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
        .arg(path)
        .args([
            "-map", "0:v:0", "-map", "0:a?", "-c", "copy", "-f", "framecrc", "-",
        ])
        .output()
        .expect("ffmpeg runs");
    let text = String::from_utf8_lossy(&out.stdout);
    let mut timebase = (1.0, 1.0);
    let mut list = Vec::new();
    for line in text.lines() {
        if let Some(tb) = line.strip_prefix("#tb 0: ") {
            let (n, d) = tb.split_once('/').unwrap();
            timebase = (n.trim().parse().unwrap(), d.trim().parse().unwrap());
            continue;
        }
        let fields: Vec<&str> = line.split(',').map(str::trim).collect();
        if fields.len() >= 6 && fields[0] == "0" {
            let pts: f64 = fields[2].parse().unwrap();
            list.push((pts * timebase.0 / timebase.1, fields[5].to_owned()));
        }
    }
    list
}

fn request(dir: &Path, markers: &[usize], mode: CutMode) -> VideoSplitRequest {
    VideoSplitRequest {
        markers: markers.to_vec(),
        mode,
        fallback: PreciseFallback::Ask,
        template: "{name} part {index}".into(),
        output_dir: dir.to_path_buf(),
    }
}

/// Splits `name` losslessly at frames 30 and 70 (keyframes are 25 frames apart, so the parts start
/// at frames 25 and 50) and checks each part's first packet in decoding order is the planned source
/// keyframe, byte for byte. (Sources with open groups of pictures, such as broadcast MPEG-2, also
/// carry B-frames shown before that keyframe; they come after it in the file.)
async fn lossless_parts_start_on_their_keyframes(name: &str) {
    let Some(ff) = video_ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let source = fixture(&format!("video/{name}"));
    let (info, table) = open(&ff, &source).await;
    let plan = build_video_plan(
        &info,
        &table,
        None,
        &request(out.path(), &[30, 70], CutMode::Lossless),
    )
    .unwrap();
    assert!(
        plan.segments[1].shift_secs > 0.0,
        "{name}: marker 30 is not a keyframe"
    );
    let outcome = execute_video_split(&ff, &plan, &[], &CancellationToken::new(), |_| {}).await;
    assert!(
        matches!(outcome.status, SplitStatus::Completed),
        "{name}: {:?}",
        outcome.status
    );
    assert_eq!(outcome.written.len(), 3);

    let source_packets = packets(&ff, &source);
    for segment in &plan.segments {
        let expected = source_packets
            .iter()
            .find(|(t, _)| (t - segment.start_secs).abs() < 1e-3)
            .unwrap_or_else(|| panic!("{name}: no source packet at {}", segment.start_secs));
        let part = packets(&ff, &segment.path);
        assert!(!part.is_empty(), "{name}: part {} is empty", segment.index);
        assert_eq!(
            part[0].1, expected.1,
            "{name}: part {} does not start on the keyframe at {}",
            segment.index, segment.start_secs
        );
        let frames = segment.end_frame - segment.start_frame;
        assert!(
            part.len().abs_diff(frames) <= 2,
            "{name}: part {} has {} packets, planned {frames}",
            segment.index,
            part.len()
        );
    }
    assert!(temp_files(out.path()).is_empty());
}

#[tokio::test]
async fn lossless_mp4_with_b_frames() {
    lossless_parts_start_on_their_keyframes("h264-bframes.mp4").await;
}

#[tokio::test]
async fn lossless_mkv_with_b_frames() {
    lossless_parts_start_on_their_keyframes("h264-bframes.mkv").await;
}

#[tokio::test]
async fn lossless_transport_stream() {
    lossless_parts_start_on_their_keyframes("h264-bframes.ts").await;
}

#[tokio::test]
async fn lossless_mp4_without_an_edit_list() {
    lossless_parts_start_on_their_keyframes("h264-no-editlist.mp4").await;
}

#[tokio::test]
async fn lossless_with_audio_before_the_video() {
    lossless_parts_start_on_their_keyframes("audio-first.ts").await;
    lossless_parts_start_on_their_keyframes("audio-first.mkv").await;
}

#[tokio::test]
async fn lossless_hevc_avi_mpeg2_and_ac3() {
    for name in ["hevc.mp4", "mpeg4-mp3.avi", "mpeg2-mp2.ts", "h264-ac3.mkv"] {
        lossless_parts_start_on_their_keyframes(name).await;
    }
}

/// A VP9 WebM made with the sidecar: 4 s at 25 fps, keyframes every 25 frames.
fn vp9(ff: &Ffmpeg, dir: &Path) -> PathBuf {
    let path = dir.join("clip.webm");
    make_media(
        ff,
        &[
            "-filter_complex",
            "testsrc2=s=320x240:r=25:d=4[v];sine=f=440:d=4[a]",
            "-map",
            "[v]",
            "-map",
            "[a]",
            "-g",
            "25",
            "-keyint_min",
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
async fn precise_parts_start_on_the_marked_frame() {
    let Some(ff) = video_ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let source = vp9(&ff, work.path());
    let (info, table) = open(&ff, &source).await;
    let plan = build_video_plan(
        &info,
        &table,
        None,
        &request(out.path(), &[30, 60], CutMode::Precise),
    )
    .unwrap();
    assert!(plan.is_ready());
    let outcome = execute_video_split(&ff, &plan, &[], &CancellationToken::new(), |_| {}).await;
    assert!(
        matches!(outcome.status, SplitStatus::Completed),
        "{:?}",
        outcome.status
    );
    // Parts are frames 0-29, 30-59 and 60-99. A part that starts one frame late ends with the next
    // part's first frame, so only the last part's count shows it: exact counts prove every start.
    let mut counts = Vec::new();
    for segment in &plan.segments {
        let (part_info, part_table) = open(&ff, &segment.path).await;
        assert_eq!(part_info.video.unwrap().codec, "vp9");
        assert!(
            part_table.video_start_secs().abs() < 1e-3,
            "{}",
            part_table.video_start_secs()
        );
        counts.push(part_table.len());
    }
    assert_eq!(counts, vec![30, 30, 40]);
}

#[tokio::test]
async fn cancelling_leaves_no_partial_files() {
    let Some(ff) = video_ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let (info, table) = open(&ff, &fixture("video/h264-bframes.mp4")).await;
    let plan = build_video_plan(
        &info,
        &table,
        None,
        &request(out.path(), &[30], CutMode::Lossless),
    )
    .unwrap();
    let cancel = CancellationToken::new();
    cancel.cancel();
    let outcome = execute_video_split(&ff, &plan, &[], &cancel, |_| {}).await;
    assert!(matches!(outcome.status, SplitStatus::Cancelled));
    assert!(outcome.written.is_empty());
    assert_eq!(std::fs::read_dir(out.path()).unwrap().count(), 0);
}

#[tokio::test]
async fn an_unconfirmed_conflict_is_left_unchanged() {
    let Some(ff) = video_ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let (info, table) = open(&ff, &fixture("video/h264-bframes.mp4")).await;
    let existing = out.path().join("h264-bframes part 2.mp4");
    std::fs::write(&existing, b"keep me").unwrap();
    let plan = build_video_plan(
        &info,
        &table,
        None,
        &request(out.path(), &[30], CutMode::Lossless),
    )
    .unwrap();
    assert_eq!(plan.conflicts, vec![existing.clone()]);
    let outcome = execute_video_split(&ff, &plan, &[], &CancellationToken::new(), |_| {}).await;
    assert!(matches!(
        outcome.status,
        SplitStatus::Failed(MediaError::NameConflict(_))
    ));
    assert_eq!(outcome.written.len(), 1);
    assert_eq!(std::fs::read(&existing).unwrap(), b"keep me");
    assert!(temp_files(out.path()).is_empty());
}
