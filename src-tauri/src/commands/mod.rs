//! Tauri commands. Each command validates its arguments, calls the media core, and maps the
//! result; logic that can be tested without the app lives in plain functions or in media-core.

pub mod mp3_splitter;

use tauri::State;

use crate::engine::{Engine, EngineStatus};
use crate::error::AppError;
use crate::jobs::JobRegistry;

/// Whether the bundled media engine can run. Checked once; later calls return the same answer.
#[tauri::command]
pub async fn engine_status(engine: State<'_, Engine>) -> Result<EngineStatus, AppError> {
    Ok(engine.status().await)
}

/// Cancels a job by the id the frontend gave it, even if the job has not started yet.
#[tauri::command]
pub fn cancel_job(jobs: State<'_, JobRegistry>, job_id: String) -> Result<(), AppError> {
    jobs.cancel(&job_id)
}
