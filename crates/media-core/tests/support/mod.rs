//! Shared helpers for the integration tests. Each test binary uses a subset.
#![allow(dead_code)]

pub mod long_fixture;
pub mod mp3_frames;

use std::path::{Path, PathBuf};

use media_core::Ffmpeg;

/// The audio sidecar under test, from `MEDIA_CORE_FFMPEG`. Without it, tests are skipped locally and
/// fail in CI, so a missing binary can never pass silently.
pub fn ffmpeg() -> Option<Ffmpeg> {
    engine("MEDIA_CORE_FFMPEG")
}

/// The video sidecar under test, from `MEDIA_CORE_FFMPEG_VIDEO`, with the same rule.
pub fn video_ffmpeg() -> Option<Ffmpeg> {
    engine("MEDIA_CORE_FFMPEG_VIDEO")
}

fn engine(variable: &str) -> Option<Ffmpeg> {
    match std::env::var_os(variable) {
        Some(path) if !path.is_empty() => Some(Ffmpeg::new(PathBuf::from(path))),
        _ => {
            assert!(
                std::env::var_os("CI").is_none(),
                "{variable} must point at an FFmpeg executable in CI"
            );
            eprintln!("skipping: set {variable} to an FFmpeg executable to run this test");
            None
        }
    }
}

/// An "engine" that never exits on its own and never reads its input, written into `dir`.
pub fn hanging_engine(dir: &Path) -> PathBuf {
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

/// Runs FFmpeg with `args` to make a test file, failing the test if it fails. Use only encoders
/// the video sidecar has, so tests pass with it as well as with a development build.
pub fn make_media(ff: &Ffmpeg, args: &[&str]) {
    let out = std::process::Command::new(ff.path())
        .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-y"])
        .args(args)
        .output()
        .expect("ffmpeg runs");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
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
