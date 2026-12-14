//! Lossless, frame-exact splitting against the real FFmpeg, checked with an independent frame
//! parser: the segments' audio frames, in order, must be byte-for-byte the source's.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::path::{Path, PathBuf};
use std::time::Instant;

use media_core::{
    AudioInfo, CancellationToken, Ffmpeg, SplitPlan, SplitStatus, build_plan, equal_part_markers,
    execute_split, interval_markers, probe,
};
use support::long_fixture::{repeat_frames, with_header};
use support::mp3_frames::Mp3File;
use support::{ffmpeg, fixture, read_metadata, temp_files};

async fn split(ff: &Ffmpeg, input: &Path, markers: &[f64], out: &Path) -> (AudioInfo, SplitPlan) {
    let cancel = CancellationToken::new();
    let info = probe(ff, input, &cancel).await.unwrap();
    let plan = build_plan(&info, markers, "{name} {index:03}", out).unwrap();
    let outcome = execute_split(ff, &plan, &[], &cancel, |_| {}).await;
    assert!(
        matches!(outcome.status, SplitStatus::Completed),
        "{:?}",
        outcome.status
    );
    let expected: Vec<PathBuf> = plan.segments.iter().map(|s| s.path.clone()).collect();
    assert_eq!(outcome.written, expected);
    assert!(temp_files(out).is_empty(), "temporary files left behind");
    (info, plan)
}

/// Every segment holds exactly its planned frames, byte for byte, with a rewritten frame count.
fn assert_lossless(source: &Path, plan: &SplitPlan) {
    let src = Mp3File::read(source);
    let mut joined: Vec<Vec<u8>> = Vec::with_capacity(src.frames.len());
    for seg in &plan.segments {
        let out = Mp3File::read(&seg.path);
        let (a, b) = (seg.start_frame as usize, seg.end_frame as usize);
        assert_eq!(
            out.frames.len(),
            b - a,
            "segment {} has the wrong number of frames",
            seg.index
        );
        assert!(
            out.frames[..] == src.frames[a..b],
            "segment {} does not start at frame {a} or differs from the source",
            seg.index
        );
        assert_eq!(
            out.header_frame_count,
            Some((b - a) as u32),
            "segment {} header frame count",
            seg.index
        );
        joined.extend(out.frames);
    }
    assert!(
        joined == src.frames,
        "segments do not reproduce the source frames"
    );
}

/// Cuts at 1/5, 1/2, one frame after 1/2 (a one-frame segment) and three frames before the end.
fn awkward_markers(info: &AudioInfo) -> Vec<f64> {
    let f = info.frame_duration_secs();
    let n = info.frame_count as f64;
    vec![
        (n / 5.0).floor() * f,
        (n / 2.0).floor() * f,
        ((n / 2.0).floor() + 1.0) * f,
        (n - 3.0) * f,
    ]
}

#[tokio::test(flavor = "multi_thread")]
async fn manual_markers_split_every_kind_of_file_losslessly() {
    let Some(ff) = ffmpeg() else { return };
    for name in [
        "cbr-44k-stereo-tagged.mp3",
        "vbr-44k-xing.mp3",
        "vbr-44k-no-xing.mp3",
        "mpeg2-22k-mono.mp3",
    ] {
        let out = tempfile::tempdir().unwrap();
        let input = fixture(name);
        let info = probe(&ff, &input, &CancellationToken::new()).await.unwrap();
        let markers = awkward_markers(&info);
        let (_, plan) = split(&ff, &input, &markers, out.path()).await;
        assert_eq!(plan.segments.len(), markers.len() + 1, "{name}");
        assert_lossless(&input, &plan);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn interval_and_equal_part_markers_split_losslessly() {
    let Some(ff) = ffmpeg() else { return };
    let input = fixture("long-30s-mono.mp3");
    let info = probe(&ff, &input, &CancellationToken::new()).await.unwrap();

    let out = tempfile::tempdir().unwrap();
    let markers = interval_markers(info.duration_secs, 4.0).unwrap();
    let (_, plan) = split(&ff, &input, &markers, out.path()).await;
    assert_eq!(plan.segments.len(), markers.len() + 1);
    assert_lossless(&input, &plan);

    let out = tempfile::tempdir().unwrap();
    let markers = equal_part_markers(info.duration_secs, 7).unwrap();
    let (_, plan) = split(&ff, &input, &markers, out.path()).await;
    assert_eq!(plan.segments.len(), 7);
    assert_lossless(&input, &plan);
}

#[tokio::test(flavor = "multi_thread")]
async fn segments_carry_tags_track_numbers_and_cover_art() {
    let Some(ff) = ffmpeg() else { return };
    let input = fixture("cbr-44k-stereo-tagged.mp3");
    let out = tempfile::tempdir().unwrap();
    let (_, plan) = split(&ff, &input, &[2.0, 5.0], out.path()).await;
    let total = plan.segments.len();
    for seg in &plan.segments {
        let info = probe(&ff, &seg.path, &CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(info.tags.artist.as_deref(), Some("Night Owls"));
        assert_eq!(info.tags.album.as_deref(), Some("Live at the Harbour"));
        assert_eq!(info.tags.title.as_deref(), Some(seg.title.as_str()));
        assert_eq!(seg.title, seg.file_name.trim_end_matches(".mp3"));
        assert!(
            info.has_cover_art,
            "segment {} lost the cover art",
            seg.index
        );
        let metadata = read_metadata(&ff, &seg.path);
        assert!(
            metadata.contains(&format!("track={}/{total}", seg.index)),
            "{metadata}"
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn progress_rises_to_completion() {
    let Some(ff) = ffmpeg() else { return };
    let input = fixture("long-30s-mono.mp3");
    let out = tempfile::tempdir().unwrap();
    let cancel = CancellationToken::new();
    let info = probe(&ff, &input, &cancel).await.unwrap();
    let plan = build_plan(&info, &[10.0, 20.0], "{index}", out.path()).unwrap();
    let mut seen = Vec::new();
    let outcome = execute_split(&ff, &plan, &[], &cancel, |p| seen.push(p.clone())).await;
    assert!(matches!(outcome.status, SplitStatus::Completed));
    assert!(
        seen.windows(2)
            .all(|w| w[1].overall_fraction >= w[0].overall_fraction),
        "{seen:?}"
    );
    assert!(
        seen.iter()
            .all(|p| (0.0..=1.0).contains(&p.segment_fraction))
    );
    let last = seen.last().unwrap();
    assert_eq!((last.segment_index, last.segment_count), (3, 3));
    assert_eq!(last.overall_fraction, 1.0);
}

#[tokio::test(flavor = "multi_thread")]
async fn hour_long_files_split_losslessly() {
    let Some(ff) = ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let cbr = repeat_frames(
        &fixture("cbr-44k-stereo-tagged.mp3"),
        3_600.0,
        &work.path().join("hour-cbr.mp3"),
    );
    let vbr_raw = repeat_frames(
        &fixture("vbr-44k-xing.mp3"),
        3_600.0,
        &work.path().join("hour-vbr-raw.mp3"),
    );
    let vbr_header = with_header(&ff, &vbr_raw, &work.path().join("hour-vbr-header.mp3"));
    assert_eq!(Mp3File::read(&vbr_raw).header_frame_count, None);
    assert!(Mp3File::read(&vbr_header).header_frame_count.is_some());

    for input in [cbr, vbr_header, vbr_raw] {
        let out = tempfile::tempdir().unwrap();
        let info = probe(&ff, &input, &CancellationToken::new()).await.unwrap();
        assert!(info.duration_secs >= 3_600.0, "{}", info.duration_secs);
        let markers = awkward_markers(&info);
        let started = Instant::now();
        let (_, plan) = split(&ff, &input, &markers, out.path()).await;
        eprintln!(
            "{}: split into {} segments in {:.1?}",
            input.display(),
            plan.segments.len(),
            started.elapsed()
        );
        assert_lossless(&input, &plan);
    }
}
