//! Commands for the MP3 splitter.

use media_core::{
    AudioInfo, CancellationToken, Ffmpeg, Peaks, SilenceOptions, SilenceSpan, SplitPlan,
    SplitProgress, build_plan, compute_peaks as media_peaks, detect_silence as media_silence,
    equal_part_markers, execute_split as media_execute, interval_markers, markers_from_silence,
};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

use super::media_cache::MediaCache;
use super::{
    SplitResult, allow_playback, audio_source, check_confirmed, existing_dir, existing_file,
    file_name, split_result,
};
use crate::engine::{Engine, EngineKind};
use crate::error::AppError;
use crate::jobs::JobRegistry;

const PEAK_COUNT_RANGE: std::ops::RangeInclusive<u32> = 100..=20_000;

// ---------------------------------------------------------------------------------------------
// Probe and peaks

#[tauri::command]
pub async fn probe_audio(
    app: AppHandle,
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    jobs: State<'_, JobRegistry>,
    path: String,
) -> Result<AudioInfo, AppError> {
    let job = jobs.start_internal();
    let path = existing_file(&path)?;
    let ff = engine.ffmpeg(EngineKind::Audio).await?;
    let info = cache.info(&ff, &path, &job.token).await?;
    // Let the webview play this file, and only files the user opened.
    allow_playback(&app, &path)?;
    Ok(info)
}

/// Waveform peaks of the MP3 at `path`, or, with `audio_stream`, of that audio stream of a file
/// the video tools probed. Shared by every tool with a waveform.
#[tauri::command]
pub async fn compute_peaks(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    path: String,
    peak_count: u32,
    audio_stream: Option<usize>,
) -> Result<Peaks, AppError> {
    let job = jobs.start(&job_id)?;
    if !PEAK_COUNT_RANGE.contains(&peak_count) {
        return Err(AppError::invalid_argument("the peak count is out of range"));
    }
    let path = existing_file(&path)?;
    let source = audio_source(&engine, &cache, &path, audio_stream, &job.token).await?;
    Ok(media_peaks(
        &source.ff,
        &path,
        &source.input,
        source.duration_secs,
        peak_count as usize,
        &job.token,
    )
    .await?)
}

// ---------------------------------------------------------------------------------------------
// Markers

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SilenceResult {
    pub spans: Vec<SilenceSpan>,
    /// Suggested markers: one in the middle of each span that does not touch either end.
    pub markers: Vec<f64>,
}

/// Silent spans and suggested markers in the MP3 at `path`, or, with `audio_stream`, in that
/// audio stream of a file the video tools probed. Times are in FFmpeg's seek coordinates, the
/// same as a video's frame table.
#[tauri::command]
pub async fn detect_silence(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    path: String,
    options: SilenceOptions,
    audio_stream: Option<usize>,
) -> Result<SilenceResult, AppError> {
    let job = jobs.start(&job_id)?;
    let path = existing_file(&path)?;
    let source = audio_source(&engine, &cache, &path, audio_stream, &job.token).await?;
    let spans = media_silence(
        &source.ff,
        &path,
        &source.input,
        options,
        source.duration_secs,
        &job.token,
    )
    .await?;
    let markers = markers_from_silence(&spans, source.duration_secs, source.frame_secs);
    Ok(SilenceResult { spans, markers })
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MarkerRequest {
    Interval { interval_secs: f64 },
    EqualParts { parts: u32 },
}

pub fn markers_for(duration_secs: f64, request: MarkerRequest) -> Result<Vec<f64>, AppError> {
    if !(duration_secs.is_finite() && duration_secs > 0.0) {
        return Err(AppError::invalid_argument("the duration must be positive"));
    }
    Ok(match request {
        MarkerRequest::Interval { interval_secs } => {
            interval_markers(duration_secs, interval_secs)?
        }
        MarkerRequest::EqualParts { parts } => equal_part_markers(duration_secs, parts)?,
    })
}

/// Interval or equal-part markers in seconds over `duration_secs`, for any tool.
#[tauri::command]
pub fn generate_markers(duration_secs: f64, request: MarkerRequest) -> Result<Vec<f64>, AppError> {
    markers_for(duration_secs, request)
}

// ---------------------------------------------------------------------------------------------
// Plan and split

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRequest {
    pub path: String,
    pub markers: Vec<f64>,
    pub template: String,
    pub output_dir: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentView {
    pub index: usize,
    pub start_secs: f64,
    pub end_secs: f64,
    pub file_name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanView {
    pub segments: Vec<SegmentView>,
    /// File names that already exist in the output folder.
    pub conflicts: Vec<String>,
}

impl From<&SplitPlan> for PlanView {
    fn from(plan: &SplitPlan) -> Self {
        Self {
            segments: plan
                .segments
                .iter()
                .map(|s| SegmentView {
                    index: s.index,
                    start_secs: s.start_secs,
                    end_secs: s.end_secs,
                    file_name: s.file_name.clone(),
                })
                .collect(),
            conflicts: plan.conflicts.iter().map(|p| file_name(p)).collect(),
        }
    }
}

async fn plan_for(
    ff: &Ffmpeg,
    cache: &MediaCache,
    request: &PlanRequest,
    cancel: &CancellationToken,
) -> Result<SplitPlan, AppError> {
    let input = existing_file(&request.path)?;
    let output_dir = existing_dir(&request.output_dir)?;
    let info = cache.info(ff, &input, cancel).await?;
    Ok(build_plan(
        &info,
        &request.markers,
        &request.template,
        &output_dir,
    )?)
}

#[tauri::command]
pub async fn build_split_plan(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    jobs: State<'_, JobRegistry>,
    request: PlanRequest,
) -> Result<PlanView, AppError> {
    let job = jobs.start_internal();
    let ff = engine.ffmpeg(EngineKind::Audio).await?;
    Ok(PlanView::from(
        &plan_for(&ff, &cache, &request, &job.token).await?,
    ))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitRequest {
    #[serde(flatten)]
    pub plan: PlanRequest,
    /// File names the user agreed to replace.
    pub confirmed_overwrites: Vec<String>,
}

/// Builds the plan again in Rust (never trusting one from the webview) and runs it. Existing
/// files are replaced only if the user confirmed their names; any other conflict writes nothing.
pub async fn run_split(
    ff: &Ffmpeg,
    cache: &MediaCache,
    token: &CancellationToken,
    request: &SplitRequest,
    on_progress: impl FnMut(&SplitProgress),
) -> Result<SplitResult, AppError> {
    let plan = plan_for(ff, cache, &request.plan, token).await?;
    if let Err(conflicts) = check_confirmed(&plan.conflicts, &request.confirmed_overwrites) {
        return Ok(conflicts);
    }
    let outcome = media_execute(ff, &plan, &plan.conflicts, token, on_progress).await;
    Ok(split_result(outcome))
}

#[tauri::command]
pub async fn execute_split(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    request: SplitRequest,
    on_progress: Channel<SplitProgress>,
) -> Result<SplitResult, AppError> {
    let job = jobs.start(&job_id)?;
    let ff = engine.ffmpeg(EngineKind::Audio).await?;
    run_split(&ff, &cache, &job.token, &request, |p| {
        // A closed channel only means the window went away; the split itself carries on.
        let _ = on_progress.send(p.clone());
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::SplitResultStatus;
    use crate::error::ErrorCode;
    use std::path::Path;

    fn ffmpeg() -> Option<Ffmpeg> {
        std::env::var_os("MEDIA_CORE_FFMPEG")
            .map(Ffmpeg::new)
            .or_else(|| {
                eprintln!("skipping: set MEDIA_CORE_FFMPEG to run this test");
                None
            })
    }

    fn fixture(name: &str) -> String {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../crates/media-core/tests/fixtures")
            .join(name)
            .canonicalize()
            .unwrap()
            .display()
            .to_string()
    }

    fn request(input: String, out: &Path, markers: Vec<f64>, confirmed: &[&str]) -> SplitRequest {
        SplitRequest {
            plan: PlanRequest {
                path: input,
                markers,
                template: "part {index}".into(),
                output_dir: out.display().to_string(),
            },
            confirmed_overwrites: confirmed.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[test]
    fn rejects_relative_and_missing_paths() {
        assert_eq!(
            existing_file("song.mp3").unwrap_err().code,
            ErrorCode::InvalidArgument
        );
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing.mp3").display().to_string();
        assert_eq!(
            existing_file(&missing).unwrap_err().code,
            ErrorCode::FileNotFound
        );
        let missing_dir = dir.path().join("missing").display().to_string();
        assert_eq!(
            existing_dir(&missing_dir).unwrap_err().code,
            ErrorCode::FolderNotWritable
        );
        assert_eq!(
            existing_dir("out").unwrap_err().code,
            ErrorCode::InvalidArgument
        );
    }

    #[test]
    fn generates_markers_by_interval_and_parts() {
        assert_eq!(
            markers_for(
                25.0,
                MarkerRequest::Interval {
                    interval_secs: 10.0
                }
            )
            .unwrap(),
            vec![10.0, 20.0]
        );
        assert_eq!(
            markers_for(30.0, MarkerRequest::EqualParts { parts: 3 }).unwrap(),
            vec![10.0, 20.0]
        );
        assert_eq!(
            markers_for(0.0, MarkerRequest::EqualParts { parts: 3 })
                .unwrap_err()
                .code,
            ErrorCode::InvalidArgument
        );
        assert_eq!(
            markers_for(30.0, MarkerRequest::EqualParts { parts: 1 })
                .unwrap_err()
                .code,
            ErrorCode::InvalidSettings
        );
    }

    #[test]
    fn marker_requests_use_the_frontend_shape() {
        let interval: MarkerRequest =
            serde_json::from_str(r#"{"kind":"interval","intervalSecs":600}"#).unwrap();
        assert_eq!(
            interval,
            MarkerRequest::Interval {
                interval_secs: 600.0
            }
        );
        let parts: MarkerRequest =
            serde_json::from_str(r#"{"kind":"equalParts","parts":3}"#).unwrap();
        assert_eq!(parts, MarkerRequest::EqualParts { parts: 3 });
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_split_into_a_missing_folder_is_refused() {
        let Some(ff) = ffmpeg() else { return };
        let dir = tempfile::tempdir().unwrap();
        let req = request(
            fixture("long-30s-mono.mp3"),
            &dir.path().join("missing"),
            vec![10.0],
            &[],
        );
        let err = run_split(
            &ff,
            &MediaCache::default(),
            &CancellationToken::new(),
            &req,
            |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::FolderNotWritable);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn markers_outside_the_file_are_refused() {
        let Some(ff) = ffmpeg() else { return };
        let dir = tempfile::tempdir().unwrap();
        let req = request(fixture("long-30s-mono.mp3"), dir.path(), vec![45.0], &[]);
        let err = run_split(
            &ff,
            &MediaCache::default(),
            &CancellationToken::new(),
            &req,
            |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidMarkers);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn unconfirmed_conflicts_write_nothing_and_confirmed_ones_are_replaced() {
        let Some(ff) = ffmpeg() else { return };
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("part 2.mp3"), b"keep me").unwrap();
        let cache = MediaCache::default();
        let token = CancellationToken::new();

        let req = request(fixture("long-30s-mono.mp3"), dir.path(), vec![10.0], &[]);
        let result = run_split(&ff, &cache, &token, &req, |_| {}).await.unwrap();
        assert_eq!(result.status, SplitResultStatus::Conflicts);
        assert_eq!(result.conflicts, vec!["part 2.mp3".to_owned()]);
        assert!(result.written.is_empty());
        assert_eq!(
            std::fs::read(dir.path().join("part 2.mp3")).unwrap(),
            b"keep me"
        );
        assert!(!dir.path().join("part 1.mp3").exists());

        let req = request(
            fixture("long-30s-mono.mp3"),
            dir.path(),
            vec![10.0],
            &["part 2.mp3"],
        );
        let result = run_split(&ff, &cache, &token, &req, |_| {}).await.unwrap();
        assert_eq!(
            result.status,
            SplitResultStatus::Completed,
            "{:?}",
            result.error
        );
        assert_eq!(result.written.len(), 2);
        assert_ne!(
            std::fs::read(dir.path().join("part 2.mp3")).unwrap(),
            b"keep me"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_cache_reprobes_a_changed_file() {
        let Some(ff) = ffmpeg() else { return };
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("song.mp3");
        std::fs::copy(fixture("long-30s-mono.mp3"), &path).unwrap();
        let cache = MediaCache::default();
        let token = CancellationToken::new();
        let first = cache.info(&ff, &path, &token).await.unwrap();
        std::fs::copy(fixture("three-tones.mp3"), &path).unwrap();
        let second = cache.info(&ff, &path, &token).await.unwrap();
        assert_ne!(first.frame_count, second.frame_count);
    }
}
