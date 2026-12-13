# Architecture

How Desktop Toolkits is put together. The rules behind these choices are in
[`.principles/architecture.md`](../.principles/architecture.md); behaviour is specified in
[`openspec/`](../openspec/).

## Layers

```
┌──────────────────────────── webview ────────────────────────────┐
│ src/app/        shell: sidebar, catalogue, routing, About         │
│ src/tools/      registry.ts + one folder per tool                 │
│ src/lib/ipc/    the only way to reach Rust: types + wrappers      │
└──────────────────────────────┬───────────────────────────────────┘
                               │ Tauri commands, progress channels
┌──────────────────────────────┴──────── src-tauri (app crate) ────┐
│ engine.rs       finds and checks the bundled FFmpeg               │
│ jobs.rs         cancellable jobs with frontend-created ids        │
│ error.rs        AppError { code, message, detail }                │
│ commands/       thin commands: validate, call media-core, map     │
└──────────────────────────────┬───────────────────────────────────┘
                               │ Rust calls
┌──────────────────────────────┴──────── crates/media-core ─────────┐
│ probe, peaks, silence, markers, naming, split_plan, split_exec    │
│ ffmpeg/          spawns FFmpeg: no shell, no console, kill on drop │
└──────────────────────────────┬───────────────────────────────────┘
                               │ child process
                     dtk-ffmpeg (bundled sidecar)
```

- `crates/media-core` has no Tauri dependency, so all media behaviour is tested without the app.
  It never locates FFmpeg; its caller passes the path.
- `src-tauri` resolves the sidecar next to its own executable
  (`tauri::utils::platform::external_bin_dir()`), checks it once with `-version`, and never falls
  back to an FFmpeg installed elsewhere.
- The frontend never spawns processes or touches the file system. File and folder choices come
  from the dialog plugin; reveal-in-folder and opening the FFmpeg source link use the opener
  plugin, limited by `src-tauri/capabilities/default.json`.

## Commands

| Command            | Purpose                                                                 |
| ------------------ | ----------------------------------------------------------------------- |
| `engine_status`    | Whether the bundled FFmpeg runs, and its version                        |
| `cancel_job`       | Cancel a job by id, even before it starts                               |
| `probe_audio`      | Details of an MP3; also allows the webview to play that one file        |
| `compute_peaks`    | Waveform peaks (job)                                                    |
| `detect_silence`   | Silent spans and suggested markers (job)                                |
| `generate_markers` | Interval or equal-part markers                                          |
| `build_split_plan` | Snapped segments, output names and existing-file conflicts, for preview |
| `execute_split`    | Split (job), streaming progress over a channel                          |

Arguments are camelCase in TypeScript and snake_case in Rust; Tauri converts them. Every command
validates its arguments in Rust. `execute_split` rebuilds the plan from the markers and options it
receives and never runs a plan sent from the webview. It replaces only existing files whose names
the user confirmed; if any other conflict exists it writes nothing and returns the list.

Probed details are cached per file while its size and modification time are unchanged, so plan
previews do not re-read the file.

## Jobs

Long operations (peaks, silence detection, split) are jobs:

1. The frontend creates an id (`newJobId`) and calls the command with it.
2. The command registers the id before its first await. If `cancel_job` arrived first, a
   short-lived tombstone makes the job start already cancelled.
3. Cancellation reaches media-core through a token. A split asks FFmpeg to finish with `q`, then
   kills it after a timeout; other jobs kill FFmpeg directly. Code waits for the process to exit
   before touching its files.
4. The job leaves the registry however it ends. On app exit every job is cancelled and the app
   waits up to three seconds; FFmpeg children are also killed when dropped.

## Splitting and data safety

`execute_split` in media-core cuts every segment in one FFmpeg pass with the `segment` muxer
(frame-exact, no re-encoding) into temporary NUT files, then adds tags, cover art, title and track
number per file. All intermediate files are hidden temporaries (`.dtk-*.part`) in the output folder,
removed whatever happens. A finished file reaches its final name through a hard link, which fails
if the name exists, so an existing file is never replaced without permission, even one that
appeared after planning. The OpenSpec design (`openspec/changes/add-mp3-splitter/design.md`, after
archive `openspec/specs/mp3-splitter/`) records the measurements behind this.

## Frontend

- Routing is hash-based (`#/`, `#/tools/<id>`), so navigation uses real links.
- Themes come from CSS only: `src/styles/tokens.css` switches on `prefers-color-scheme`.
- Asynchronous results carry the session or request that asked for them; late results for an
  earlier file are ignored.

## Adding a tool

1. Specify it: an OpenSpec change with a new capability.
2. Media logic in a new `crates/media-core` module, with tests. If it needs an FFmpeg component the
   minimal build lacks, add it to `scripts/ffmpeg/configure-flags.txt` and raise `FFMPEG_REVISION`.
3. Commands in `src-tauri/src/commands/<tool>.rs`, registered in `src-tauri/src/lib.rs`.
4. Types and wrappers in `src/lib/ipc/`.
5. The screen in `src/tools/<tool>/`, with a default export.
6. One entry in `src/tools/registry.ts`. The shell picks it up; it needs no change, and ESLint stops
   `src/app/` from importing a tool directly.
