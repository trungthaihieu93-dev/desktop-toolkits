# Phase 6 report: engines and commands

Date: 2026-12-16. Branch `video-tools`. Status: completed.

## What was built

- **Two engines, checked independently.** `src-tauri/src/engine.rs` has `EngineKind { Audio, Video }`
  (`dtk-ffmpeg`, `dtk-ffmpeg-video`), one `OnceCell` each and a 10 s start-up limit.
  `engine_status(kind)` reports `missingLibrary` when the loader names a missing system library.
  `Engine::ffmpeg(kind)` returns `engineDependencyMissing` or `engineUnavailable`. The tests use
  stub engines (`.cmd` on Windows, `sh` elsewhere) that are missing, exit 127 with the libva
  loader message, or hang. In each case the audio engine stays available, and it answers while
  the video check is still running.
- **Registry and shell.** `engine: "audio" | "video" | null` replaces `needsEngine`. The registry
  gains `video-splitter` (Film) and `media-converter` (ArrowRightLeft), each with a placeholder
  page. `useEngineStatus` keeps one state per engine. The catalogue, sidebar and tool view gate
  each tool on its own engine, with the design's texts. A missing system library names the library
  and drops the reinstall advice.
- **Shared commands.**
  - `probe_media` allows the probed file on the asset scope.
  - `compute_peaks` and `detect_silence` take an optional `audioStream`. Without it the MP3 path
    is unchanged.
  - `MediaCache` replaces `AudioCache`. It is keyed by path and kind, checks the fingerprint,
    stores frame tables, and evicts the least recently used files with frame tables counted by
    size.
- **Video splitter commands.**
  - `frame_table` is a job with progress. It fills the cache and returns the table as binary
    `ipc::Response`.
  - `frame_jpeg` is a job behind a 3-permit semaphore, with width and time validated, and returns
    JPEG bytes.
  - `build_video_split_plan` and `execute_video_split` read the cached table. They return
    `frameTableNotReady` when it is missing, and `encoderUnavailable` when a precise cut needs a
    choice.
  - `create_preview_copy` and `discard_preview_copy` use opaque ids.
- **Converter commands.**
  - `encoder_support { recheck }` runs one probe at a time. It keeps only settled reports and does
    not probe while an operating-system encoder is in use.
  - `plan_conversion`, and `execute_conversion`, which takes a confirmed overwrite by name and
    returns `sizeBytes`.
- **Preview copies.** `commands/preview_copies.rs` writes to `app_cache_dir()/previews/<pid>-<start>/`
  and holds a `.lock` (`File::try_lock`). Deletion first checks canonical containment. The
  start-up sweep removes only folders whose lock is free. Exit removes this app's folder.
- **Process lifetime.**
  - Every probe, plan and encoder check runs as an internal job.
  - `JobRegistry::close` cancels running jobs and makes new ones start cancelled.
  - `EXIT_WAIT` is 5 s. A compile-time assert keeps it above `GRACEFUL_STOP`.
  - After the wait the app kills any process still running, then deletes preview copies.
  - A test runs a conversion on a stub that ignores `q` and shows it ends within the wait.
- **Typed IPC.**
  - New types and wrappers in `src/lib/ipc/`, including `decodeFrameTable`. The frame table
    becomes a `Float64Array` and a `Uint32Array`, and stills come back as JPEG `Blob`s.
  - Messages for `engineDependencyMissing`, `encoderUnavailable` and `frameTableNotReady`.
- **Docs.** The engine, commands, jobs, frame table, encoders and preview-copy sections of
  `docs/architecture.md`, plus `MEDIA_CORE_FFMPEG_VIDEO` in `docs/development.md`.

## Deviations and their reasons

- **Media-core addition.** `crates/media-core/src/ffmpeg/runner.rs` now tracks the FFmpeg
  children it spawns and exports `ffmpeg::kill_running` and `ffmpeg::GRACEFUL_STOP` (now `pub`).
  The app never holds the child handles, and Tauri exits without running destructors, so this was
  the only way to kill leftovers at exit. It comes with a unit test and its own integration test
  binary, `tests/process_exit.rs`, so killing every tracked process cannot touch other tests.
- **Engine check is not a job.** It runs before the registry matters, is limited to 10 s, and is
  covered by the kill at exit.
- **`generate_markers` is unchanged.** It only takes a duration. The video UI maps its seconds to
  frames.
- **`externalBin` does not list the video sidecar yet.** It is not published, and `tauri-build`
  would fail without the file. The phase file notes that phase 3's last step adds it.
- **MP3 command tests.** Only `AudioCache` became `MediaCache`, and `cache.info` takes a
  cancellation token. The assertions are unchanged.
- **`.prettierignore`.** `pnpm format:check` already failed before this phase: Prettier parsed the
  binary MPEG-TS fixtures (`*.ts`) as TypeScript. The fixture folder is now ignored.
- **OpenSpec task 4.2 is left open.** Its shell-gating half is done. The video engine's About
  credits belong to phase 10.

## Test results (Windows, local)

| Check               | Result                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm rust:test`    | pass: app crate 65 tests, media-core 109 unit tests plus every integration binary, both engine variables set |
| `pnpm rust:lint`    | pass                                                                                          |
| `pnpm rust:fmt`     | pass                                                                                          |
| `pnpm test`         | pass: 12 files                                                                                |
| `pnpm typecheck`    | pass                                                                                          |
| `pnpm lint`         | pass                                                                                          |
| `pnpm format:check` | pass                                                                                          |
| `pnpm spec:validate`| pass                                                                                          |

Not run: the E2E suite. Phase 9 owns it, and it needs the published video sidecar to exercise the
video tools.

## Open questions

- The Unix stub scripts in the engine and exit tests first run in CI. On Linux, writing a script
  and running it at once can rarely fail with "text file busy" under parallel tests. Watch for
  that in the first CI run.
