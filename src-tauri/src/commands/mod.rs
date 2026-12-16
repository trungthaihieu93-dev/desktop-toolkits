//! Tauri commands. Each command validates its arguments, calls the media core, and maps the
//! result; logic that can be tested without the app lives in plain functions or in media-core.
//!
//! One module per tool, plus shared state: `media_cache` (probed details and frame tables) and
//! `preview_copies` (the video splitter's playable copies). Commands every tool uses live here.

pub mod media_cache;
pub mod media_converter;
pub mod mp3_splitter;
pub mod preview_copies;
pub mod video_splitter;

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use media_core::{AudioInput, CancellationToken, Ffmpeg, MediaInfo, SplitOutcome, SplitStatus};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::engine::{Engine, EngineKind, EngineStatus};
use crate::error::{AppError, ErrorCode};
use crate::jobs::JobRegistry;
use media_cache::MediaCache;

/// Whether the bundled engine of `kind` can run. Each engine is checked once, on its own; later
/// calls return the same answer.
#[tauri::command]
pub async fn engine_status(
    engine: State<'_, Engine>,
    kind: EngineKind,
) -> Result<EngineStatus, AppError> {
    Ok(engine.status(kind).await)
}

/// Cancels a job by the id the frontend gave it, even if the job has not started yet.
#[tauri::command]
pub fn cancel_job(jobs: State<'_, JobRegistry>, job_id: String) -> Result<(), AppError> {
    jobs.cancel(&job_id)
}

/// Details of any media file, for the video splitter and the media converter. Also lets the
/// webview play this file, and only files the user opened.
#[tauri::command]
pub async fn probe_media(
    app: AppHandle,
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    jobs: State<'_, JobRegistry>,
    path: String,
) -> Result<MediaInfo, AppError> {
    let job = jobs.start_internal();
    let path = existing_file(&path)?;
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    let (info, _) = cache.media_info(&ff, &path, &job.token).await?;
    allow_playback(&app, &path)?;
    Ok(info)
}

/// Lets the webview load `path` through the asset protocol.
pub(crate) fn allow_playback(app: &AppHandle, path: &Path) -> Result<(), AppError> {
    app.asset_protocol_scope().allow_file(path).map_err(|e| {
        AppError::new(
            ErrorCode::Internal,
            format!("playback could not be enabled: {e}"),
        )
    })
}

// ---------------------------------------------------------------------------------------------
// Arguments from the webview

pub(crate) fn existing_file(path: &str) -> Result<PathBuf, AppError> {
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err(AppError::invalid_argument("the file path must be absolute"));
    }
    if !path.is_file() {
        return Err(AppError::new(
            ErrorCode::FileNotFound,
            "The file was not found.",
        ));
    }
    Ok(path)
}

pub(crate) fn existing_dir(path: &str) -> Result<PathBuf, AppError> {
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err(AppError::invalid_argument(
            "the output folder path must be absolute",
        ));
    }
    if !path.is_dir() {
        return Err(AppError::new(
            ErrorCode::FolderNotWritable,
            "The output folder does not exist.",
        ));
    }
    Ok(path)
}

pub(crate) fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// The audio of an opened file, for peaks and silence

/// The audio stream peaks and silence detection read, with the engine that reads it.
pub(crate) struct AudioSource {
    pub ff: Ffmpeg,
    pub input: AudioInput,
    pub duration_secs: f64,
    /// Spans this close to either end count as touching it when suggesting markers.
    pub frame_secs: f64,
}

/// The audio of `path`: the MP3 the MP3 splitter opened when `audio_stream` is `None`, otherwise
/// the audio stream at that position of a file the video tools probed.
pub(crate) async fn audio_source(
    engine: &Engine,
    cache: &MediaCache,
    path: &Path,
    audio_stream: Option<usize>,
    cancel: &CancellationToken,
) -> Result<AudioSource, AppError> {
    let Some(position) = audio_stream else {
        let ff = engine.ffmpeg(EngineKind::Audio).await?;
        let info = cache.info(&ff, path, cancel).await?;
        return Ok(AudioSource {
            ff,
            input: AudioInput::mp3(),
            duration_secs: info.duration_secs,
            frame_secs: info.frame_duration_secs(),
        });
    };
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    let (info, _) = cache.media_info(&ff, path, cancel).await?;
    let (input, stream) = AudioInput::from_media(&info, position)
        .zip(info.audio.get(position))
        .ok_or_else(|| {
            AppError::invalid_argument("the file has no audio stream at this position")
        })?;
    let duration_secs = info
        .duration_secs
        .or_else(|| cache.frames(path).ok().map(|(_, table)| table.end_secs()))
        .filter(|d| d.is_finite() && *d > 0.0)
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::InvalidSettings,
                "The length of this file is unknown.",
            )
        })?;
    // The longest common audio frame (MP3 and MP2, 1,152 samples), as the MP3 splitter uses.
    let frame_secs = 1152.0 / f64::from(stream.sample_rate.unwrap_or(44_100).max(1));
    Ok(AudioSource {
        ff,
        input,
        duration_secs,
        frame_secs,
    })
}

// ---------------------------------------------------------------------------------------------
// Split results, shared by the MP3 and video splitters

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SplitResultStatus {
    Completed,
    Cancelled,
    Failed,
    /// Nothing was written: these existing files were not confirmed for replacement.
    Conflicts,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitResult {
    pub status: SplitResultStatus,
    pub written: Vec<String>,
    pub conflicts: Vec<String>,
    pub error: Option<AppError>,
}

/// `Err` with the conflicts result if any existing output in `conflicts` was not confirmed by
/// name; nothing may be written then.
pub(crate) fn check_confirmed(
    conflicts: &[PathBuf],
    confirmed: &[String],
) -> Result<(), SplitResult> {
    let confirmed: HashSet<&str> = confirmed.iter().map(String::as_str).collect();
    let names: Vec<String> = conflicts.iter().map(|p| file_name(p)).collect();
    if names.iter().any(|name| !confirmed.contains(name.as_str())) {
        return Err(SplitResult {
            status: SplitResultStatus::Conflicts,
            written: Vec::new(),
            conflicts: names,
            error: None,
        });
    }
    Ok(())
}

pub(crate) fn split_result(outcome: SplitOutcome) -> SplitResult {
    let written = outcome
        .written
        .iter()
        .map(|p| p.display().to_string())
        .collect();
    let (status, error) = match outcome.status {
        SplitStatus::Completed => (SplitResultStatus::Completed, None),
        SplitStatus::Cancelled => (SplitResultStatus::Cancelled, None),
        SplitStatus::Failed(e) => (SplitResultStatus::Failed, Some(AppError::from(e))),
    };
    SplitResult {
        status,
        written,
        conflicts: Vec::new(),
        error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{Stub, stub};
    use std::time::Duration;

    #[test]
    fn only_conflicts_confirmed_by_name_may_be_replaced() {
        let conflicts = vec![PathBuf::from("/out/a.mp4"), PathBuf::from("/out/b.mp4")];
        assert!(check_confirmed(&[], &[]).is_ok());
        assert!(check_confirmed(&conflicts, &["a.mp4".into(), "b.mp4".into()]).is_ok());
        let refused = check_confirmed(&conflicts, &["a.mp4".into()]).unwrap_err();
        assert_eq!(refused.status, SplitResultStatus::Conflicts);
        assert_eq!(refused.conflicts, vec!["a.mp4", "b.mp4"]);
        assert!(refused.written.is_empty());
    }

    #[tokio::test]
    async fn the_audio_of_a_video_needs_the_video_engine() {
        // An MP3 uses the audio engine; a stream of probed media uses the video engine.
        let dir = tempfile::tempdir().unwrap();
        let audio = stub(dir.path(), "audio", Stub::MissingLibrary);
        let video = dir.path().join("missing-video-engine");
        let engine = Engine::at(&audio, &video, Duration::from_secs(10));
        let file = dir.path().join("a.mkv");
        std::fs::write(&file, b"x").unwrap();
        let cache = MediaCache::default();
        let token = CancellationToken::new();

        let mp3 = audio_source(&engine, &cache, &file, None, &token).await;
        assert_eq!(mp3.err().unwrap().code, ErrorCode::EngineDependencyMissing);
        let media = audio_source(&engine, &cache, &file, Some(0), &token).await;
        let error = media.err().unwrap();
        assert_eq!(error.code, ErrorCode::EngineUnavailable);
        assert!(error.message.contains("video engine"));
    }
}
