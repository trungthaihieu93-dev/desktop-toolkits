# Review fixes report

Date: 2026-12-16. Branch `video-tools`. Status: completed. One commit per finding; nothing pushed.

## Findings fixed

| Finding | Fix | Test | Commit |
| --- | --- | --- | --- |
| M1: choosing an output folder let the asset protocol read the whole folder, recursively | New Rust command `pick_output_folder` (`src-tauri/src/commands/mod.rs`) picks the folder with the dialog plugin's Rust API, which touches no scope. `pickOutputFolder` in `src/lib/ipc/commands.ts` wraps it; the MP3 splitter, video splitter and converter use it, and `pickFolder` is gone. File picking stays on the plugin: its single-file branch calls only `allow_file`. `dialog:allow-open` is still used for files, so the capabilities are unchanged. | Rust: dialog answer and start-folder tests in `commands/mod.rs`. Vitest: wrapper arguments in `commands.test.ts`; a folder test on each of the three pages asserts `pick_output_folder` and a single `plugin:dialog\|open` call. E2E: `nextFolderDialogReturns` mocks the new command in `splitter-errors.spec.ts`. | `70dd076` |
| M2: `probe_media` had no time limit | `probe_media` calls `probe_media_within(…, PROBE_TIME_LIMIT)` (60 s). On expiry a child token stops FFmpeg and waits for it to exit, then the probe returns `MediaError::TimedOut(path)`. The app maps that to `timedOut`, which the frontend words as "Reading the file took too long". | `a_probe_that_never_answers_stops_at_its_time_limit` (`video_integration.rs`) uses the hanging stub engine (now in `tests/support`). There are also tests for the error mapping, `messageFor` and the video splitter page. | `5b24d5b` |
| M3: a failed open dropped the open file's results | Both reducers keep `loadingSession` apart from `session`; `fileLoaded` switches the session, and `fileFailed` and `fileLoaded` answer only the file being opened. The converter had the same pattern (`remuxChecked`, `fitChecked`). Neither page needed changes. | Reducer tests for both tools. Video page test: open A, B fails, then A's table and peaks arrive and a marker is planned. It fails on the old reducer. | `b5913e5` |
| L1: piped runs passed `-nostdin` | Removed from video split parts, conversions and preview copies. The runner `debug_assert`s that no piped run passes it. | Argument assertions in `video_split_exec.rs` and `convert/exec.rs`. `a_cancelled_conversion_finishes_without_waiting_to_be_killed` asserts a cancel ends within `GRACEFUL_STOP`: 3.03 s with `-nostdin`, passing without it. | `a8b6a49` |
| L2: `discard_preview_copy` could block the main thread | The command is async and runs `discard` in `spawn_blocking`. It is generic over `Runtime` and reads the state through the `AppHandle`. | `discarding_a_preview_copy_deletes_it_by_id_only` uses `tauri::test::mock_app`. The `test` feature is in dev-dependencies only; resolver 3 keeps it out of normal builds. | `18f6a56` |
| L4: the sweep could delete another computer's temporaries in a shared folder | `sweep_stale_temps` also requires the file to be unmodified for 10 minutes (`STALE_AFTER`). The time comes from the file's own metadata, and links are skipped. The doc comment and both change specs now say "once nothing has written to them for 10 minutes". | `sweeping_removes_only_unwritten_files_of_processes_that_ended` backdates files with `File::set_modified` and keeps a fresh file whose process id is not running. | `a4f8220` |
| L7: an audio-only remux dropped cover art silently | `remux_options` lists cover art whenever the source has it, as the spec requires ("SHALL list any stream it leaves out"). | `remuxes_say_they_leave_out_cover_art_with_or_without_video` | `fa108c0` |

Docs: `docs/architecture.md` now covers the folder command, the probe limit and `q` cancellation. `docs/development.md` describes the E2E mock for output folders.

## Accepted, not fixed

- No-hard-link rename race on FAT and exFAT: existing MP3 logic.
- Encoder probe against job race: harmless.
- Two instances starting at once can race on the preview folder: rare, and only a copy fails.

## Verification

All of these pass:

- `pnpm test` (306 tests)
- `pnpm typecheck`
- `pnpm lint`
- `pnpm format:check`
- `pnpm rust:fmt`
- `pnpm rust:lint`
- `pnpm rust:test`, with both sidecar variables set
- `pnpm spec:validate`
- `pnpm build:e2e` and `pnpm test:e2e`: 16 of 16 spec files

## Open question

The MP3 splitter's `probe` (`crates/media-core/src/probe.rs`) has no time limit either. It was outside this review's findings and was left unchanged.
