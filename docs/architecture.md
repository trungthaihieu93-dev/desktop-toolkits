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
│ engine.rs       finds and checks each bundled FFmpeg on its own   │
│ jobs.rs         cancellable jobs with frontend-created ids        │
│ error.rs        AppError { code, message, detail }                │
│ commands/       thin commands: validate, call media-core, map     │
└──────────────────────────────┬───────────────────────────────────┘
                               │ Rust calls
┌──────────────────────────────┴──────── crates/media-core ─────────┐
│ probe, peaks, silence, markers, naming, split_plan, split_exec    │
│ media_info, frames, preview, encoders, video_split_*, convert/    │
│ ffmpeg/          spawns FFmpeg: no shell, no console, kill on drop │
└──────────────────────────────┬───────────────────────────────────┘
                               │ child processes
        dtk-ffmpeg (audio engine)      dtk-ffmpeg-video (video engine)
```

- `crates/media-core` has no Tauri dependency, so all media behaviour is tested without the app.
  It never locates FFmpeg; its caller passes the path.
- There are two engines, both bundled sidecars. The audio engine (`dtk-ffmpeg`) serves the MP3
  splitter; the video engine (`dtk-ffmpeg-video`) serves the video splitter and the media
  converter. They are separate binaries because the video engine links VAAPI, which needs
  `libva.so.2` at start-up on Linux, and the MP3 splitter must not depend on that.
- `src-tauri` resolves each sidecar next to its own executable
  (`tauri::utils::platform::external_bin_dir()`) and never falls back to an FFmpeg installed
  elsewhere. Each engine is checked on its own, once, with `-version` and a 10-second limit
  (`engine.rs`), so a slow or broken video engine never delays or disables the audio engine.
  An engine that cannot start because a system library is missing reports that library
  (`missingLibrary`), and the shell says to install it rather than to reinstall the app.
- A tool declares the engine it needs in the registry (`engine: "audio" | "video" | null`). The
  shell blocks only tools whose engine is checking or unavailable, with the reason.
- The frontend never spawns processes or touches the file system. Files to open are chosen in
  the dialog plugin, which lets the webview play that one file. Output folders are chosen through
  the app's own `pick_output_folder` command, which uses the plugin's Rust API and leaves the
  asset protocol's scope alone; the plugin's folder picker would let the webview read the whole
  folder. Reveal-in-folder and opening the FFmpeg source link use the opener plugin, limited by
  `src-tauri/capabilities/default.json`.

## Commands

| Command                  | Purpose                                                                       |
| ------------------------ | ----------------------------------------------------------------------------- |
| `engine_status`          | Whether one engine (`audio` or `video`) runs: version, or why not             |
| `cancel_job`             | Cancel a job by id, even before it starts                                     |
| `probe_audio`            | Details of an MP3; also allows the webview to play that one file              |
| `probe_media`            | Details of any media file, for both video tools; also allows playback         |
| `pick_output_folder`     | Ask for an output folder; returns its path without widening any scope         |
| `compute_peaks`          | Waveform peaks (job) of an MP3, or of an audio stream of probed media         |
| `detect_silence`         | Silent spans and suggested markers (job), for an MP3 or probed media          |
| `generate_markers`       | Interval or equal-part markers, in seconds                                    |
| `build_split_plan`       | MP3: snapped segments, output names and existing-file conflicts, for preview  |
| `execute_split`          | MP3: split (job), streaming progress over a channel                           |
| `frame_table`            | Video: read every frame's time and the keyframes (job); returned once, binary |
| `frame_jpeg`             | Video: one still frame as JPEG bytes (job), at most three at once             |
| `build_video_split_plan` | Video: parts, keyframe shifts, output names and conflicts, for preview        |
| `execute_video_split`    | Video: split (job), lossless or precise, with progress                        |
| `create_preview_copy`    | Video: a 360p WebM copy to play (job); returns an opaque id and its path      |
| `discard_preview_copy`   | Video: delete a preview copy by its id                                        |
| `encoder_support`        | Which H.264 and HEVC operating-system encoders work here; `recheck` probes    |
| `plan_conversion`        | Converter: output name, encoder, left-out streams, or why it cannot run       |
| `execute_conversion`     | Converter: convert (job), with progress; returns the output's size and length |

Arguments are camelCase in TypeScript and snake_case in Rust; Tauri converts them. Every command
validates its arguments in Rust. `execute_split` rebuilds the plan from the markers and options it
receives and never runs a plan sent from the webview. It replaces only existing files whose names
the user confirmed; if any other conflict exists it writes nothing and returns the list.

`compute_peaks` and `detect_silence` read an MP3 through the audio engine, or, given an
`audioStream` position, that audio stream of a file probed with `probe_media`, through the video
engine with the probed demuxer forced. `execute_video_split` and `execute_conversion` also rebuild
their plans in Rust. Every path and number from the webview is checked in Rust.

Probed details are cached per file and tool kind while the file's size and modification time are
unchanged, so plan previews do not re-read the file (`commands/media_cache.rs`). The least
recently used files are evicted first, counting frame tables by size.

### Frame table

The frame table (every frame's time in FFmpeg's `-ss` coordinates, and the keyframes) belongs to
Rust. The `frame_table` job stores it in the cache and sends it to the webview once, as bytes
(`tauri::ipc::Response`): a little-endian `u32` frame count, a `u32` keyframe count, the times as
`f64`, then the keyframe indices as `u32`. `src/lib/ipc` decodes it into a `Float64Array` and a
`Uint32Array`. Markers travel back as frame indices; plans, cuts and still frames read the table
from the cache and fail with `frameTableNotReady` if it is missing or the file changed. No frame
time is taken from the webview.

### Encoders

`encoder_support` runs the media core's one-frame trial encodes one probe at a time. A report
whose results are all settled (available or unavailable) is kept for the session; an
inconclusive one is probed again on the next request, and `recheck` always probes. No probe starts
while a job encodes with an operating-system encoder. Plans read the latest report and depend only
on the encoder chosen; a plan that cannot run reports `encoderUnavailable`.

### Preview copies

Preview copies live in the app's cache folder, `previews/<pid>-<start>/`, one folder per running
app, holding a locked `.lock` file. The webview gets an opaque id and can delete a copy only by
that id; Rust checks that the path resolves to a file directly in this app's folder before
deleting it. At start-up the app removes folders whose lock is free (their app has ended) and
leaves other running instances' folders alone. On exit it removes its own folder after its jobs
have stopped.

## Jobs

Long operations (peaks, silence detection, frame tables, still frames, splits, preview copies,
conversions) are jobs. Work the frontend does not cancel, such as probing a file or checking
encoders, runs as an internal job, so every FFmpeg process the app starts belongs to a job; only
the engine check at start-up does not, and it is bounded by its time limit. Reading a media
file's details (`probe_media`) is limited to 60 seconds; then FFmpeg is stopped and the command
fails with `timedOut`.

1. The frontend creates an id (`newJobId`) and calls the command with it.
2. The command registers the id before its first await. If `cancel_job` arrived first, a
   short-lived tombstone makes the job start already cancelled.
3. Cancellation reaches media-core through a token. Splits, conversions and preview copies ask
   FFmpeg to finish with `q` on its piped stdin (so they never pass `-nostdin`), then kill it after
   a timeout; other jobs kill FFmpeg directly. Code waits for the process to exit
   before touching its files.
4. The job leaves the registry however it ends. On app exit every job is cancelled, and jobs that
   start from then on start cancelled. The app waits up to five seconds, longer than the three
   seconds a process gets to finish after `q`, so a process that ignores `q` is killed by its own
   job within the wait. Then it kills any FFmpeg process still running
   (`media_core::ffmpeg::kill_running`), because Tauri exits without running the destructors that
   would kill it, and finally deletes its preview copies. There is no Windows Job Object or
   `PR_SET_PDEATHSIG`: a crash of the app itself can still leave a child running.

## Splitting and data safety

`execute_split` in media-core cuts every segment in one FFmpeg pass with the `segment` muxer
(frame-exact, no re-encoding) into temporary NUT files, then adds tags, cover art, title and track
number per file. All intermediate files are hidden temporaries (`.dtk-*.part`) in the output folder,
removed whatever happens. A finished file reaches its final name through a hard link, which fails
if the name exists, so an existing file is never replaced without permission, even one that
appeared after planning. The OpenSpec design (`openspec/changes/archive/2026-12-15-add-mp3-splitter/design.md`) records the measurements behind this.

## Video splitting and conversion

- **One timeline.** Every time in media-core is in FFmpeg's `-ss` coordinates, with the input's
  start already removed. Nothing subtracts the first frame's time again.
- **The same mapping everywhere.** FFmpeg's zero point depends on which streams a command maps:
  in a transport stream whose audio starts first, the video starts at 0.5 s with the audio mapped
  and at 0 without. So the frame table, the cuts, conversions and preview copies all map the video
  plus every audio stream (`frames::cut_maps`). Peaks, silence and still frames map a single
  stream; they measure the difference with two short packet listings and shift by it.
- **Lossless cut.** Each part is one FFmpeg call:
  - `-ss` before the input, on the part's keyframe, streams copied;
  - `-avoid_negative_ts make_zero`, and never `-copyts`;
  - capped by `-frames:v` at its planned frame count, because a time limit alone also copies the
    next keyframe and the B-frames before it;
  - the first part reads from the file's start.

  Matroska with B-frames seeks one keyframe early, so lossless Matroska seeks aim half-way to the
  next keyframe. Open-GOP sources, such as broadcast MPEG-2, keep B-frames shown before the
  keyframe, which players drop or briefly show broken.

- **Precise cut.** The input is opened at the keyframe before the part, an output `-ss` skips to
  the marked frame, and the part is re-encoded. The encoder follows the source's codec when this
  computer has one that suits it (`encoder_fits`); otherwise the user chooses WebM or a lossless
  cut.
- **Untrusted files.** Media files are untrusted input to memory-unsafe C code.
  - The demuxer found by the first probe is forced on every later call, and each sidecar contains
    only the components its tools use.
  - Codec, picture size and time base come from the packet listing's header, which tags cannot
    change. The text dump, which a crafted tag can imitate, only adds descriptions.
  - The security update policy is in [`development.md`](development.md#security-updates).
- **Linux playback.** Tauri's GStreamer plugin plays `asset://` media and is not limited by the
  asset protocol's scope. The frontend loads only first-party content under `default-src 'self'`,
  so this is accepted.
- **Patents.** This is not legal advice. The video sidecar decodes H.264, HEVC and AAC and encodes
  AAC, as virtually every app that bundles FFmpeg does. H.264 and HEVC are encoded only through
  the operating system, whose licence covers them. VP9, AV1 and Opus are royalty-free. Revisit
  with counsel if downloads approach 100,000 a year or the app becomes commercial.

## Frontend

- Routing is hash-based (`#/`, `#/tools/<id>`), so navigation uses real links.
- Themes come from CSS only: `src/styles/tokens.css` switches on `prefers-color-scheme`.
- Asynchronous results carry the session or request that asked for them; late results for an
  earlier file are ignored.
- `src/tools/shared/` holds what both splitters use: the mode panel, segment list, output
  settings, dialogs, error messages, and the waveform adapter, the only module that talks to
  wavesurfer.js. The adapter drives an `<audio>` it creates (MP3) or an element it is given (the
  video preview, or an audio-only clock when the video cannot play).
- The video splitter shows FFmpeg's `-ss` coordinates (cut time) everywhere. The `<video>`
  element's own timeline may start elsewhere, so `src/tools/video-splitter/media-time.ts` holds
  the only conversion: media time = cut time + an origin measured once per playable source, from
  the `requestVideoFrameCallback` time of the first frame after seeking to the start.
- Keyframe ticks, thumbnails and the lines crossing the timeline are drawn on canvases outside
  wavesurfer's shadow root and redrawn from its `scroll`, `zoom` and `redraw` events. Thumbnails
  and fallback still frames arrive as JPEG bytes from `frame_jpeg` and are drawn with
  `createImageBitmap`, so the CSP needs no `img-src` for them.

## Adding a tool

1. Specify it: an OpenSpec change with a new capability.
2. Media logic in a new `crates/media-core` module, with tests. If it needs an FFmpeg component the
   minimal build lacks, add it to `scripts/ffmpeg/configure-flags.txt` and raise `FFMPEG_REVISION`.
3. Commands in `src-tauri/src/commands/<tool>.rs`, registered in `src-tauri/src/lib.rs`. Reuse
   the shared commands (`probe_media`, `compute_peaks`, `detect_silence`, `generate_markers`) and
   the shared state in `commands/` rather than adding per-tool copies.
4. Types and wrappers in `src/lib/ipc/`.
5. The screen in `src/tools/<tool>/`, with a default export.
6. One entry in `src/tools/registry.ts`, naming the engine the tool needs. The shell picks it up;
   it needs no change, and ESLint stops `src/app/` from importing a tool directly.
