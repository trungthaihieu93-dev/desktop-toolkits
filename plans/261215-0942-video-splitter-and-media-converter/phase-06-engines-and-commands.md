---
phase: 6
title: "Phase 6: Engines and commands"
status: completed
priority: P1
effort: "4d"
dependencies: [4, 5]
---

# Phase 6: Engines and commands

<!-- Updated: Red Team 2026-12-15 - independent engine checks with every consumer listed, generalised commands instead of duplicates, frame table cached in Rust, bounded preview requests, safe preview copies, process lifetime at exit -->

## Overview

Teach the app about the second engine. Expose the video splitter and the converter through thin
Tauri commands, generalising the existing commands where they apply. Add typed frontend wrappers.

## Context

- **Current engine handling.**
  - `src-tauri/src/engine.rs` resolves one sidecar through one `OnceCell` with no time limit
    (lines 24-45 and 64-69).
  - The frontend reads one status through `src/app/use-engine-status.ts:10-29`.
  - The shell blocks a tool when `tool.needsEngine` is set and that one status is not "available"
    (`tool-view.tsx:19`).
- **Who consumes the engine status.** The Contract Verifier found about 20 sites in 9 files:
  - `use-engine-status.ts`;
  - `app-shell.tsx:13,22,27,29`;
  - `engine-error.tsx:138-142`, which tells the user to "Reinstall the app";
  - `sidebar.tsx:43`, `tool-catalogue.tsx:39` and `tool-view.tsx:19`;
  - `src/lib/ipc/{types.ts:26,commands.ts:40}`;
  - the shared mocks in `src/test/tauri.ts:19,24`;
  - `App.test.tsx:8`, `about-dialog.test.tsx:14` and `app-shell.test.tsx` (9 mocks).

  In Rust, `Engine::ffmpeg()` is called at `mp3_splitter.rs:115,141,175,279,367`. The status is also
  described in `docs/architecture.md:44` and in the app-shell spec.
- **Existing commands.**
  - `compute_peaks`, `detect_silence` and `generate_markers` are registered from `mp3_splitter`
    (`lib.rs:34-37`).
  - They are tied to `AudioCache`/`AudioInfo` and the MP3 frame duration (`mp3_splitter.rs:128-131,165-178`).
  - `.principles/architecture.md` allows one command module per tool.
- **Process lifetime.**
  - `EXIT_WAIT` and `GRACEFUL_STOP` are both 3 s (`lib.rs:15`, `runner.rs:13`).
  - Tauri exits with `std::process::exit`, so `kill_on_drop` does not run at exit.
  - Only processes registered as jobs are cancelled.
- **Extension trace.** The second engine is a real second case.
  - The stable contract: a tool declares the engine it needs, and the shell blocks it with a reason.
  - What changes: `needsEngine: boolean` becomes `engine: "audio" | "video" | null`, and each engine
    gets its own status.
  - A third engine would add one value and one status entry.

## Requirements

- **Engines are checked independently.**
  - Each `EngineKind { Audio, Video }` has its own `OnceCell` and a start-up timeout of 10 s.
  - `engine_status(kind)` resolves one kind. A slow or hung video check never delays the audio engine.
  - `Engine::ffmpeg(kind)` takes the kind, and the MP3 call sites pass `Audio`.
  - A sidecar that cannot start because a shared library is missing reports unavailable with a
    reason: "The video engine needs the system library libva". `EngineError` shows that reason and
    drops the reinstall advice for this case.
  - The app-shell spec's "suggest reinstalling" scenario is changed in phase 1 to match.
- **Registry and shell.**
  - Registry entries `video-splitter` and `media-converter` use category multimedia,
    `engine: "video"`, and lucide icons.
  - `use-engine-status.ts` keeps one state per engine, and `app-shell.tsx` passes each tool the
    status of its own engine.
  - The MP3 splitter keeps working while the video engine is checking, missing or broken.
- **Commands are generalised, not duplicated.**
  - **One `probe_media`** for both tools. It allows the file on the asset scope, as `probe_audio`
    does, and returns the media info.
  - `probe_audio` stays for the MP3 splitter.
  - The existing `compute_peaks`, `detect_silence` and `generate_markers` accept any probed media:
    they look up `MediaCache`, choose the audio stream, and pass the forced format. The MP3
    behaviour is unchanged.
  - The new commands in `commands/video_splitter.rs` are `frame_table`, `frame_jpeg`,
    `build_video_split_plan` and `execute_video_split`.
  - The new commands in `commands/media_converter.rs` are `encoder_support`, `plan_conversion` and
    `execute_conversion`.
- **The frame table is owned by Rust.**
  - `MediaCache` is keyed by (path, fingerprint, kind) and stores the audio info, the media info and
    the `FrameTable`.
  - The `frame_table` job fills it, and its result is sent once to the webview as
    `tauri::ipc::Response` bytes: the raw pts array and the keyframe indices.
  - Plan and execute read the table from the cache. If it is missing, they return a typed "frame
    table not ready" error. They never recompute it and never accept frame times from the webview.
  - Eviction counts the table size, so the cache is never cleared all at once.
- **`frame_jpeg` is bounded.**
  - It takes a `job_id` and goes through `JobRegistry`, so the frontend can cancel stale requests.
  - A Rust semaphore allows at most 3 preview processes at once.
  - `width` and `t` are validated as in phase 4.
  - It returns `tauri::ipc::Response` JPEG bytes.
- **Encoder support.**
  - `encoder_support` runs at most one probe at a time, and caches only `Available` and
    `Unavailable` results. `Unknown` results are probed again on the next request.
  - `encoder_support { recheck: true }` backs a "Check again" action.
  - No probe starts while a job is using a hardware encoder.
  - Planning depends only on the encoder that was chosen.
- **Preview copies.**
  - `create_preview_copy` writes into `app_cache_dir()/previews/<pid>-<start>/`, holding a lock file
    there.
  - It returns an **opaque id** recorded in a Rust-side session map, and allows the file on the asset scope.
  - `discard_preview_copy(id)` deletes only a file in that map, after checking the canonical path is
    inside this process's folder.
  - At start-up, the app sweeps only folders whose lock is free, meaning the owning process has ended.
  - Copies are deleted on exit, after their job has stopped.
- **Process lifetime at exit.**
  - Every FFmpeg spawn is registered with `JobRegistry`, including probes, `frame_jpeg` and preview copies.
  - `EXIT_WAIT` becomes longer than `GRACEFUL_STOP`.
  - After the wait, any registered process still alive is killed before the app exits.
  - A Windows Job Object is still not added (decision recorded in the first plan's red team, item 5).
- **Typed wrappers** go in `src/lib/ipc/{types,commands}.ts`, with tests. New error codes get
  messages: `engineDependencyMissing`, `encoderUnavailable`, `frameTableNotReady`, `diskFull` and
  `wouldOverwriteSource`.

## Files to Create / Modify

- Create: `src-tauri/src/commands/{video_splitter,media_converter,media_cache,preview_copies}.rs`
  - `media_cache` and `preview_copies` are shared state, not tool command modules.
- Modify, Rust:
  - `src-tauri/src/{engine.rs,error.rs,lib.rs,jobs.rs}`
  - `src-tauri/src/commands/{mod.rs,mp3_splitter.rs}`: `MediaCache`, generalised commands, and
    `ffmpeg(kind)` at lines 115, 141, 175, 279 and 367
- Modify, frontend:
  - `src/tools/registry.ts`
  - `src/app/{use-engine-status.ts,app-shell.tsx,engine-error.tsx,sidebar.tsx,tool-catalogue.tsx,tool-view.tsx}`
  - `src/lib/ipc/{types,commands,index}.ts`
  - Tests and mocks: `src/test/tauri.ts`, `src/App.test.tsx`, `src/app/about-dialog.test.tsx`,
    `src/app/app-shell.test.tsx`, `src/lib/ipc/commands.test.ts`
- Modify, docs: `docs/architecture.md` (engine section)
- Create: placeholder `src/tools/{video-splitter,media-converter}/index.ts`, filled in phases 7 and 8

## Implementation Steps

1. Make each engine check independent with its own timeout. Rust tests cover:
   - a missing video sidecar;
   - a stub video sidecar that exits 127;
   - a stub that sleeps past the timeout;
   - the audio engine staying available in all three cases.
2. Change the frontend engine state and shell gating, the mocks, and the app-shell tests:
   - the MP3 splitter is available while the video engine is checking or missing;
   - the video tools are blocked with the libva reason and without the reinstall text.
3. Generalise the cache and the existing peaks, silence and markers commands, and add `probe_media`.
   The MP3 command tests must stay unchanged.
4. Add the video splitter commands:
   - the frame table job filling the cache;
   - the binary IPC responses;
   - `frame_jpeg` with a job id and the semaphore;
   - the plan and execute commands reading the cached table.
5. Add the converter commands and the encoder-support rules.
6. Add the preview-copy lifecycle. Test opaque ids, refusing ids that are not in the map, refusing
   paths outside the process folder, sweeping only free locks, and deletion after the job stops.
7. Make every spawn registered, and change the exit sequence. Test with a stub that ignores `q`.
8. Add the typed wrappers and their tests. Update `docs/architecture.md`.

## Todo

- [x] Independent engine checks with timeouts; every consumer updated
- [x] Registry `engine` field and shell gating
- [x] `probe_media` and generalised peaks, silence and markers commands
- [x] Video splitter commands with the cached frame table and bounded `frame_jpeg`
- [x] Converter commands and encoder-support rules
- [x] Preview copies with opaque ids and per-process folders
- [x] All spawns registered; exit kills what is left
- [x] Typed IPC wrappers

## Verification

- `pnpm rust:test`, `pnpm rust:lint`, `pnpm test`, `pnpm typecheck`, `pnpm lint`.

## Success Criteria

- Both new tools are listed.
- With the video sidecar missing, broken or hanging, the video tools show the reason and the MP3
  splitter works.
- No command accepts a frame time or a path to delete from the webview.
- Every command has a test.

## Security Considerations

- Paths from the webview are validated in Rust, as today: the file must exist, the output folder must
  be writable, and names must be a single sanitised path component.
- The asset scope is widened only to files the user opened and to this process's preview copies.
- Thumbnails, frame tables and peaks travel over IPC as bytes or JSON, never as `blob:` or `data:`
  URLs, so the CSP is unchanged.
- Numeric inputs are range-checked, following `PEAK_COUNT_RANGE` (`mp3_splitter.rs:22`).

## Implementation notes (2026-12-16)

- **`externalBin` waits for the release.** `src-tauri/tauri.conf.json` still lists only
  `binaries/dtk-ffmpeg`: `tauri-build` fails when a listed sidecar file is missing, and the video
  sidecar is not published yet. The app resolves `dtk-ffmpeg-video` next to its executable like
  the audio one and reports it missing until then. Phase 3's last step adds it to `externalBin`
  after the `ffmpeg-video-9.1-N` release.
- **Error codes.** A missing system library has its own code, `engineDependencyMissing`, rather
  than `engineUnavailable` with detail, so the UI never shows reinstall advice for it.
  `engine_status` also returns `missingLibrary`. New codes `encoderUnavailable` (a plan that needs
  a choice or has no working encoder) and `frameTableNotReady` have messages; `diskFull`,
  `notMedia` and `wouldOverwriteSource` already had them.
- **Generalised commands.** `compute_peaks` and `detect_silence` take an optional `audioStream`
  (a position in `MediaInfo.audio`). Without it they read an MP3 through the audio engine exactly
  as before; with it they read that stream of a `probe_media` file through the video engine with
  the probed demuxer forced. `generate_markers` was already duration-only and needed no change;
  the video UI maps its seconds to frames with the frame table. `SplitResult` and the path
  helpers moved to `commands/mod.rs`, shared by both splitters.
- **Frame table bytes.** Little-endian `u32` frame count, `u32` keyframe count, `f64` times, `u32`
  keyframe indices; documented on `encode_frame_table` and decoded by `decodeFrameTable`.
- **Encoder support** keeps the latest report for planning but returns a kept report only when
  every result is settled. While a job encodes with an operating-system encoder, a request returns
  the settled report or an inconclusive one ("check again when it has finished") without probing.
- **Process lifetime.** Media-core gained a small addition: it tracks the FFmpeg children it has
  spawned and exports `ffmpeg::kill_running` and `ffmpeg::GRACEFUL_STOP`. Probes, plans and
  encoder checks run as internal jobs (`JobRegistry::start_internal`). On exit the registry closes
  (new jobs start cancelled), the app waits `EXIT_WAIT` = 5 s (checked at compile time to exceed
  `GRACEFUL_STOP`), kills what is left, then deletes preview copies. The engine check at start-up
  is not a job; it is bounded by its 10 s limit and the exit kill.
- **Preview copies** lock `previews/<pid>-<start>/.lock` with `File::try_lock`. The sweep skips
  folders without a lock file, since an instance may be creating one.
- **Shell.** Texts follow the app-shell delta in `.design/screens/video-splitter.md`: "Video engine
  unavailable", "Unavailable: needs libva.so.2", "Checking the video engine…", and "The MP3
  Splitter still works." for a missing library. The two video tools are placeholders that say they
  are not ready; phases 7 and 8 replace them.
- **About credits** for the video engine (OpenSpec task 4.2's second half) stay with phase 10.
- **Formatting gate.** `pnpm format:check` failed before this phase because Prettier parsed the
  binary MPEG-TS fixtures (`*.ts`) as TypeScript; `crates/media-core/tests/fixtures` is now in
  `.prettierignore`.
- **Verified locally (Windows):** `pnpm rust:test` with `MEDIA_CORE_FFMPEG` (audio sidecar) and
  `MEDIA_CORE_FFMPEG_VIDEO` (development FFmpeg), `pnpm rust:lint`, `pnpm rust:fmt`, `pnpm test`,
  `pnpm typecheck`, `pnpm lint`, `pnpm format:check`. The stub-engine tests use `.cmd` scripts on
  Windows and `sh` scripts elsewhere; the Unix variants first run in CI.
