//! Shared helpers for the integration tests. Each test binary uses a subset.
#![allow(dead_code)]

pub mod long_fixture;
pub mod mp3_frames;

use std::path::{Path, PathBuf};

use media_core::Ffmpeg;

/// The FFmpeg under test, from `MEDIA_CORE_FFMPEG`. Without it, tests are skipped locally and fail
/// in CI, so a missing binary can never pass silently.
pub fn ffmpeg() -> Option<Ffmpeg> {
    match std::env::var_os("MEDIA_CORE_FFMPEG") {
        Some(path) if !path.is_empty() => Some(Ffmpeg::new(PathBuf::from(path))),
        _ => {
            assert!(
                std::env::var_os("CI").is_none(),
                "MEDIA_CORE_FFMPEG must point at an FFmpeg executable in CI"
            );
            eprintln!("skipping: set MEDIA_CORE_FFMPEG to an FFmpeg executable to run this test");
            None
        }
    }
}

pub fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name)
}

/// Copies a fixture into `dir`, so tests can modify or delete it.
pub fn copy_fixture(name: &str, dir: &Path) -> PathBuf {
    let dest = dir.join(name);
    std::fs::copy(fixture(name), &dest).expect("fixture copies");
    dest
}

/// Files in `dir` whose names start with `.dtk-` (the splitter's temporary files).
pub fn temp_files(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .expect("output folder is readable")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with(".dtk-"))
        })
        .collect()
}

/// Reads all tags of `path` as `key=value` lines via FFmpeg's metadata output.
pub fn read_metadata(ff: &Ffmpeg, path: &Path) -> String {
    let out = std::process::Command::new(ff.path())
        .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
        .arg(path)
        .args(["-f", "ffmetadata", "-"])
        .output()
        .expect("ffmpeg runs");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into_owned()
}
