//! Finding and checking the bundled FFmpeg sidecars. There are two: the audio engine for the MP3
//! splitter and the video engine for the video tools. Each lives next to the app executable
//! (where Tauri places sidecars) and is checked on its own, once, with a time limit, so a slow or
//! broken video engine never delays or disables the audio engine. A release build never falls
//! back to an FFmpeg found elsewhere.

use std::path::{Path, PathBuf};
use std::time::Duration;

use media_core::{Ffmpeg, MediaError};
use serde::{Deserialize, Serialize};
use tokio::sync::OnceCell;

use crate::error::{AppError, ErrorCode};

/// How long an engine gets to answer `-version` at start-up before it counts as unavailable.
pub const CHECK_TIMEOUT: Duration = Duration::from_secs(10);

/// The bundled engines. A tool declares the one it needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EngineKind {
    Audio,
    Video,
}

impl EngineKind {
    /// File name of the sidecar, without the platform's executable suffix.
    pub fn sidecar_name(self) -> &'static str {
        match self {
            EngineKind::Audio => "dtk-ffmpeg",
            EngineKind::Video => "dtk-ffmpeg-video",
        }
    }

    fn label(self) -> &'static str {
        match self {
            EngineKind::Audio => "audio engine",
            EngineKind::Video => "video engine",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub available: bool,
    pub version: Option<String>,
    pub detail: Option<String>,
    /// The system library the engine needs and cannot find, such as `libva.so.2`. Reinstalling
    /// the app does not help then; installing the library does.
    pub missing_library: Option<String>,
}

type Checked = (Option<Ffmpeg>, EngineStatus);

/// The media engines, each checked once on first use.
pub struct Engine {
    audio: OnceCell<Checked>,
    video: OnceCell<Checked>,
    /// The audio and video sidecars; `None` for the ones next to the app executable.
    paths: Option<(PathBuf, PathBuf)>,
    timeout: Duration,
}

impl Default for Engine {
    fn default() -> Self {
        Self {
            audio: OnceCell::new(),
            video: OnceCell::new(),
            paths: None,
            timeout: CHECK_TIMEOUT,
        }
    }
}

impl Engine {
    /// Engines at the given paths instead of next to the app, checked with `timeout`. For tests.
    #[cfg(test)]
    pub fn at(audio: &Path, video: &Path, timeout: Duration) -> Self {
        Self {
            paths: Some((audio.to_path_buf(), video.to_path_buf())),
            timeout,
            ..Self::default()
        }
    }

    pub fn sidecar_path(dir: &Path, kind: EngineKind) -> PathBuf {
        dir.join(format!(
            "{}{}",
            kind.sidecar_name(),
            std::env::consts::EXE_SUFFIX
        ))
    }

    async fn checked(&self, kind: EngineKind) -> &Checked {
        let cell = match kind {
            EngineKind::Audio => &self.audio,
            EngineKind::Video => &self.video,
        };
        cell.get_or_init(|| async {
            match self.path(kind) {
                Ok(path) => check(&path, kind, self.timeout).await,
                Err(e) => (
                    None,
                    unavailable(format!("the app folder could not be found: {e}")),
                ),
            }
        })
        .await
    }

    fn path(&self, kind: EngineKind) -> Result<PathBuf, String> {
        match (&self.paths, kind) {
            (Some((audio, _)), EngineKind::Audio) => Ok(audio.clone()),
            (Some((_, video)), EngineKind::Video) => Ok(video.clone()),
            (None, _) => tauri::utils::platform::external_bin_dir()
                .map(|dir| Self::sidecar_path(&dir, kind))
                .map_err(|e| e.to_string()),
        }
    }

    pub async fn status(&self, kind: EngineKind) -> EngineStatus {
        self.checked(kind).await.1.clone()
    }

    /// The engine of `kind`, or why it cannot be used.
    pub async fn ffmpeg(&self, kind: EngineKind) -> Result<Ffmpeg, AppError> {
        let (ffmpeg, status) = self.checked(kind).await;
        if let Some(ffmpeg) = ffmpeg {
            return Ok(ffmpeg.clone());
        }
        Err(match &status.missing_library {
            Some(library) => AppError::from(MediaError::EngineDependencyMissing {
                library: library.clone(),
            }),
            None => AppError {
                code: ErrorCode::EngineUnavailable,
                message: format!("The {} could not be started.", kind.label()),
                detail: status.detail.clone(),
            },
        })
    }
}

/// Runs the executable at `path` once to prove it starts, giving up after `timeout`.
pub async fn check(path: &Path, kind: EngineKind, timeout: Duration) -> Checked {
    if !path.is_file() {
        return (None, unavailable(format!("{} is missing", path.display())));
    }
    let ffmpeg = Ffmpeg::new(path);
    // On timeout the check is dropped, which kills the process.
    match tokio::time::timeout(timeout, ffmpeg.version()).await {
        Ok(Ok(version)) => (
            Some(ffmpeg),
            EngineStatus {
                available: true,
                version: Some(version),
                detail: None,
                missing_library: None,
            },
        ),
        Ok(Err(MediaError::EngineDependencyMissing { library })) => (
            None,
            EngineStatus {
                missing_library: Some(library.clone()),
                ..unavailable(format!(
                    "the {} needs the system library {library}",
                    kind.label()
                ))
            },
        ),
        Ok(Err(e)) => (None, unavailable(e.to_string())),
        Err(_) => (
            None,
            unavailable(format!(
                "the {} did not start within {} seconds",
                kind.label(),
                timeout.as_secs_f64()
            )),
        ),
    }
}

fn unavailable(detail: String) -> EngineStatus {
    EngineStatus {
        available: false,
        version: None,
        detail: Some(detail),
        missing_library: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{Stub, stub};

    #[test]
    fn each_sidecar_sits_in_the_given_folder() {
        for (kind, name) in [
            (EngineKind::Audio, "dtk-ffmpeg"),
            (EngineKind::Video, "dtk-ffmpeg-video"),
        ] {
            let path = Engine::sidecar_path(Path::new("app"), kind);
            assert_eq!(path.parent(), Some(Path::new("app")));
            let file = path.file_name().unwrap().to_string_lossy().into_owned();
            assert_eq!(file, format!("{name}{}", std::env::consts::EXE_SUFFIX));
        }
    }

    #[test]
    fn engine_kinds_use_the_frontend_names() {
        assert_eq!(
            serde_json::to_value(EngineKind::Video).unwrap(),
            serde_json::json!("video")
        );
        let audio: EngineKind = serde_json::from_str(r#""audio""#).unwrap();
        assert_eq!(audio, EngineKind::Audio);
    }

    #[tokio::test]
    async fn a_missing_sidecar_is_reported_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        let path = Engine::sidecar_path(dir.path(), EngineKind::Audio);
        let (ffmpeg, status) = check(&path, EngineKind::Audio, CHECK_TIMEOUT).await;
        assert!(ffmpeg.is_none());
        assert!(!status.available);
        assert!(status.detail.unwrap().contains("missing"));
        assert!(status.missing_library.is_none());
    }

    #[tokio::test]
    async fn a_file_that_does_not_start_is_reported_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        let path = Engine::sidecar_path(dir.path(), EngineKind::Audio);
        std::fs::write(&path, b"not an executable").unwrap();
        let (ffmpeg, status) = check(&path, EngineKind::Audio, CHECK_TIMEOUT).await;
        assert!(ffmpeg.is_none());
        assert!(!status.available);
    }

    #[tokio::test]
    async fn an_ffmpeg_beside_a_missing_sidecar_is_not_used() {
        // Another FFmpeg in the app folder, working if one is available, must not stand in.
        let dir = tempfile::tempdir().unwrap();
        let other = dir
            .path()
            .join(format!("ffmpeg{}", std::env::consts::EXE_SUFFIX));
        match std::env::var_os("MEDIA_CORE_FFMPEG") {
            Some(real) => std::fs::copy(real, &other).map(drop).unwrap(),
            None => std::fs::write(&other, b"stand-in").unwrap(),
        }
        let engine = Engine::at(
            &Engine::sidecar_path(dir.path(), EngineKind::Audio),
            &Engine::sidecar_path(dir.path(), EngineKind::Video),
            CHECK_TIMEOUT,
        );
        for kind in [EngineKind::Audio, EngineKind::Video] {
            assert!(!engine.status(kind).await.available);
        }
    }

    #[tokio::test]
    async fn a_working_engine_reports_its_version() {
        let Some(path) = std::env::var_os("MEDIA_CORE_FFMPEG") else {
            // CI always provides the binary, so a missing one must fail there, not pass.
            assert!(
                std::env::var_os("CI").is_none(),
                "MEDIA_CORE_FFMPEG must be set in CI"
            );
            eprintln!("skipping: set MEDIA_CORE_FFMPEG to run this test");
            return;
        };
        let (ffmpeg, status) = check(Path::new(&path), EngineKind::Audio, CHECK_TIMEOUT).await;
        assert!(ffmpeg.is_some());
        assert!(status.available);
        assert!(status.version.unwrap().starts_with("ffmpeg version"));
    }

    /// Engines with a working audio stub and the given video sidecar, if any. The stubs are
    /// scripts, so they are given by path rather than by the sidecar's name.
    fn engines(video: Option<Stub>, timeout: Duration) -> (tempfile::TempDir, Engine) {
        let dir = tempfile::tempdir().unwrap();
        let audio = stub(dir.path(), "audio", Stub::Version);
        let video = match video {
            Some(kind) => stub(dir.path(), "video", kind),
            None => Engine::sidecar_path(dir.path(), EngineKind::Video),
        };
        let engine = Engine::at(&audio, &video, timeout);
        (dir, engine)
    }

    async fn assert_audio_available(engine: &Engine) {
        let audio = engine.status(EngineKind::Audio).await;
        assert!(audio.available, "{audio:?}");
        assert_eq!(audio.version.as_deref(), Some("ffmpeg version stub"));
        assert!(engine.ffmpeg(EngineKind::Audio).await.is_ok());
    }

    #[tokio::test]
    async fn a_missing_video_engine_leaves_the_audio_engine_available() {
        let (_dir, engine) = engines(None, CHECK_TIMEOUT);
        let video = engine.status(EngineKind::Video).await;
        assert!(!video.available);
        assert!(video.detail.unwrap().contains("missing"));
        assert!(video.missing_library.is_none());
        let error = engine.ffmpeg(EngineKind::Video).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::EngineUnavailable);
        assert!(error.message.contains("video engine"));
        assert_audio_available(&engine).await;
    }

    #[tokio::test]
    async fn a_video_engine_missing_a_system_library_names_it() {
        let (_dir, engine) = engines(Some(Stub::MissingLibrary), CHECK_TIMEOUT);
        let video = engine.status(EngineKind::Video).await;
        assert!(!video.available);
        assert_eq!(video.missing_library.as_deref(), Some("libva.so.2"));
        assert!(video.detail.unwrap().contains("libva.so.2"));
        let error = engine.ffmpeg(EngineKind::Video).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::EngineDependencyMissing);
        assert_eq!(error.detail.as_deref(), Some("libva.so.2"));
        assert_audio_available(&engine).await;
    }

    #[tokio::test]
    async fn a_video_engine_that_hangs_is_unavailable_after_the_time_limit() {
        // The stub never answers, so only the time limit can end its check.
        let (_dir, engine) = engines(Some(Stub::Hang), Duration::from_secs(2));
        let video = engine.status(EngineKind::Video).await;
        assert!(!video.available);
        assert!(
            video
                .detail
                .unwrap()
                .contains("did not start within 2 seconds")
        );
        assert_audio_available(&engine).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_audio_engine_answers_while_the_video_check_is_still_running() {
        let (_dir, engine) = engines(Some(Stub::Hang), Duration::from_secs(600));
        let engine = std::sync::Arc::new(engine);
        // The video check cannot finish within this test; the audio one must not wait for it.
        let video = {
            let engine = engine.clone();
            tokio::spawn(async move { engine.status(EngineKind::Video).await })
        };
        tokio::time::timeout(CHECK_TIMEOUT, assert_audio_available(&engine))
            .await
            .expect("the audio check does not wait for the video check");
        assert!(!video.is_finished());
        // Dropping the pending check kills its process.
        video.abort();
        let _ = video.await;
    }
}
