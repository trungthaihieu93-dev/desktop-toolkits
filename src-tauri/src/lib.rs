mod commands;
mod engine;
mod error;
mod jobs;
#[cfg(test)]
mod test_support;

use std::time::Duration;

use media_core::ffmpeg::{GRACEFUL_STOP, kill_running};
use tauri::{Manager, RunEvent};

use commands::media_cache::MediaCache;
use commands::media_converter::Encoders;
use commands::preview_copies::PreviewCopies;
use commands::video_splitter::StillFrames;
use engine::Engine;
use jobs::JobRegistry;

/// How long the app waits on exit for cancelled jobs to stop their FFmpeg processes. Longer than
/// the media core gives a process to finish after `q`, so a process that ignores `q` is killed by
/// its job, and the job ends, within the wait.
const EXIT_WAIT: Duration = Duration::from_secs(5);
const _: () = assert!(EXIT_WAIT.as_millis() > GRACEFUL_STOP.as_millis());

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // End-to-end test builds only (`--features e2e`): WebDriver server and IPC mocking.
    #[cfg(feature = "e2e")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init());
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Engine::default())
        .manage(JobRegistry::default())
        .manage(MediaCache::default())
        .manage(Encoders::default())
        .manage(StillFrames::default())
        .setup(|app| {
            let root = app.path().app_cache_dir().ok().map(|d| d.join("previews"));
            let previews = PreviewCopies::new(root);
            // Preview copies left by instances that have ended; running instances keep theirs.
            previews.sweep();
            app.manage(previews);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::engine_status,
            commands::cancel_job,
            commands::probe_media,
            commands::pick_output_folder,
            commands::mp3_splitter::probe_audio,
            commands::mp3_splitter::compute_peaks,
            commands::mp3_splitter::detect_silence,
            commands::mp3_splitter::generate_markers,
            commands::mp3_splitter::build_split_plan,
            commands::mp3_splitter::execute_split,
            commands::video_splitter::frame_table,
            commands::video_splitter::frame_jpeg,
            commands::video_splitter::build_video_split_plan,
            commands::video_splitter::execute_video_split,
            commands::video_splitter::create_preview_copy,
            commands::video_splitter::discard_preview_copy,
            commands::media_converter::encoder_support,
            commands::media_converter::plan_conversion,
            commands::media_converter::execute_conversion,
        ])
        .build(tauri::generate_context!());

    let app = match app {
        Ok(app) => app,
        Err(error) => {
            eprintln!("Desktop Toolkits failed to start: {error}");
            std::process::exit(1);
        }
    };
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            let previews = handle.try_state::<PreviewCopies>();
            shut_down(&handle.state::<JobRegistry>(), previews.as_deref(), || {
                kill_running();
            });
        }
    });
}

/// No job and no FFmpeg process may outlive the app, and no preview copy either. Cancels every
/// job (jobs that start from now on start cancelled), waits up to [`EXIT_WAIT`] for them to stop
/// their processes, then calls `kill_leftovers` for anything still running, because the app exits
/// without running the destructors that would kill it. Preview copies are deleted last, when
/// nothing writes them any more. Returns whether every job stopped within the wait.
fn shut_down(
    jobs: &JobRegistry,
    previews: Option<&PreviewCopies>,
    kill_leftovers: impl FnOnce(),
) -> bool {
    jobs.close();
    let stopped = jobs.wait_until_idle(EXIT_WAIT);
    kill_leftovers();
    if let Some(previews) = previews {
        previews.remove_all();
    }
    stopped
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    use media_core::{
        AudioFormat, AudioStream, CancellationToken, Container, ConversionRequest, Ffmpeg,
        MediaError, MediaInfo, Quality, Tags, Target, execute_conversion, plan_conversion,
    };

    use super::*;
    use crate::test_support::{Stub, stub};

    fn wav_info(path: &Path) -> MediaInfo {
        MediaInfo {
            path: path.to_path_buf(),
            container: Container::Wav,
            demuxer: "wav".into(),
            duration_secs: Some(10.0),
            bitrate_kbps: None,
            video: None,
            audio: vec![AudioStream {
                index: 0,
                codec: "pcm_s16le".into(),
                sample_rate: Some(44_100),
                channel_layout: Some("stereo".into()),
            }],
            other_stream_count: 0,
            tags: Tags::default(),
            has_cover_art: false,
            cover_art_stream: None,
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn exit_stops_a_process_that_ignores_q_then_deletes_preview_copies() {
        let dir = tempfile::tempdir().unwrap();
        // An engine that never ends and never reads `q`, writing a conversion.
        let ff = Ffmpeg::new(stub(dir.path(), "engine", Stub::Hang));
        let input = dir.path().join("input.wav");
        std::fs::write(&input, b"RIFF").unwrap();
        let plan = plan_conversion(
            &wav_info(&input),
            None,
            &ConversionRequest {
                target: Target::Audio {
                    format: AudioFormat::Flac,
                    quality: Quality::Balanced,
                },
                output_dir: dir.path().to_path_buf(),
                file_stem: String::new(),
            },
        )
        .unwrap();
        let jobs = Arc::new(JobRegistry::default());
        let conversion = {
            let jobs = jobs.clone();
            tokio::spawn(async move {
                let job = jobs.start("convert-1").unwrap();
                execute_conversion(&ff, &plan, false, &job.token, |_| {}).await
            })
        };
        while jobs.running() == 0 {
            tokio::task::yield_now().await;
        }
        let previews = Arc::new(PreviewCopies::new(Some(dir.path().join("previews"))));
        let copy: PathBuf = previews.folder().unwrap().join("preview.webm");
        std::fs::write(&copy, b"webm").unwrap();

        let (stopped, killed_after_jobs, copy_kept_until_kill) = {
            let jobs = jobs.clone();
            let previews = previews.clone();
            let copy = copy.clone();
            tokio::task::spawn_blocking(move || {
                let after_jobs = AtomicBool::new(false);
                let kept = AtomicBool::new(false);
                let stopped = shut_down(&jobs, Some(&previews), || {
                    after_jobs.store(jobs.running() == 0, Ordering::SeqCst);
                    kept.store(copy.exists(), Ordering::SeqCst);
                });
                (stopped, after_jobs.into_inner(), kept.into_inner())
            })
            .await
            .unwrap()
        };
        assert!(stopped, "the job ended within the exit wait");
        assert!(killed_after_jobs);
        assert!(copy_kept_until_kill);
        assert!(!copy.exists());
        assert!(matches!(
            conversion.await.unwrap(),
            Err(MediaError::Cancelled)
        ));
        // Nothing partial is left in the output folder.
        let left: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".part") || n.ends_with(".flac"))
            .collect();
        assert!(left.is_empty(), "{left:?}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn jobs_that_start_during_exit_start_cancelled() {
        let jobs = JobRegistry::default();
        assert!(shut_down(&jobs, None, || {}));
        let token: CancellationToken = jobs.start("peaks-1").unwrap().token.clone();
        assert!(token.is_cancelled());
    }
}
