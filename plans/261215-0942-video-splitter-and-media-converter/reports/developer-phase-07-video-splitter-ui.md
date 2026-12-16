# Phase 7 report: video splitter UI

Date: 2026-12-16. Branch `video-tools`. Status: completed, with the manual `pnpm tauri dev` check
and the E2E CSP confirmation pending (see below).

## What was built

- **Shared components** (`src/tools/shared/`): output settings, dialogs, segment list, mode
  panel, error messages and the waveform adapter, plus `split-types.ts`. The MP3 splitter changed
  only imports and the mock path in its page test; its suite is green. New options keep the MP3
  defaults.
- **Adapter**: drives a given media element (keeping its source) or creates an `<audio>`;
  reports the span in view and playhead drags; `setMedia` moves the clock.
- **Video splitter** (`src/tools/video-splitter/`): reducer, `media-time.ts` (the one cut/media
  time conversion), `frame-navigation.ts` (steps and keyboard map), `playability.ts`,
  `timeline-overlays.ts` (ruler, keyframe ticks or density, thumbnail slots, cache and loader,
  lines), `video-timeline.tsx`, `video-preview.tsx` (fallback stills, audio-only clock, preview
  copy), `cut-mode-panel.tsx` and the page.
- **Library**: `formatMillis`, `parseClock`, `pickVideoFile`, `mediaUrl`.
- **Docs**: frontend section of `docs/architecture.md`.
- No change to `crates/` or `src-tauri/`.

Spike results and implementation notes are in the phase file.

## Checks (Windows, local)

| Check | Result |
| --- | --- |
| `pnpm test` | pass: 21 files, 230 tests, 136 of them for the video splitter |
| `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | pass |
| `pnpm rust:test` (both engine variables set) | pass |
| `pnpm rust:lint` | pass |
| `pnpm spec:validate` | pass |

## Spec scenarios and their tests

Page tests are in `video-splitter-page.test.tsx` unless named otherwise.

| Scenario | Test |
| --- | --- |
| Open by file dialog | opens a file chosen in the dialog and shows its preview, timeline and details |
| Open by dropping a file | opens a single dropped file |
| Broadcast recording | loads a broadcast recording like any other video |
| Several files dropped | opens nothing when several files are dropped, and says one file at a time |
| Confirm replacing a file with markers | asks before another file replaces one with markers, and keeps it on request |
| File has no video | says a file has no video and keeps the open one |
| File no longer exists | says a file that was moved or deleted was not found |
| Not a media file | says a file that is not media cannot be read as video, whatever its name |
| Details of an MP4 | shows an MP4's container, duration, resolution, frame rate and codecs |
| Playable file | plays and pauses a playable file; `playability.test.ts` |
| Seek by clicking | seeks the preview where the timeline is clicked |
| Unplayable video | says when the video cannot be previewed, shows a still frame and offers a preview copy; says nothing plays when neither the video nor its audio can |
| Still frame follows the playhead | shows the nearest keyframe while dragging and the exact frame once the playhead stops; `video-preview.test.tsx` (still requester) |
| Create a preview copy | creates a preview copy with progress, plays it, and still cuts the original; cancels a preview copy being made |
| Copy removed on close | deletes its own preview copy, and only that, when the file is closed; deletes the preview copy when another file is opened |
| Second app instance | the webview side: deletes its own preview copy, and only that (the lock rules are proven by `preview_copies.rs` tests from phase 6) |
| Keyframes shown | marks every keyframe, or their density where marks would overlap; `timeline-overlays.test.ts` |
| Thumbnails for the visible span | fetches thumbnails for the span in view and cancels those that left it; `timeline-overlays.test.ts` |
| Long file | shows details first and builds the timeline of a long file while the window stays usable |
| Step one frame | steps one frame with the arrow keys and the buttons |
| Step to the next keyframe | steps to the next and previous keyframe |
| Add a marker | adds a marker on the current frame and the parts table gains a part |
| Two markers on the same frame | refuses to move a marker onto another marker's frame |
| Equal parts | divides a 30-minute video into 3 equal parts on the frames nearest 10:00 and 20:00 |
| Silence in the audio track | suggests a marker inside a silent gap of the audio track, for review |
| No audio | offers no silence detection for a video without audio, and draws a flat waveform |
| Cut lands on a keyframe | shows that a lossless cut starts at the keyframe before its marker |
| Audio starts before video | shows parts on the keyframes the cut will use when the audio starts before the video |
| Container kept | names lossless parts with the source's container |
| Frame-exact part | starts each precise part on its marker's frame |
| No matching encoder | asks for WebM or a lossless cut when no H.264 encoder works here; switches back to a lossless cut from the encoder question |
| Template preview | previews the names from the template |
| Tag with a path separator | shows the names Rust made safe from a tag with a path separator, as text |
| Folder not writable | says the folder is not writable and blocks the split |
| Output named like the source | marks an output named like the source and blocks the split |
| Confirm replacement | lists existing files and writes nothing when the user goes back; replaces only the confirmed files |
| Cancel during a split | keeps the parts written before a cancel and lists them |
| Disk becomes full | says the disk is full and lists the files written |
| Split finished | lists the files of a finished split and opens their folder |
| Engine failure | says the split failed in the media engine, with the files written so far |
| Split with the keyboard only | splits with the keyboard alone: open, step to two frames, mark each, split |

## Deviations

- **Spikes ran in headless Edge 159**, not in the app: the video engine is not published, and the
  development FFmpeg is GPL. The asset handler was reproduced byte for byte in a loopback server.
- **Not built from the design:** file sizes in "3 files written" (`SplitResult` has no sizes) and
  the video wording of the "Replace markers?" text (the MP3 wording is kept).
- **Cancel while the timeline is built closes the file**; the design shows the button but not
  what follows.
- **Marker handles**: ← → move the marker (the keyboard table), so ↑ ↓ move between handles.

## Open items

- Manual check in `pnpm tauri dev` with WebM, MP4 and AVI files once `dtk-ffmpeg-video` is
  published (phase 3), including seek timing through WebView2's own asset handler.
- `createImageBitmap(Blob)` without CSP violations in an E2E build: phase 9.
- macOS seek spike: phase 9 or a manual run on a Mac.
