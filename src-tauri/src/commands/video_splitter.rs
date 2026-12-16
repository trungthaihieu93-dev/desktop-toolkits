//! Commands for the video splitter. The frame table is read once per file by a job, kept in the
//! [`MediaCache`] and sent to the webview once, as bytes. Plans and cuts read it from the cache:
//! markers arrive as frame indices, and no frame time is ever taken from the webview.

use std::path::{Path, PathBuf};

use media_core::preview::{MAX_WIDTH, MIN_WIDTH};
use media_core::{
    CancellationToken, Container, CutMode, Ffmpeg, FrameTable, PreciseFallback, Reencode,
    SplitProgress, StillKind, VideoSplitPlan, VideoSplitRequest, build_video_plan,
    create_preview_copy as media_preview_copy, execute_video_split as media_execute,
    frame_jpeg as media_frame_jpeg, frame_table as media_frame_table,
};
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Manager, Runtime, State};
use tokio::sync::Semaphore;

use super::media_cache::{MediaCache, frame_table_not_ready};
use super::media_converter::Encoders;
use super::preview_copies::{PreviewCopies, PreviewCopy};
use super::{
    SplitResult, allow_playback, check_confirmed, existing_dir, existing_file, file_name,
    split_result,
};
use crate::engine::{Engine, EngineKind};
use crate::error::{AppError, ErrorCode};
use crate::jobs::JobRegistry;

/// Still-frame processes allowed at once; more requests wait their turn.
const STILL_FRAME_PROCESSES: usize = 3;

// ---------------------------------------------------------------------------------------------
// Frame table

/// The frame table as the webview receives it, little-endian:
///
/// | bytes      | content                                                         |
/// | ---------- | --------------------------------------------------------------- |
/// | 0..4       | `u32` frame count `n`                                           |
/// | 4..8       | `u32` keyframe count `k`                                        |
/// | 8..8+8n    | `n` × `f64` frame times in seconds, in FFmpeg's seek coordinates |
/// | then 4k    | `k` × `u32` keyframe indices, ascending                         |
///
/// The times start at byte 8, so the webview can read them as a `Float64Array` in place.
pub fn encode_frame_table(table: &FrameTable) -> Result<Vec<u8>, AppError> {
    let too_long = || AppError::new(ErrorCode::Internal, "The video has too many frames.");
    let times = table.times_secs();
    let keyframes = table.keyframes();
    let frame_count = u32::try_from(times.len()).map_err(|_| too_long())?;
    let keyframe_count = u32::try_from(keyframes.len()).map_err(|_| too_long())?;
    let mut bytes = Vec::with_capacity(8 + times.len() * 8 + keyframes.len() * 4);
    bytes.extend_from_slice(&frame_count.to_le_bytes());
    bytes.extend_from_slice(&keyframe_count.to_le_bytes());
    for time in times {
        bytes.extend_from_slice(&time.to_le_bytes());
    }
    for &index in keyframes {
        let index = u32::try_from(index).map_err(|_| too_long())?;
        bytes.extend_from_slice(&index.to_le_bytes());
    }
    Ok(bytes)
}

/// Reads the frame table of the video at `path` into the cache and returns it encoded.
/// `on_progress` gets the time reached, in seconds.
pub async fn read_frame_table(
    ff: &Ffmpeg,
    cache: &MediaCache,
    path: &Path,
    cancel: &CancellationToken,
    on_progress: impl FnMut(f64),
) -> Result<Vec<u8>, AppError> {
    let (info, seen) = cache.media_info(ff, path, cancel).await?;
    let video = info.video.as_ref().ok_or_else(|| {
        AppError::new(ErrorCode::InvalidSettings, "This file has no video stream.")
    })?;
    let table = media_frame_table(
        ff,
        path,
        Some(&info.demuxer),
        video.index,
        cancel,
        on_progress,
    )
    .await?;
    let table = cache.store_frames(path, seen, table)?;
    encode_frame_table(&table)
}

/// Reads the frame table of a video (a job with progress). The result is kept in Rust for plans
/// and cuts, and returned once as bytes; see [`encode_frame_table`].
#[tauri::command]
pub async fn frame_table(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    path: String,
    on_progress: Channel<f64>,
) -> Result<Response, AppError> {
    let job = jobs.start(&job_id)?;
    let path = existing_file(&path)?;
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    let bytes = read_frame_table(&ff, &cache, &path, &job.token, |secs| {
        // A closed channel only means the window went away; the job carries on.
        let _ = on_progress.send(secs);
    })
    .await?;
    Ok(Response::new(bytes))
}

// ---------------------------------------------------------------------------------------------
// Still frames

/// Limits how many still-frame processes run at once.
pub struct StillFrames {
    permits: Semaphore,
}

impl Default for StillFrames {
    fn default() -> Self {
        Self {
            permits: Semaphore::new(STILL_FRAME_PROCESSES),
        }
    }
}

/// A JPEG of the frame at `time_secs` (seek coordinates), `width` pixels wide: the keyframe at or
/// before it, or with `exact` the frame itself. Waits for a free slot; cancelling while waiting
/// ends the request without starting a process.
#[allow(clippy::too_many_arguments)]
pub async fn still_frame(
    ff: &Ffmpeg,
    cache: &MediaCache,
    stills: &StillFrames,
    path: &Path,
    time_secs: f64,
    width: u32,
    exact: bool,
    cancel: &CancellationToken,
) -> Result<Vec<u8>, AppError> {
    if !(MIN_WIDTH..=MAX_WIDTH).contains(&width) {
        return Err(AppError::invalid_argument(format!(
            "a preview is {MIN_WIDTH} to {MAX_WIDTH} pixels wide"
        )));
    }
    if !time_secs.is_finite() || time_secs < 0.0 {
        return Err(AppError::invalid_argument(
            "the preview time must be a time in the video",
        ));
    }
    let (info, table) = cache.frames(path)?;
    let video = info.video.as_ref().ok_or_else(frame_table_not_ready)?;
    let _permit = tokio::select! {
        biased;
        () = cancel.cancelled() => return Err(media_core::MediaError::Cancelled.into()),
        permit = stills.permits.acquire() => permit.map_err(|_| {
            AppError::new(ErrorCode::Internal, "still frames are no longer available")
        })?,
    };
    let kind = if exact {
        StillKind::Exact
    } else {
        StillKind::Keyframe
    };
    Ok(media_frame_jpeg(
        ff,
        path,
        &info.demuxer,
        video.index,
        &table,
        time_secs,
        width,
        kind,
        cancel,
    )
    .await?)
}

/// A still frame as JPEG bytes (a job, so stale requests can be cancelled). The video's frame
/// table must have been read.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn frame_jpeg(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    stills: State<'_, StillFrames>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    path: String,
    time_secs: f64,
    width: u32,
    exact: bool,
) -> Result<Response, AppError> {
    let job = jobs.start(&job_id)?;
    let path = existing_file(&path)?;
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    let jpeg = still_frame(
        &ff, &cache, &stills, &path, time_secs, width, exact, &job.token,
    )
    .await?;
    Ok(Response::new(jpeg))
}

// ---------------------------------------------------------------------------------------------
// Plan and split

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoPlanRequest {
    pub path: String,
    /// Markers as frame indices into the frame table.
    pub markers: Vec<usize>,
    pub mode: CutMode,
    #[serde(default)]
    pub fallback: PreciseFallback,
    pub template: String,
    pub output_dir: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSegmentView {
    pub index: usize,
    pub start_frame: usize,
    pub end_frame: usize,
    pub start_secs: f64,
    pub end_secs: f64,
    /// How much earlier than its marker the part starts; zero when precise.
    pub shift_secs: f64,
    /// Time from the part's keyframe to the next one.
    pub keyframe_gap_secs: f64,
    pub file_name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoPlanView {
    pub mode: CutMode,
    pub output_container: Container,
    pub reencode: Option<Reencode>,
    /// Why a precise cut cannot run yet: the user must choose WebM or a lossless cut.
    pub needs_choice: Option<String>,
    pub segments: Vec<VideoSegmentView>,
    /// File names that already exist in the output folder.
    pub conflicts: Vec<String>,
}

impl From<&VideoSplitPlan> for VideoPlanView {
    fn from(plan: &VideoSplitPlan) -> Self {
        Self {
            mode: plan.mode,
            output_container: plan.output_container,
            reencode: plan.reencode.clone(),
            needs_choice: plan.needs_choice.clone(),
            segments: plan
                .segments
                .iter()
                .map(|s| VideoSegmentView {
                    index: s.index,
                    start_frame: s.start_frame,
                    end_frame: s.end_frame,
                    start_secs: s.start_secs,
                    end_secs: s.end_secs,
                    shift_secs: s.shift_secs,
                    keyframe_gap_secs: s.keyframe_gap_secs,
                    file_name: s.file_name.clone(),
                })
                .collect(),
            conflicts: plan.conflicts.iter().map(|p| file_name(p)).collect(),
        }
    }
}

/// The plan for `request`, from the cached frame table and the latest encoder report.
pub fn video_plan(
    cache: &MediaCache,
    encoders: &Encoders,
    request: &VideoPlanRequest,
) -> Result<VideoSplitPlan, AppError> {
    let input = existing_file(&request.path)?;
    let output_dir = existing_dir(&request.output_dir)?;
    let (info, table) = cache.frames(&input)?;
    Ok(build_video_plan(
        &info,
        &table,
        encoders.latest().as_ref(),
        &VideoSplitRequest {
            markers: request.markers.clone(),
            mode: request.mode,
            fallback: request.fallback,
            template: request.template.clone(),
            output_dir,
        },
    )?)
}

#[tauri::command]
pub fn build_video_split_plan(
    cache: State<'_, MediaCache>,
    encoders: State<'_, Encoders>,
    request: VideoPlanRequest,
) -> Result<VideoPlanView, AppError> {
    Ok(VideoPlanView::from(&video_plan(
        &cache, &encoders, &request,
    )?))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSplitCommand {
    #[serde(flatten)]
    pub plan: VideoPlanRequest,
    /// File names the user agreed to replace.
    pub confirmed_overwrites: Vec<String>,
}

/// Builds the plan again in Rust (never trusting one from the webview) and runs it. Existing
/// files are replaced only if the user confirmed their names; any other conflict writes nothing.
pub async fn run_video_split(
    ff: &Ffmpeg,
    cache: &MediaCache,
    encoders: &Encoders,
    token: &CancellationToken,
    request: &VideoSplitCommand,
    on_progress: impl FnMut(&SplitProgress),
) -> Result<SplitResult, AppError> {
    let plan = video_plan(cache, encoders, &request.plan)?;
    if let Some(reason) = &plan.needs_choice {
        return Err(AppError::new(ErrorCode::EncoderUnavailable, reason.clone()));
    }
    if let Err(conflicts) = check_confirmed(&plan.conflicts, &request.confirmed_overwrites) {
        return Ok(conflicts);
    }
    let _encoder = encoders.using(plan.reencode.as_ref().map(|r| &r.video));
    let outcome = media_execute(ff, &plan, &plan.conflicts, token, on_progress).await;
    Ok(split_result(outcome))
}

#[tauri::command]
pub async fn execute_video_split(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    encoders: State<'_, Encoders>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    request: VideoSplitCommand,
    on_progress: Channel<SplitProgress>,
) -> Result<SplitResult, AppError> {
    let job = jobs.start(&job_id)?;
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    run_video_split(&ff, &cache, &encoders, &job.token, &request, |p| {
        // A closed channel only means the window went away; the split itself carries on.
        let _ = on_progress.send(p.clone());
    })
    .await
}

// ---------------------------------------------------------------------------------------------
// Preview copies

/// Writes a 360p preview copy of the video at `path` into this app's preview folder.
pub async fn make_preview_copy(
    ff: &Ffmpeg,
    cache: &MediaCache,
    previews: &PreviewCopies,
    path: &Path,
    cancel: &CancellationToken,
    on_progress: impl FnMut(f64),
) -> Result<(PreviewCopy, PathBuf), AppError> {
    let (info, _) = cache.media_info(ff, path, cancel).await?;
    let folder = previews.folder()?;
    let copy = media_preview_copy(ff, &info, &folder, cancel, on_progress).await?;
    let registered = previews.register(&copy)?;
    Ok((registered, copy))
}

/// Creates a preview copy (a job with progress) and lets the webview play it. Returns an opaque
/// id for discarding it, and the path to play.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_preview_copy(
    app: AppHandle,
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    previews: State<'_, PreviewCopies>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    path: String,
    on_progress: Channel<f64>,
) -> Result<PreviewCopy, AppError> {
    let job = jobs.start(&job_id)?;
    let path = existing_file(&path)?;
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    let (copy, file) = make_preview_copy(&ff, &cache, &previews, &path, &job.token, |f| {
        let _ = on_progress.send(f);
    })
    .await?;
    allow_playback(&app, &file)?;
    Ok(copy)
}

/// Deletes the preview copy with this id; ids are the only way to name one. Deleting retries for
/// up to about a second while a process that just stopped releases the file, so it runs on a
/// blocking thread: a synchronous command would hold the main thread, and the window, meanwhile.
#[tauri::command]
pub async fn discard_preview_copy<R: Runtime>(
    app: AppHandle<R>,
    id: String,
) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        app.try_state::<PreviewCopies>()
            .ok_or_else(|| AppError::new(ErrorCode::Internal, "Preview copies are not available."))?
            .discard(&id)
    })
    .await
    .map_err(|e| {
        AppError::new(
            ErrorCode::Internal,
            "The preview copy could not be deleted.",
        )
        .with_detail(e.to_string())
    })?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::SplitResultStatus;
    use crate::test_support::{fixture, video_ffmpeg};

    /// Decodes [`encode_frame_table`]'s layout independently, as the webview does.
    fn decode(bytes: &[u8]) -> (Vec<f64>, Vec<u32>) {
        let n = u32::from_le_bytes(bytes[0..4].try_into().unwrap()) as usize;
        let k = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        assert_eq!(bytes.len(), 8 + 8 * n + 4 * k);
        let times = (0..n)
            .map(|i| f64::from_le_bytes(bytes[8 + 8 * i..16 + 8 * i].try_into().unwrap()))
            .collect();
        let at = 8 + 8 * n;
        let keys = (0..k)
            .map(|i| u32::from_le_bytes(bytes[at + 4 * i..at + 4 + 4 * i].try_into().unwrap()))
            .collect();
        (times, keys)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn discarding_a_preview_copy_deletes_it_by_id_only() {
        let root = tempfile::tempdir().unwrap();
        let previews = PreviewCopies::new(Some(root.path().to_path_buf()));
        let path = previews.folder().unwrap().join("clip preview.webm");
        std::fs::write(&path, b"webm").unwrap();
        let copy = previews.register(&path).unwrap();
        let app = tauri::test::mock_app();
        app.manage(previews);

        discard_preview_copy(app.handle().clone(), copy.id.clone())
            .await
            .unwrap();
        assert!(!path.exists());
        let again = discard_preview_copy(app.handle().clone(), copy.id).await;
        assert_eq!(again.unwrap_err().code, ErrorCode::InvalidArgument);
    }

    #[test]
    fn the_frame_table_is_sent_as_times_then_keyframes() {
        let table = super::super::media_cache::tests::table(7);
        let (times, keys) = decode(&encode_frame_table(&table).unwrap());
        assert_eq!(times, table.times_secs());
        assert_eq!(keys, vec![0, 5]);
    }

    #[test]
    fn requests_use_the_frontend_shape() {
        let command: VideoSplitCommand = serde_json::from_value(serde_json::json!({
            "path": "/v.mkv",
            "markers": [120, 240],
            "mode": "precise",
            "fallback": "webm",
            "template": "{index}",
            "outputDir": "/out",
            "confirmedOverwrites": ["1.webm"]
        }))
        .unwrap();
        assert_eq!(command.plan.markers, vec![120, 240]);
        assert_eq!(command.plan.mode, CutMode::Precise);
        assert_eq!(command.plan.fallback, PreciseFallback::Webm);
        assert_eq!(command.confirmed_overwrites, vec!["1.webm"]);
        // Frame times cannot be sent: markers are whole frame indices.
        let times = serde_json::from_value::<VideoPlanRequest>(serde_json::json!({
            "path": "/v.mkv", "markers": [1.5], "mode": "lossless", "template": "", "outputDir": "/"
        }));
        assert!(times.is_err());
    }

    /// A probed video with its frame table read, as the page leaves it after opening the file.
    async fn opened(ff: &Ffmpeg, cache: &MediaCache, name: &str) -> (PathBuf, Vec<f64>, Vec<u32>) {
        let path = fixture(name);
        let mut progress = 0usize;
        let bytes = read_frame_table(ff, cache, &path, &CancellationToken::new(), |_| {
            progress += 1
        })
        .await
        .unwrap();
        let (times, keys) = decode(&bytes);
        (path, times, keys)
    }

    fn plan_request(
        path: &Path,
        out: &Path,
        markers: Vec<usize>,
        mode: CutMode,
    ) -> VideoPlanRequest {
        VideoPlanRequest {
            path: path.display().to_string(),
            markers,
            mode,
            fallback: PreciseFallback::Ask,
            template: "part {index}".into(),
            output_dir: out.display().to_string(),
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_frame_table_job_fills_the_cache() {
        let Some(ff) = video_ffmpeg() else { return };
        let cache = MediaCache::default();
        let (path, times, keys) = opened(&ff, &cache, "video/h264-bframes.mkv").await;
        assert!(times.len() > 10);
        assert!(times.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(keys.first(), Some(&0));
        let (_, cached) = cache.frames(&path).unwrap();
        assert_eq!(cached.times_secs(), times);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn audio_only_files_have_no_frame_table() {
        let Some(ff) = video_ffmpeg() else { return };
        let err = read_frame_table(
            &ff,
            &MediaCache::default(),
            &fixture("long-30s-mono.mp3"),
            &CancellationToken::new(),
            |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidSettings);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn plans_need_the_frame_table_first() {
        let cache = MediaCache::default();
        let dir = tempfile::tempdir().unwrap();
        let request = plan_request(
            &fixture("video/h264-bframes.mkv"),
            dir.path(),
            vec![30],
            CutMode::Lossless,
        );
        let err = video_plan(&cache, &Encoders::default(), &request).unwrap_err();
        assert_eq!(err.code, ErrorCode::FrameTableNotReady);
        let err = still_frame(
            &Ffmpeg::new("unused"),
            &cache,
            &StillFrames::default(),
            &fixture("video/h264-bframes.mkv"),
            0.0,
            160,
            false,
            &CancellationToken::new(),
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::FrameTableNotReady);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn lossless_plans_snap_markers_to_keyframes_from_the_cached_table() {
        let Some(ff) = video_ffmpeg() else { return };
        let cache = MediaCache::default();
        let (path, times, keys) = opened(&ff, &cache, "video/h264-bframes.mkv").await;
        let keyframe = keys[1] as usize;
        let dir = tempfile::tempdir().unwrap();
        let request = plan_request(&path, dir.path(), vec![keyframe + 2], CutMode::Lossless);
        let view =
            VideoPlanView::from(&video_plan(&cache, &Encoders::default(), &request).unwrap());
        assert_eq!(view.segments.len(), 2);
        assert_eq!(view.segments[1].start_frame, keyframe);
        assert_eq!(view.segments[1].start_secs, times[keyframe]);
        assert!(view.segments[1].shift_secs > 0.0);
        assert_eq!(view.output_container, Container::Mkv);
        assert!(view.needs_choice.is_none());

        let beyond = plan_request(&path, dir.path(), vec![times.len()], CutMode::Lossless);
        let err = video_plan(&cache, &Encoders::default(), &beyond).unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidMarkers);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_precise_cut_without_an_encoder_asks_before_running() {
        let Some(ff) = video_ffmpeg() else { return };
        let cache = MediaCache::default();
        let (path, _, keys) = opened(&ff, &cache, "video/h264-bframes.mkv").await;
        let dir = tempfile::tempdir().unwrap();
        let command = VideoSplitCommand {
            plan: plan_request(
                &path,
                dir.path(),
                vec![keys[1] as usize + 1],
                CutMode::Precise,
            ),
            confirmed_overwrites: Vec::new(),
        };
        // The encoders were never checked, so H.264 has no encoder yet.
        let view =
            VideoPlanView::from(&video_plan(&cache, &Encoders::default(), &command.plan).unwrap());
        assert!(view.needs_choice.is_some());
        let err = run_video_split(
            &ff,
            &cache,
            &Encoders::default(),
            &CancellationToken::new(),
            &command,
            |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::EncoderUnavailable);
        assert!(std::fs::read_dir(dir.path()).unwrap().next().is_none());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn splits_after_confirmed_replacements_only() {
        let Some(ff) = video_ffmpeg() else { return };
        let cache = MediaCache::default();
        let (path, _, keys) = opened(&ff, &cache, "video/h264-bframes.mkv").await;
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("part 2.mkv"), b"keep me").unwrap();
        let mut command = VideoSplitCommand {
            plan: plan_request(&path, dir.path(), vec![keys[1] as usize], CutMode::Lossless),
            confirmed_overwrites: Vec::new(),
        };
        let token = CancellationToken::new();
        let encoders = Encoders::default();

        let result = run_video_split(&ff, &cache, &encoders, &token, &command, |_| {})
            .await
            .unwrap();
        assert_eq!(result.status, SplitResultStatus::Conflicts);
        assert_eq!(result.conflicts, vec!["part 2.mkv".to_owned()]);
        assert_eq!(
            std::fs::read(dir.path().join("part 2.mkv")).unwrap(),
            b"keep me"
        );

        command.confirmed_overwrites = vec!["part 2.mkv".into()];
        let mut progress = 0usize;
        let result = run_video_split(&ff, &cache, &encoders, &token, &command, |_| progress += 1)
            .await
            .unwrap();
        assert_eq!(result.status, SplitResultStatus::Completed, "{result:?}");
        assert_eq!(result.written.len(), 2);
        assert!(progress > 0);
        assert_ne!(
            std::fs::read(dir.path().join("part 2.mkv")).unwrap(),
            b"keep me"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn still_frames_are_jpegs_of_a_checked_size() {
        let Some(ff) = video_ffmpeg() else { return };
        let cache = MediaCache::default();
        let stills = StillFrames::default();
        let (path, times, _) = opened(&ff, &cache, "video/h264-bframes.mkv").await;
        let token = CancellationToken::new();
        for exact in [false, true] {
            let jpeg = still_frame(&ff, &cache, &stills, &path, times[3], 160, exact, &token)
                .await
                .unwrap();
            assert!(jpeg.starts_with(&[0xFF, 0xD8]));
        }
        for (time, width) in [
            (0.0, MIN_WIDTH - 1),
            (0.0, MAX_WIDTH + 1),
            (f64::NAN, 160),
            (-1.0, 160),
        ] {
            let err = still_frame(&ff, &cache, &stills, &path, time, width, false, &token)
                .await
                .unwrap_err();
            assert_eq!(err.code, ErrorCode::InvalidArgument, "{time} {width}");
        }
        let err = still_frame(&ff, &cache, &stills, &path, 1e6, 160, false, &token)
            .await
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidSettings, "after the end");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_cancelled_still_frame_request_waiting_for_a_slot_starts_nothing() {
        let Some(ff) = video_ffmpeg() else { return };
        let cache = MediaCache::default();
        let (path, _, _) = opened(&ff, &cache, "video/h264-bframes.mkv").await;
        let stills = StillFrames::default();
        // Every slot is taken.
        let _taken = stills
            .permits
            .acquire_many(STILL_FRAME_PROCESSES as u32)
            .await
            .unwrap();
        let token = CancellationToken::new();
        token.cancel();
        let err = still_frame(&ff, &cache, &stills, &path, 0.0, 160, false, &token)
            .await
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Cancelled);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_preview_copy_is_registered_and_discarded_by_id() {
        let Some(ff) = video_ffmpeg() else { return };
        let root = tempfile::tempdir().unwrap();
        let previews = PreviewCopies::new(Some(root.path().to_path_buf()));
        let cache = MediaCache::default();
        let mut last = 0.0;
        let (copy, file) = make_preview_copy(
            &ff,
            &cache,
            &previews,
            &fixture("video/h264-bframes.mkv"),
            &CancellationToken::new(),
            |f| last = f,
        )
        .await
        .unwrap();
        assert_eq!(last, 1.0);
        assert!(file.starts_with(previews.folder().unwrap()));
        assert_eq!(PathBuf::from(&copy.path), file);
        previews.discard(&copy.id).unwrap();
        assert!(!file.exists());
    }
}
