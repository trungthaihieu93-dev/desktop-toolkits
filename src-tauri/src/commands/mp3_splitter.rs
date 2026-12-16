//! Commands for the MP3 splitter.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use media_core::{
    AudioInfo, AudioInput, CancellationToken, Ffmpeg, Peaks, SilenceOptions, SilenceSpan,
    SplitPlan, SplitProgress, SplitStatus, build_plan, compute_peaks as media_peaks,
    detect_silence as media_silence, equal_part_markers, execute_split as media_execute,
    interval_markers, markers_from_silence, probe,
};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::engine::Engine;
use crate::error::{AppError, ErrorCode};
use crate::jobs::JobRegistry;

const PEAK_COUNT_RANGE: std::ops::RangeInclusive<u32> = 100..=20_000;
const CACHE_LIMIT: usize = 16;

/// Probed details per file, reused while the file is unchanged, so plan previews stay fast.
#[derive(Default)]
pub struct AudioCache {
    entries: Mutex<HashMap<PathBuf, (Fingerprint, AudioInfo)>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Fingerprint {
    len: u64,
    modified: Option<SystemTime>,
}

fn fingerprint(path: &Path) -> Result<Fingerprint, AppError> {
    let meta = std::fs::metadata(path)
        .map_err(|_| AppError::new(ErrorCode::FileNotFound, "The file was not found."))?;
    Ok(Fingerprint {
        len: meta.len(),
        modified: meta.modified().ok(),
    })
}

impl AudioCache {
    pub async fn info(&self, ff: &Ffmpeg, path: &Path) -> Result<AudioInfo, AppError> {
        let current = fingerprint(path)?;
        if let Some((seen, info)) = self.lock().get(path)
            && *seen == current
        {
            return Ok(info.clone());
        }
        let info = probe(ff, path, &CancellationToken::new()).await?;
        let mut entries = self.lock();
        if entries.len() >= CACHE_LIMIT {
            entries.clear();
        }
        entries.insert(path.to_path_buf(), (current, info.clone()));
        Ok(info)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<PathBuf, (Fingerprint, AudioInfo)>> {
        self.entries.lock().unwrap_or_else(|p| p.into_inner())
    }
}

fn existing_file(path: &str) -> Result<PathBuf, AppError> {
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

fn existing_dir(path: &str) -> Result<PathBuf, AppError> {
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

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// Probe and peaks

#[tauri::command]
pub async fn probe_audio(
    app: AppHandle,
    engine: State<'_, Engine>,
    cache: State<'_, AudioCache>,
    path: String,
) -> Result<AudioInfo, AppError> {
    let path = existing_file(&path)?;
    let ff = engine.ffmpeg().await?;
    let info = cache.info(&ff, &path).await?;
    // Let the webview play this file, and only files the user opened.
    app.asset_protocol_scope().allow_file(&path).map_err(|e| {
        AppError::new(
            ErrorCode::Internal,
            format!("playback could not be enabled: {e}"),
        )
    })?;
    Ok(info)
}

#[tauri::command]
pub async fn compute_peaks(
    engine: State<'_, Engine>,
    cache: State<'_, AudioCache>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    path: String,
    peak_count: u32,
) -> Result<Peaks, AppError> {
    let job = jobs.start(&job_id)?;
    if !PEAK_COUNT_RANGE.contains(&peak_count) {
        return Err(AppError::invalid_argument("the peak count is out of range"));
    }
    let path = existing_file(&path)?;
    let ff = engine.ffmpeg().await?;
    let info = cache.info(&ff, &path).await?;
    Ok(media_peaks(
        &ff,
        &path,
        &AudioInput::mp3(),
        info.duration_secs,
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

#[tauri::command]
pub async fn detect_silence(
    engine: State<'_, Engine>,
    cache: State<'_, AudioCache>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    path: String,
    options: SilenceOptions,
) -> Result<SilenceResult, AppError> {
    let job = jobs.start(&job_id)?;
    let path = existing_file(&path)?;
    let ff = engine.ffmpeg().await?;
    let info = cache.info(&ff, &path).await?;
    let spans = media_silence(
        &ff,
        &path,
        &AudioInput::mp3(),
        options,
        info.duration_secs,
        &job.token,
    )
    .await?;
    let markers = markers_from_silence(&spans, info.duration_secs, info.frame_duration_secs());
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
    cache: &AudioCache,
    request: &PlanRequest,
) -> Result<SplitPlan, AppError> {
    let input = existing_file(&request.path)?;
    let output_dir = existing_dir(&request.output_dir)?;
    let info = cache.info(ff, &input).await?;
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
    cache: State<'_, AudioCache>,
    request: PlanRequest,
) -> Result<PlanView, AppError> {
    let ff = engine.ffmpeg().await?;
    Ok(PlanView::from(&plan_for(&ff, &cache, &request).await?))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitRequest {
    #[serde(flatten)]
    pub plan: PlanRequest,
    /// File names the user agreed to replace.
    pub confirmed_overwrites: Vec<String>,
}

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

/// Builds the plan again in Rust (never trusting one from the webview) and runs it. Existing
/// files are replaced only if the user confirmed their names; any other conflict writes nothing.
pub async fn run_split(
    ff: &Ffmpeg,
    cache: &AudioCache,
    token: &CancellationToken,
    request: &SplitRequest,
    on_progress: impl FnMut(&SplitProgress),
) -> Result<SplitResult, AppError> {
    let plan = plan_for(ff, cache, &request.plan).await?;
    let confirmed: HashSet<&str> = request
        .confirmed_overwrites
        .iter()
        .map(String::as_str)
        .collect();
    let conflicts: Vec<String> = plan.conflicts.iter().map(|p| file_name(p)).collect();
    if conflicts
        .iter()
        .any(|name| !confirmed.contains(name.as_str()))
    {
        return Ok(SplitResult {
            status: SplitResultStatus::Conflicts,
            written: Vec::new(),
            conflicts,
            error: None,
        });
    }
    let outcome = media_execute(ff, &plan, &plan.conflicts, token, on_progress).await;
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
    Ok(SplitResult {
        status,
        written,
        conflicts: Vec::new(),
        error,
    })
}

#[tauri::command]
pub async fn execute_split(
    engine: State<'_, Engine>,
    cache: State<'_, AudioCache>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    request: SplitRequest,
    on_progress: Channel<SplitProgress>,
) -> Result<SplitResult, AppError> {
    let job = jobs.start(&job_id)?;
    let ff = engine.ffmpeg().await?;
    run_split(&ff, &cache, &job.token, &request, |p| {
        // A closed channel only means the window went away; the split itself carries on.
        let _ = on_progress.send(p.clone());
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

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
            &AudioCache::default(),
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
            &AudioCache::default(),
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
        let cache = AudioCache::default();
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
        let cache = AudioCache::default();
        let first = cache.info(&ff, &path).await.unwrap();
        std::fs::copy(fixture("three-tones.mp3"), &path).unwrap();
        let second = cache.info(&ff, &path).await.unwrap();
        assert_ne!(first.frame_count, second.frame_count);
    }
}
