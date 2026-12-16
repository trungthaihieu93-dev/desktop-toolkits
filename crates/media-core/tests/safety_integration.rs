//! Data safety against the real FFmpeg: no run may overwrite, delete or truncate a file the
//! splitter did not create, and no FFmpeg process may outlive its operation.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::path::Path;
use std::time::Duration;

use media_core::{
    AudioInput, CancellationToken, MediaError, SplitStage, SplitStatus, build_plan, compute_peaks,
    equal_part_markers, execute_split, probe,
};
use support::long_fixture::repeat_frames;
use support::{copy_fixture, ffmpeg, fixture, temp_files};

fn files_in(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[tokio::test(flavor = "multi_thread")]
async fn tag_values_never_place_files_outside_the_output_folder() {
    let Some(ff) = ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let cancel = CancellationToken::new();
    let info = probe(&ff, &fixture("hostile-tags.mp3"), &cancel)
        .await
        .unwrap();
    let plan = build_plan(
        &info,
        &[2.0],
        "{title} {artist} {album} {index}",
        out.path(),
    )
    .unwrap();
    let outcome = execute_split(&ff, &plan, &[], &cancel, |_| {}).await;
    assert!(
        matches!(outcome.status, SplitStatus::Completed),
        "{:?}",
        outcome.status
    );
    for path in &outcome.written {
        assert_eq!(path.parent(), Some(out.path()), "{}", path.display());
        assert!(path.is_file());
    }
    assert_eq!(files_in(out.path()).len(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_that_appears_after_planning_is_never_replaced() {
    let Some(ff) = ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let cancel = CancellationToken::new();
    let info = probe(&ff, &fixture("long-30s-mono.mp3"), &cancel)
        .await
        .unwrap();
    let plan = build_plan(&info, &[10.0, 20.0], "part {index}", out.path()).unwrap();
    assert!(plan.conflicts.is_empty());
    let intruder = plan.segments[1].path.clone();
    std::fs::write(&intruder, b"the user's own file").unwrap();

    let outcome = execute_split(&ff, &plan, &[], &cancel, |_| {}).await;
    assert!(
        matches!(&outcome.status, SplitStatus::Failed(MediaError::NameConflict(p)) if *p == intruder),
        "{:?}",
        outcome.status
    );
    assert_eq!(std::fs::read(&intruder).unwrap(), b"the user's own file");
    assert_eq!(outcome.written, vec![plan.segments[0].path.clone()]);
    assert!(temp_files(out.path()).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_confirmed_conflict_is_replaced() {
    let Some(ff) = ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let cancel = CancellationToken::new();
    let info = probe(&ff, &fixture("long-30s-mono.mp3"), &cancel)
        .await
        .unwrap();
    std::fs::write(out.path().join("part 2.mp3"), b"old version").unwrap();
    let plan = build_plan(&info, &[10.0, 20.0], "part {index}", out.path()).unwrap();
    assert_eq!(plan.conflicts, vec![out.path().join("part 2.mp3")]);

    let outcome = execute_split(&ff, &plan, &plan.conflicts, &cancel, |_| {}).await;
    assert!(
        matches!(outcome.status, SplitStatus::Completed),
        "{:?}",
        outcome.status
    );
    let replaced = std::fs::read(out.path().join("part 2.mp3")).unwrap();
    assert_ne!(replaced, b"old version");
    assert_eq!(&replaced[..3], b"ID3");
}

#[tokio::test(flavor = "multi_thread")]
async fn cancelling_keeps_finished_segments_and_leaves_no_partial_file() {
    let Some(ff) = ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let cancel = CancellationToken::new();
    let info = probe(&ff, &fixture("long-30s-mono.mp3"), &cancel)
        .await
        .unwrap();
    let markers = equal_part_markers(info.duration_secs, 300).unwrap();
    let plan = build_plan(&info, &markers, "part {index:03}", out.path()).unwrap();
    assert_eq!(plan.segments.len(), 300);

    // Cancel once the first file is finished and the second is being finished.
    let outcome = execute_split(&ff, &plan, &[], &cancel, |p| {
        if p.stage == SplitStage::Finishing && p.segment_index == 2 {
            cancel.cancel();
        }
    })
    .await;
    assert!(
        matches!(outcome.status, SplitStatus::Cancelled),
        "{:?}",
        outcome.status
    );
    assert_eq!(outcome.written, vec![plan.segments[0].path.clone()]);
    assert_eq!(files_in(out.path()), vec!["part 001.mp3".to_owned()]);
}

#[tokio::test(flavor = "multi_thread")]
async fn cancelling_while_cutting_writes_nothing() {
    let Some(ff) = ffmpeg() else { return };
    let out = tempfile::tempdir().unwrap();
    let cancel = CancellationToken::new();
    let info = probe(&ff, &fixture("long-30s-mono.mp3"), &cancel)
        .await
        .unwrap();
    let markers = equal_part_markers(info.duration_secs, 300).unwrap();
    let plan = build_plan(&info, &markers, "part {index:03}", out.path()).unwrap();

    let outcome = execute_split(&ff, &plan, &[], &cancel, |p| {
        if p.stage == SplitStage::Cutting {
            cancel.cancel();
        }
    })
    .await;
    assert!(
        matches!(outcome.status, SplitStatus::Cancelled),
        "{:?}",
        outcome.status
    );
    assert!(outcome.written.is_empty());
    assert!(
        files_in(out.path()).is_empty(),
        "{:?}",
        files_in(out.path())
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_failure_mid_run_leaves_no_partial_file() {
    let Some(ff) = ffmpeg() else { return };
    let source_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let input = copy_fixture("long-30s-mono.mp3", source_dir.path());
    let cancel = CancellationToken::new();
    let info = probe(&ff, &input, &cancel).await.unwrap();
    let plan = build_plan(&info, &[10.0, 20.0], "part {index}", out.path()).unwrap();

    // The source disappears after the first file is finished, so finishing the second fails.
    let outcome = execute_split(&ff, &plan, &[], &cancel, |p| {
        if p.stage == SplitStage::Finishing && p.segment_index == 2 && input.exists() {
            std::fs::remove_file(&input).unwrap();
        }
    })
    .await;
    assert!(
        matches!(outcome.status, SplitStatus::Failed(_)),
        "{:?}",
        outcome.status
    );
    assert_eq!(outcome.written, vec![plan.segments[0].path.clone()]);
    assert_eq!(files_in(out.path()), vec!["part 1.mp3".to_owned()]);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_unwritable_folder_stops_before_anything_is_written() {
    let Some(ff) = ffmpeg() else { return };
    let parent = tempfile::tempdir().unwrap();
    let out = parent.path().join("output");
    std::fs::create_dir(&out).unwrap();
    let cancel = CancellationToken::new();
    let info = probe(&ff, &fixture("long-30s-mono.mp3"), &cancel)
        .await
        .unwrap();
    let plan = build_plan(&info, &[10.0], "part {index}", &out).unwrap();
    std::fs::remove_dir(&out).unwrap();

    let outcome = execute_split(&ff, &plan, &[], &cancel, |_| {}).await;
    assert!(
        matches!(
            outcome.status,
            SplitStatus::Failed(MediaError::OutputFolderNotWritable(_))
        ),
        "{:?}",
        outcome.status
    );
    assert!(outcome.written.is_empty());
}

/// Command lines of running FFmpeg processes.
fn ffmpeg_command_lines() -> String {
    #[cfg(windows)]
    let out = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "Get-CimInstance Win32_Process -Filter \"Name LIKE '%ffmpeg%'\" | ForEach-Object { $_.CommandLine }",
        ])
        .output();
    #[cfg(not(windows))]
    let out = std::process::Command::new("ps")
        .args(["-A", "-o", "args="])
        .output();
    String::from_utf8_lossy(&out.expect("process list is readable").stdout).into_owned()
}

/// How long to wait for the process list to show a change. Listing processes through PowerShell
/// can take several seconds per call on Windows runners, Windows on Arm most of all.
const PROCESS_LIST_LIMIT: Duration = Duration::from_secs(if cfg!(windows) { 30 } else { 10 });

/// Polls `condition` until it holds or `limit` of wall-clock time has passed. The limit counts the
/// time the condition itself takes: listing processes on Windows can take seconds.
async fn wait_for(mut condition: impl FnMut() -> bool, limit: Duration) -> bool {
    let deadline = std::time::Instant::now() + limit;
    loop {
        if condition() {
            return true;
        }
        if std::time::Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn dropping_a_running_operation_leaves_no_ffmpeg_process() {
    let Some(ff) = ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let marker = format!("drop-test-{}.mp3", std::process::id());
    let long = repeat_frames(
        &fixture("vbr-44k-xing.mp3"),
        7_200.0,
        &work.path().join(&marker),
    );

    // Boxed so that `drop` really drops the future (a stack-pinned future lives to scope end).
    let token = CancellationToken::new();
    let mp3 = AudioInput::mp3();
    let mut running = Box::pin(compute_peaks(&ff, &long, &mp3, 7_200.0, 4_000, &token));
    let seen = tokio::select! {
        result = running.as_mut() => panic!("peaks finished before the check: {result:?}"),
        seen = wait_for(|| ffmpeg_command_lines().contains(&marker), PROCESS_LIST_LIMIT) => seen,
    };
    assert!(seen, "the FFmpeg process was never seen running");
    drop(running);
    let gone = wait_for(
        || !ffmpeg_command_lines().contains(&marker),
        PROCESS_LIST_LIMIT,
    )
    .await;
    assert!(gone, "an FFmpeg process outlived the dropped operation");
}
