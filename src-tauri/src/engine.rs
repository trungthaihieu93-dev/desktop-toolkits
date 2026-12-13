//! Finding and checking the bundled FFmpeg. It lives next to the app executable (where Tauri
//! places sidecars); a release build never falls back to an FFmpeg found elsewhere.

use std::path::{Path, PathBuf};

use media_core::Ffmpeg;
use serde::Serialize;
use tokio::sync::OnceCell;

use crate::error::{AppError, ErrorCode};

/// File name of the sidecar, without the platform's executable suffix.
pub const SIDECAR_NAME: &str = "dtk-ffmpeg";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub available: bool,
    pub version: Option<String>,
    pub detail: Option<String>,
}

/// The media engine, checked once on first use.
#[derive(Default)]
pub struct Engine {
    checked: OnceCell<(Option<Ffmpeg>, EngineStatus)>,
}

impl Engine {
    pub fn sidecar_path(dir: &Path) -> PathBuf {
        dir.join(format!("{SIDECAR_NAME}{}", std::env::consts::EXE_SUFFIX))
    }

    async fn checked(&self) -> &(Option<Ffmpeg>, EngineStatus) {
        self.checked
            .get_or_init(|| async {
                match tauri::utils::platform::external_bin_dir() {
                    Ok(dir) => check(&Self::sidecar_path(&dir)).await,
                    Err(e) => (
                        None,
                        unavailable(format!("the app folder could not be found: {e}")),
                    ),
                }
            })
            .await
    }

    pub async fn status(&self) -> EngineStatus {
        self.checked().await.1.clone()
    }

    /// The engine, or `engineUnavailable` if it could not be started.
    pub async fn ffmpeg(&self) -> Result<Ffmpeg, AppError> {
        let (ffmpeg, status) = self.checked().await;
        ffmpeg.clone().ok_or_else(|| AppError {
            code: ErrorCode::EngineUnavailable,
            message: "The media engine could not be started.".into(),
            detail: status.detail.clone(),
        })
    }
}

/// Runs the executable at `path` once to prove it starts.
pub async fn check(path: &Path) -> (Option<Ffmpeg>, EngineStatus) {
    if !path.is_file() {
        return (None, unavailable(format!("{} is missing", path.display())));
    }
    let ffmpeg = Ffmpeg::new(path);
    match ffmpeg.version().await {
        Ok(version) => (
            Some(ffmpeg),
            EngineStatus {
                available: true,
                version: Some(version),
                detail: None,
            },
        ),
        Err(e) => (None, unavailable(e.to_string())),
    }
}

fn unavailable(detail: String) -> EngineStatus {
    EngineStatus {
        available: false,
        version: None,
        detail: Some(detail),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sidecar_sits_in_the_given_folder() {
        let path = Engine::sidecar_path(Path::new("app"));
        assert_eq!(path.parent(), Some(Path::new("app")));
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(name, format!("dtk-ffmpeg{}", std::env::consts::EXE_SUFFIX));
    }

    #[tokio::test]
    async fn a_missing_sidecar_is_reported_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        let (ffmpeg, status) = check(&Engine::sidecar_path(dir.path())).await;
        assert!(ffmpeg.is_none());
        assert!(!status.available);
        assert!(status.detail.unwrap().contains("missing"));
    }

    #[tokio::test]
    async fn a_file_that_does_not_start_is_reported_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        let path = Engine::sidecar_path(dir.path());
        std::fs::write(&path, b"not an executable").unwrap();
        let (ffmpeg, status) = check(&path).await;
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
        let (ffmpeg, status) = check(&Engine::sidecar_path(dir.path())).await;
        assert!(ffmpeg.is_none());
        assert!(!status.available);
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
        let (ffmpeg, status) = check(Path::new(&path)).await;
        assert!(ffmpeg.is_some());
        assert!(status.available);
        assert!(status.version.unwrap().starts_with("ffmpeg version"));
    }
}
