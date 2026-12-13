mod commands;
mod engine;
mod error;
mod jobs;

use std::time::Duration;

use tauri::{Manager, RunEvent};

use commands::mp3_splitter::AudioCache;
use engine::Engine;
use jobs::JobRegistry;

/// How long the app waits on exit for cancelled jobs to stop their FFmpeg processes.
const EXIT_WAIT: Duration = Duration::from_secs(3);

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
        .manage(AudioCache::default())
        .invoke_handler(tauri::generate_handler![
            commands::engine_status,
            commands::cancel_job,
            commands::mp3_splitter::probe_audio,
            commands::mp3_splitter::compute_peaks,
            commands::mp3_splitter::detect_silence,
            commands::mp3_splitter::generate_markers,
            commands::mp3_splitter::build_split_plan,
            commands::mp3_splitter::execute_split,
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
            // No job may outlive the app: cancel them all and wait for their processes to end.
            // Child processes are also killed when dropped, as a backstop.
            let jobs = handle.state::<JobRegistry>();
            jobs.cancel_all();
            jobs.wait_until_idle(EXIT_WAIT);
        }
    });
}
