//! Test helpers: the real video engine and fixtures for command tests, and stand-ins for a
//! sidecar, small scripts that answer like a working engine, fail like an engine missing a system
//! library, or never answer at all.

use std::path::{Path, PathBuf};

use media_core::Ffmpeg;

/// The video sidecar for tests that need a real engine, from `MEDIA_CORE_FFMPEG_VIDEO`. Without
/// it the test is skipped locally and fails in CI, so a missing binary can never pass silently.
pub fn video_ffmpeg() -> Option<Ffmpeg> {
    match std::env::var_os("MEDIA_CORE_FFMPEG_VIDEO") {
        Some(path) if !path.is_empty() => Some(Ffmpeg::new(PathBuf::from(path))),
        _ => {
            assert!(
                std::env::var_os("CI").is_none(),
                "MEDIA_CORE_FFMPEG_VIDEO must point at an FFmpeg executable in CI"
            );
            eprintln!("skipping: set MEDIA_CORE_FFMPEG_VIDEO to run this test");
            None
        }
    }
}

/// A committed media-core fixture, such as `video/h264-bframes.mkv`.
pub fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../crates/media-core/tests/fixtures")
        .join(name)
        .canonicalize()
        .unwrap()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stub {
    /// Prints `ffmpeg version stub` and exits successfully.
    Version,
    /// Prints the Linux loader's message for a missing `libva.so.2` and exits with 127.
    MissingLibrary,
    /// Never exits on its own and never reads its input, so it ignores FFmpeg's `q`.
    Hang,
}

/// Writes stub `kind` into `dir` as `name` and returns the path to run.
pub fn stub(dir: &Path, name: &str, kind: Stub) -> PathBuf {
    const LOADER: &str = "dtk-ffmpeg-video: error while loading shared libraries: libva.so.2: \
                          cannot open shared object file: No such file or directory";
    #[cfg(windows)]
    let (path, script) = {
        // Rust runs `.cmd` files through cmd.exe. The loop keeps cmd.exe itself busy, with no
        // child process that killing it could leave behind.
        let script = match kind {
            Stub::Version => "@echo ffmpeg version stub\r\n".to_owned(),
            Stub::MissingLibrary => format!("@echo {LOADER} 1>&2\r\n@exit /b 127\r\n"),
            Stub::Hang => "@echo off\r\n:loop\r\ngoto loop\r\n".to_owned(),
        };
        (dir.join(format!("{name}.cmd")), script)
    };
    #[cfg(unix)]
    let (path, script) = {
        let script = match kind {
            Stub::Version => "#!/bin/sh\necho 'ffmpeg version stub'\n".to_owned(),
            Stub::MissingLibrary => format!("#!/bin/sh\necho '{LOADER}' >&2\nexit 127\n"),
            Stub::Hang => "#!/bin/sh\nexec sleep 600\n".to_owned(),
        };
        (dir.join(name), script)
    };
    std::fs::write(&path, script).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    path
}
