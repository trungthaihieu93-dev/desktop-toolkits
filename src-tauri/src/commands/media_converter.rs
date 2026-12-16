//! Commands for the media converter, and the encoder-support state the video splitter's precise
//! cut shares with it.

use std::future::Future;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard};

use media_core::{
    Availability, CancellationToken, ConversionPlan, ConversionRequest, EncoderSupport, Ffmpeg,
    Target, VideoEncoder, execute_conversion as media_execute, plan_conversion as media_plan,
    probe_encoders,
};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use super::media_cache::MediaCache;
use super::{existing_dir, existing_file};
use crate::engine::{Engine, EngineKind};
use crate::error::{AppError, ErrorCode};
use crate::jobs::JobRegistry;

/// Longest output name the converter accepts, in bytes, before the extension.
const MAX_STEM_BYTES: usize = 200;

// ---------------------------------------------------------------------------------------------
// Encoder support

/// What this computer's operating-system encoders can do, probed at most one at a time.
///
/// - A report whose every result is settled (available or unavailable) is kept for the session;
///   one with an inconclusive result is probed again on the next request.
/// - `recheck` probes again whatever is kept, for a "Check again" action.
/// - No probe starts while a job is encoding with an operating-system encoder, since the trial
///   would compete with it for the device and report it busy.
#[derive(Default)]
pub struct Encoders {
    /// The latest report, settled or not: plans read it.
    latest: Mutex<Option<EncoderSupport>>,
    /// Held while a probe runs.
    probing: tokio::sync::Mutex<()>,
    /// Jobs encoding with an operating-system encoder right now.
    in_use: AtomicUsize,
}

/// Marks an operating-system encoder as in use while it lives.
pub struct EncoderUse<'a>(Option<&'a AtomicUsize>);

impl Drop for EncoderUse<'_> {
    fn drop(&mut self) {
        if let Some(count) = self.0 {
            count.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

impl Encoders {
    fn lock(&self) -> MutexGuard<'_, Option<EncoderSupport>> {
        self.latest.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The latest report, for planning. Plans read only the encoder the user chose from it.
    pub fn latest(&self) -> Option<EncoderSupport> {
        self.lock().clone()
    }

    fn settled(&self) -> Option<EncoderSupport> {
        self.lock().clone().filter(EncoderSupport::is_settled)
    }

    /// The report, probing with `probe` unless a settled one is kept and `recheck` is false.
    pub async fn support<F, Fut>(&self, recheck: bool, probe: F) -> Result<EncoderSupport, AppError>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = media_core::Result<EncoderSupport>>,
    {
        if !recheck && let Some(kept) = self.settled() {
            return Ok(kept);
        }
        let _probing = self.probing.lock().await;
        // A probe that finished while this request waited may have settled everything.
        if !recheck && let Some(kept) = self.settled() {
            return Ok(kept);
        }
        if self.in_use.load(Ordering::SeqCst) > 0 {
            return Ok(self.settled().unwrap_or_else(busy));
        }
        let support = probe().await?;
        *self.lock() = Some(support.clone());
        Ok(support)
    }

    /// Marks the encoder of a job as in use if it is an operating-system encoder.
    pub fn using(&self, encoder: Option<&VideoEncoder>) -> EncoderUse<'_> {
        match encoder {
            Some(VideoEncoder::Os { .. }) => {
                self.in_use.fetch_add(1, Ordering::SeqCst);
                EncoderUse(Some(&self.in_use))
            }
            _ => EncoderUse(None),
        }
    }
}

/// The report while a job is using an encoder: inconclusive, so the user can check again later.
fn busy() -> EncoderSupport {
    let unknown = || Availability::Unknown {
        reason: "A job is using the video encoder; check again when it has finished".into(),
    };
    EncoderSupport {
        h264: unknown(),
        hevc: unknown(),
    }
}

/// Which H.264 and HEVC encoders work on this computer. `recheck` probes again.
#[tauri::command]
pub async fn encoder_support(
    engine: State<'_, Engine>,
    encoders: State<'_, Encoders>,
    jobs: State<'_, JobRegistry>,
    recheck: bool,
) -> Result<EncoderSupport, AppError> {
    let job = jobs.start_internal();
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    encoders
        .support(recheck, || probe_encoders(&ff, &job.token))
        .await
}

// ---------------------------------------------------------------------------------------------
// Plan and convert

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertPlanRequest {
    pub path: String,
    pub target: Target,
    pub output_dir: String,
    /// The output name without its extension; empty for the default.
    #[serde(default)]
    pub file_stem: String,
}

/// Checks the request against the file and this computer's encoders, and names the output.
pub async fn conversion_plan(
    ff: &Ffmpeg,
    cache: &MediaCache,
    encoders: &Encoders,
    request: &ConvertPlanRequest,
    cancel: &CancellationToken,
) -> Result<ConversionPlan, AppError> {
    let input = existing_file(&request.path)?;
    let output_dir = existing_dir(&request.output_dir)?;
    if request.file_stem.len() > MAX_STEM_BYTES {
        return Err(AppError::invalid_argument("the file name is too long"));
    }
    let (info, _) = cache.media_info(ff, &input, cancel).await?;
    Ok(media_plan(
        &info,
        encoders.latest().as_ref(),
        &ConversionRequest {
            target: request.target.clone(),
            output_dir,
            file_stem: request.file_stem.clone(),
        },
    )?)
}

#[tauri::command]
pub async fn plan_conversion(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    encoders: State<'_, Encoders>,
    jobs: State<'_, JobRegistry>,
    request: ConvertPlanRequest,
) -> Result<ConversionPlan, AppError> {
    let job = jobs.start_internal();
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    conversion_plan(&ff, &cache, &encoders, &request, &job.token).await
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertRequest {
    #[serde(flatten)]
    pub plan: ConvertPlanRequest,
    /// The existing file name the user agreed to replace, if any.
    #[serde(default)]
    pub confirmed_overwrite: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ConversionStatus {
    Completed,
    Cancelled,
    Failed,
    /// Nothing was written: the output exists and its replacement was not confirmed.
    Conflict,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionResult {
    pub status: ConversionStatus,
    /// The written file.
    pub output: Option<String>,
    pub size_bytes: Option<u64>,
    /// The written file's duration, read back from it.
    pub duration_secs: Option<f64>,
    /// The output's file name when it already exists.
    pub conflict: Option<String>,
    pub error: Option<AppError>,
}

impl ConversionResult {
    fn ended(status: ConversionStatus, error: Option<AppError>) -> Self {
        Self {
            status,
            output: None,
            size_bytes: None,
            duration_secs: None,
            conflict: None,
            error,
        }
    }
}

/// Plans the conversion again in Rust (never trusting a plan from the webview) and runs it. An
/// existing output is replaced only if the user confirmed its name.
pub async fn run_conversion(
    ff: &Ffmpeg,
    cache: &MediaCache,
    encoders: &Encoders,
    token: &CancellationToken,
    request: &ConvertRequest,
    on_progress: impl FnMut(f64),
) -> Result<ConversionResult, AppError> {
    let plan = conversion_plan(ff, cache, encoders, &request.plan, token).await?;
    if let Some(reason) = &plan.unavailable {
        return Err(AppError::new(ErrorCode::EncoderUnavailable, reason.clone()));
    }
    let confirmed = request.confirmed_overwrite.as_deref() == Some(plan.file_name.as_str());
    if plan.conflict && !confirmed {
        return Ok(ConversionResult {
            conflict: Some(plan.file_name.clone()),
            ..ConversionResult::ended(ConversionStatus::Conflict, None)
        });
    }
    let _encoder = encoders.using(plan.video_encoder.as_ref());
    match media_execute(ff, &plan, plan.conflict && confirmed, token, on_progress).await {
        Ok(output) => {
            // The file is written; a failed read-back only leaves its duration unknown.
            let duration_secs = cache
                .media_info(ff, &output, token)
                .await
                .ok()
                .and_then(|(info, _)| info.duration_secs);
            Ok(ConversionResult {
                size_bytes: std::fs::metadata(&output).map(|m| m.len()).ok(),
                duration_secs,
                output: Some(output.display().to_string()),
                ..ConversionResult::ended(ConversionStatus::Completed, None)
            })
        }
        Err(media_core::MediaError::Cancelled) => {
            Ok(ConversionResult::ended(ConversionStatus::Cancelled, None))
        }
        Err(e) => Ok(ConversionResult::ended(
            ConversionStatus::Failed,
            Some(AppError::from(e)),
        )),
    }
}

#[tauri::command]
pub async fn execute_conversion(
    engine: State<'_, Engine>,
    cache: State<'_, MediaCache>,
    encoders: State<'_, Encoders>,
    jobs: State<'_, JobRegistry>,
    job_id: String,
    request: ConvertRequest,
    on_progress: Channel<f64>,
) -> Result<ConversionResult, AppError> {
    let job = jobs.start(&job_id)?;
    let ff = engine.ffmpeg(EngineKind::Video).await?;
    run_conversion(&ff, &cache, &encoders, &job.token, &request, |fraction| {
        // A closed channel only means the window went away; the conversion carries on.
        let _ = on_progress.send(fraction);
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{fixture, video_ffmpeg};
    use media_core::{AudioFormat, Container, Framework, OsEncoder, Quality, VideoCodec};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::AtomicUsize;

    fn os_encoder() -> OsEncoder {
        OsEncoder {
            codec: VideoCodec::H264,
            ffmpeg_name: "h264_mf".into(),
            framework: Framework::MediaFoundation { hardware: true },
        }
    }

    fn available() -> Availability {
        Availability::Available {
            encoder: os_encoder(),
        }
    }

    fn report(h264: Availability, hevc: Availability) -> EncoderSupport {
        EncoderSupport { h264, hevc }
    }

    fn unavailable() -> Availability {
        Availability::Unavailable {
            reason: "no encoder".into(),
        }
    }

    fn unknown() -> Availability {
        Availability::Unknown {
            reason: "busy".into(),
        }
    }

    /// A probe that counts its runs and answers `answer`.
    fn probe<'a>(
        runs: &'a AtomicUsize,
        answer: EncoderSupport,
    ) -> impl FnOnce() -> std::future::Ready<media_core::Result<EncoderSupport>> + 'a {
        move || {
            runs.fetch_add(1, Ordering::SeqCst);
            std::future::ready(Ok(answer))
        }
    }

    #[tokio::test]
    async fn a_settled_report_is_kept_and_rechecked_only_on_request() {
        let encoders = Encoders::default();
        let runs = AtomicUsize::new(0);
        let settled = report(available(), unavailable());
        let first = encoders
            .support(false, probe(&runs, settled.clone()))
            .await
            .unwrap();
        assert_eq!(first, settled);
        encoders
            .support(false, probe(&runs, report(unknown(), unknown())))
            .await
            .unwrap();
        assert_eq!(runs.load(Ordering::SeqCst), 1, "kept for the session");

        let rechecked = encoders
            .support(true, probe(&runs, report(unavailable(), unavailable())))
            .await
            .unwrap();
        assert_eq!(runs.load(Ordering::SeqCst), 2);
        assert_eq!(rechecked.h264, unavailable());
    }

    #[tokio::test]
    async fn an_inconclusive_report_is_probed_again() {
        let encoders = Encoders::default();
        let runs = AtomicUsize::new(0);
        let first = encoders
            .support(false, probe(&runs, report(available(), unknown())))
            .await
            .unwrap();
        assert_eq!(first.hevc, unknown());
        assert_eq!(
            encoders.latest(),
            Some(first),
            "plans can still use the H.264 result"
        );
        encoders
            .support(false, probe(&runs, report(available(), unavailable())))
            .await
            .unwrap();
        assert_eq!(runs.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn probes_run_one_at_a_time() {
        let encoders = Encoders::default();
        let running = AtomicUsize::new(0);
        let most = AtomicUsize::new(0);
        let trial = || async {
            let now = running.fetch_add(1, Ordering::SeqCst) + 1;
            most.fetch_max(now, Ordering::SeqCst);
            tokio::task::yield_now().await;
            running.fetch_sub(1, Ordering::SeqCst);
            Ok(report(unknown(), unknown()))
        };
        let (a, b) = tokio::join!(
            encoders.support(false, trial),
            encoders.support(false, trial)
        );
        assert!(a.is_ok() && b.is_ok());
        assert_eq!(most.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn no_probe_starts_while_a_job_uses_an_os_encoder() {
        let encoders = Encoders::default();
        let runs = AtomicUsize::new(0);
        let os = VideoEncoder::Os {
            encoder: os_encoder(),
        };
        {
            let _vp9 = encoders.using(Some(&VideoEncoder::Vp9));
            assert_eq!(encoders.in_use.load(Ordering::SeqCst), 0);
        }
        let job = encoders.using(Some(&os));
        let during = encoders
            .support(true, probe(&runs, report(available(), available())))
            .await
            .unwrap();
        assert_eq!(runs.load(Ordering::SeqCst), 0);
        assert!(matches!(during.h264, Availability::Unknown { .. }));
        drop(job);
        encoders
            .support(true, probe(&runs, report(available(), available())))
            .await
            .unwrap();
        assert_eq!(runs.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn requests_and_reports_use_the_frontend_shapes() {
        let request: ConvertRequest = serde_json::from_value(serde_json::json!({
            "path": "/v.mkv",
            "target": {
                "kind": "video",
                "format": "webm",
                "codec": "vp9",
                "resolution": "p720",
                "quality": "small"
            },
            "outputDir": "/out",
            "fileStem": "clip",
            "confirmedOverwrite": null
        }))
        .unwrap();
        assert_eq!(request.plan.file_stem, "clip");
        assert!(matches!(
            request.plan.target,
            Target::Video {
                codec: VideoCodec::Vp9,
                ..
            }
        ));
        let support = serde_json::to_value(report(available(), unknown())).unwrap();
        assert_eq!(
            support,
            serde_json::json!({
                "h264": {
                    "state": "available",
                    "encoder": {
                        "codec": "h264",
                        "ffmpegName": "h264_mf",
                        "framework": { "kind": "mediaFoundation", "hardware": true }
                    }
                },
                "hevc": { "state": "unknown", "reason": "busy" }
            })
        );
        let result =
            serde_json::to_value(ConversionResult::ended(ConversionStatus::Conflict, None))
                .unwrap();
        assert_eq!(result["status"], "conflict");
        assert!(result["sizeBytes"].is_null());
        assert!(result["durationSecs"].is_null());
    }

    fn convert_request(input: &Path, out: &Path, target: Target, stem: &str) -> ConvertRequest {
        ConvertRequest {
            plan: ConvertPlanRequest {
                path: input.display().to_string(),
                target,
                output_dir: out.display().to_string(),
                file_stem: stem.into(),
            },
            confirmed_overwrite: None,
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn plans_refuse_bad_arguments() {
        let Some(ff) = video_ffmpeg() else { return };
        let dir = tempfile::tempdir().unwrap();
        let input = fixture("video/h264-bframes.mkv");
        let cache = MediaCache::default();
        let encoders = Encoders::default();
        let token = CancellationToken::new();
        let audio = Target::Audio {
            format: AudioFormat::Wav,
            quality: Quality::Balanced,
        };
        let mut request = convert_request(&input, dir.path(), audio.clone(), "");
        request.plan.path = "relative.mkv".into();
        let err = conversion_plan(&ff, &cache, &encoders, &request.plan, &token).await;
        assert_eq!(err.unwrap_err().code, ErrorCode::InvalidArgument);

        let mut request = convert_request(&input, dir.path(), audio, "");
        request.plan.file_stem = "x".repeat(MAX_STEM_BYTES + 1);
        let err = conversion_plan(&ff, &cache, &encoders, &request.plan, &token).await;
        assert_eq!(err.unwrap_err().code, ErrorCode::InvalidArgument);

        let remux_to_itself = convert_request(
            &input,
            dir.path(),
            Target::Remux {
                container: Container::Mkv,
            },
            "",
        );
        let err = conversion_plan(&ff, &cache, &encoders, &remux_to_itself.plan, &token).await;
        assert_eq!(err.unwrap_err().code, ErrorCode::InvalidSettings);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn converts_after_a_confirmed_replacement_only() {
        let Some(ff) = video_ffmpeg() else { return };
        let dir = tempfile::tempdir().unwrap();
        let input = fixture("video/h264-bframes.mkv");
        let cache = MediaCache::default();
        let encoders = Encoders::default();
        let token = CancellationToken::new();
        std::fs::write(dir.path().join("sound.wav"), b"keep me").unwrap();
        let target = Target::Audio {
            format: AudioFormat::Wav,
            quality: Quality::Balanced,
        };
        let mut request = convert_request(&input, dir.path(), target, "sound");

        let result = run_conversion(&ff, &cache, &encoders, &token, &request, |_| {})
            .await
            .unwrap();
        assert_eq!(result.status, ConversionStatus::Conflict);
        assert_eq!(result.conflict.as_deref(), Some("sound.wav"));
        assert_eq!(
            std::fs::read(dir.path().join("sound.wav")).unwrap(),
            b"keep me"
        );

        request.confirmed_overwrite = Some("sound.wav".into());
        let mut progress = Vec::new();
        let result = run_conversion(&ff, &cache, &encoders, &token, &request, |f| {
            progress.push(f)
        })
        .await
        .unwrap();
        assert_eq!(result.status, ConversionStatus::Completed, "{result:?}");
        let output = PathBuf::from(result.output.as_deref().unwrap());
        assert_eq!(output, dir.path().join("sound.wav"));
        assert_eq!(
            result.size_bytes,
            Some(std::fs::metadata(&output).unwrap().len())
        );
        assert_ne!(std::fs::read(&output).unwrap(), b"keep me");
        assert_eq!(progress.last(), Some(&1.0));
        let (source, _) = cache.media_info(&ff, &input, &token).await.unwrap();
        let (expected, got) = (source.duration_secs.unwrap(), result.duration_secs.unwrap());
        assert!((expected - got).abs() < 0.1, "{expected} vs {got}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_unchecked_os_encoder_is_reported_before_anything_runs() {
        let Some(ff) = video_ffmpeg() else { return };
        let dir = tempfile::tempdir().unwrap();
        let input = fixture("video/h264-bframes.mkv");
        let request = convert_request(
            &input,
            dir.path(),
            Target::Video {
                format: media_core::VideoFormat::Mp4,
                codec: VideoCodec::H264,
                resolution: media_core::Resolution::Source,
                quality: Quality::Balanced,
                audio: None,
            },
            "",
        );
        let err = run_conversion(
            &ff,
            &MediaCache::default(),
            &Encoders::default(),
            &CancellationToken::new(),
            &request,
            |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::EncoderUnavailable);
        assert!(std::fs::read_dir(dir.path()).unwrap().next().is_none());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn encoder_support_reports_both_codecs() {
        let Some(ff) = video_ffmpeg() else { return };
        let encoders = Encoders::default();
        let token = CancellationToken::new();
        let support = encoders
            .support(false, || probe_encoders(&ff, &token))
            .await
            .unwrap();
        // Whatever this computer has, each codec gets an answer with a reason or an encoder.
        for availability in [&support.h264, &support.hevc] {
            match availability {
                Availability::Available { encoder } => assert!(!encoder.ffmpeg_name.is_empty()),
                Availability::Unavailable { reason } | Availability::Unknown { reason } => {
                    assert!(!reason.is_empty())
                }
            }
        }
    }
}
