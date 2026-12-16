//! Killing the FFmpeg processes still running when an app exits. This file is its own test
//! binary, so killing every tracked process cannot reach another test's processes.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::time::Duration;

use media_core::Ffmpeg;
use media_core::ffmpeg::kill_running;

/// An "engine" that never exits on its own and never reads its input.
fn hanging_engine(dir: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        // Rust runs `.cmd` files through cmd.exe; the loop starts no child process.
        let path = dir.join("engine.cmd");
        std::fs::write(&path, "@echo off\r\n:loop\r\ngoto loop\r\n").unwrap();
        path
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join("engine");
        std::fs::write(&path, "#!/bin/sh\nexec sleep 600\n").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }
}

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
