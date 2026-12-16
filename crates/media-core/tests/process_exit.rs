//! Killing the FFmpeg processes still running when an app exits. This file is its own test
//! binary, so killing every tracked process cannot reach another test's processes.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::time::Duration;

use media_core::Ffmpeg;
use media_core::ffmpeg::kill_running;
use support::hanging_engine;

#[tokio::test(flavor = "multi_thread")]
async fn kill_running_ends_a_process_nothing_cancelled() {
    let dir = tempfile::tempdir().unwrap();
    let ff = Ffmpeg::new(hanging_engine(dir.path()));
    let run = tokio::spawn(async move { ff.version().await });

    // Kill as soon as the process is tracked; until then there is nothing to kill.
    let killed = tokio::time::timeout(Duration::from_secs(30), async {
        loop {
            if kill_running() > 0 {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    assert!(killed.is_ok(), "the process was never tracked");

    let result = tokio::time::timeout(Duration::from_secs(30), run)
        .await
        .expect("the killed process ends its run")
        .unwrap();
    assert!(result.is_err(), "a killed engine reports no version");
    assert_eq!(kill_running(), 0, "the ended run is no longer tracked");
}
