---
phase: 7
title: "Phase 7: Video splitter UI"
status: completed
priority: P1
effort: "5d"
dependencies: [2, 6]
---

# Phase 7: Video splitter UI

<!-- Updated: Red Team 2026-12-15 - exact list of shared moves, one time conversion, cancellable bounded preview requests -->

## Overview

Build the video splitter page from the approved design. It needs:

- video preview, with fallback detection;
- a timeline with waveform, keyframe ticks, a thumbnail strip and markers;
- frame stepping;
- the split modes and the cut-mode switch;
- the output and progress flow shared with the MP3 splitter.

## Context

- Research: [researcher-02](./research/researcher-02-video-preview-webview.md) Q3–Q5.
- Reuse:
  - `src/tools/mp3-splitter/` provides the waveform adapter (with its CSP nonce and deferred zoom),
    the reducer pattern, output settings, dialogs (conflict, progress, completion), the segment
    list, the mode panel and error messages.
  - `e2e/helpers/app.ts` provides `clickWaveformAt` and `waitForWaveform`.
- Design: `.design/screens/video-splitter.md`, approved in phase 2.

## Requirements

- **Shared components: the exact moves.** These move into `src/tools/shared/`:
  - `output-settings.tsx`, `split-dialogs.tsx`, `segment-list.tsx`, `mode-panel.tsx`,
    `error-messages.ts` and `waveform-adapter.ts`;
  - the types they need from the MP3 reducer (`Confirm`, `Mode`, `IntervalSettings`), which go into
    `src/tools/shared/split-types.ts`.

  `waveform-editor.tsx` stays in the MP3 splitter, because it builds its input from `AudioInfo`. The
  video splitter gets its own `video-timeline.tsx` using the shared adapter. The only changes allowed
  in the MP3 splitter are imports, adapter options, and the mock path in
  `mp3-splitter-page.test.tsx:18`, which follows the adapter's new location. Its tests otherwise stay
  unchanged and green.
- **Adapter.**
  - Generalise `waveform-adapter.ts` so it accepts a media element. The MP3 splitter passes
    `<audio>` and the video splitter passes `<video>`.
  - Peaks come from Rust. A file with no audio gets flat peaks.
- **Overlays.** Keyframe-tick and thumbnail-strip canvases sit outside the shadow DOM, with
  `pointer-events: none`, and redraw only on wavesurfer's `scroll`, `zoom` and `redraw` events.
  - Keyframe ticks are found by binary search over the visible window. When ticks would be closer
    than about 3 px, a density band replaces them.
  - Thumbnails are fetched lazily for the visible range, from `frame_jpeg` with `exact = false`
    (which returns the keyframe at or before the time), and drawn with `createImageBitmap`.
    - Each request carries a job id. Requests whose range has left the window are cancelled.
    - Thumbnails are cached by keyframe index, with an upper limit.
- **Playability.**
  - A file is playable when `loadeddata` fires and `videoWidth > 0` within 10 s. An `error` event,
    `videoWidth === 0` or the timeout means it is not.
  - Audio previewability follows a per-OS allowlist of the probed audio codec (researcher-02 Q3).
- **Fallback.**
  - A still frame from `frame_jpeg`: a keyframe while dragging, the exact frame on release.
    - Every still request has a sequence number, and responses older than the latest are dropped.
    - The previous request is cancelled when a new one starts.
  - An audio-only clock when the audio plays.
  - The "Create 360p preview copy" action. Once the copy exists, it becomes the media source, and the
    output is still cut from the original file.
- **One time conversion.**
  - Rust times are FFmpeg `-ss` coordinates. The `<video>` element's `currentTime` may have another
    origin.
  - `media-time.ts` holds the only conversion in each direction. It uses the frame table's
    `video_start` and an origin measured once per file: after load, seek to a known frame and compare
    the `requestVideoFrameCallback` `mediaTime` with the table.
  - Every seek, marker and display goes through it.
- **Frame accuracy.**
  - Markers are frame indices. The frame table arrives once as bytes and is decoded into
    `Float64Array`s.
  - To seek to frame n, set the time to that frame's pts plus half a frame, then confirm the frame
    with `requestVideoFrameCallback` (`timeupdate` where that is missing).
  - Controls: frame step ←/→, keyframe step Shift+←/→, add marker M, play Space. The controls match
    the design's keyboard map, and are all reachable by keyboard.
- **Cut mode.**
  - Lossless: ghost lines at the snapped keyframes, and the shift shown in the segment list.
  - Precise: the encoder chosen from the plan. When the plan says "needs a choice", the user picks
    WebM or Lossless inline before Split is enabled.
- **Modes.** Manual, Interval (interval or equal parts) and Silence, which appears only when there is
  audio. These reuse the MP3 splitter's panels and reducer rules where they apply.

## Files to Create / Modify

- Create:
  - `src/tools/shared/` (the moved files listed above, plus `split-types.ts`)
  - `src/tools/video-splitter/{index.ts,video-splitter-page.tsx,video-splitter-reducer.ts,video-timeline.tsx,timeline-overlays.ts,video-preview.tsx,playability.ts,media-time.ts,frame-navigation.ts,cut-mode-panel.tsx}`, with a test per module
- Modify: `src/tools/mp3-splitter/*` (imports, adapter options, and the mock path at `mp3-splitter-page.test.tsx:18` only)

## Implementation Steps

1. **Spikes, before any UI**, each written up in this file:
   - On Windows and macOS, seek through a 4–8 GB file served by the asset protocol.
   - Check wavesurfer's behaviour when its media element never loads.
   - Confirm `createImageBitmap(Blob)` causes no CSP violation in an E2E build.
   - If a spike fails, take the matching fallback in the risk table below.
2. Move the shared components into `src/tools/shared/`, and run the MP3 tests until they pass.
3. Generalise the adapter, and test it with an audio element and with a video element.
4. Write the reducer, test-first: markers as frame indices, cut mode, the plan state, the "needs a
   choice" state, and stale async results ignored.
5. Build `media-time.ts`, the overlays, the playability check and the fallback, with unit tests:
   - mocked media events and canvas;
   - a non-zero origin and `video_start`;
   - stale-response dropping.
6. Build the page from the approved design, with page tests in the style of
   `mp3-splitter-page.test.tsx`: open, fallback, modes, both cut modes, conflicts, progress, cancel,
   completion, errors, and keyboard-only use.

## Spike results (2026-12-16, Windows 11)

The app cannot run the video tools locally yet: `dtk-ffmpeg-video` is not published (phase 3),
and the development FFmpeg is GPL, so it must not go into `src-tauri/binaries`. The spikes
therefore ran in headless Microsoft Edge 159 (the Chromium of WebView2 158 on this machine) against
small Node harnesses kept outside the repository.

1. **Multi-GB seek through the asset protocol.** A 4.63 GB, 210 s, 1280 × 720 H.264 + AAC MP4
   (176 Mbit/s noise, 2 s GOP, `moov` at the end; made with the development FFmpeg) was served by a
   loopback server that answers exactly like Tauri 2.13.1's `protocol/asset.rs`: one range per
   request, `206`, at most 1,000 × 1,024 bytes per answer, the whole file without `Range`.
   - `loadeddata` after 241 ms; no request without `Range` (0 whole-file reads).
   - Ten seeks across the file (2 % to 99 %): `seeked` after 166 to 1,539 ms, the frame callback
     2 to 5 ms later, its `mediaTime` equal to the requested time. Each seek read 6 to 48 MB
     (the bytes from the keyframe), 1 MB per request.
   - Result: within the 2 s limit, so no size-based fallback. Seek time grows with the bytes per
     GOP, and this file is an extreme 22 MB/s; ordinary 5 to 20 Mbit/s files read about a tenth
     as much. Not covered: WebView2's in-process `WebResourceRequested` path (a few ms more per
     1 MB request) and macOS. Phase 9's E2E run and the manual check confirm those.
2. **wavesurfer 8.1.2 with a media element that never loads** (`<video>` on random bytes:
   `error`, code 4, `readyState` 0), created with peaks and a duration:
   - `decode`, `redraw` and `ready` fire; the waveform draws; `zoom` works; `getDuration()` is the
     given duration; the element keeps its `src`.
   - `setTime(12.5)` keeps the time as pending: `getCurrentTime()` returns 12.5 and `timeupdate`
     fires with 12.5, while the element's `currentTime` stays 0. `play()` rejects with
     `NotSupportedError`.
   - Result: the playhead and markers work without loaded media, as long as the app reads time
     from the adapter, never from the element. Playback needs the audio-only clock (an `<audio>`
     on the same file) or the preview copy, so Play is disabled when neither plays.
3. **`createImageBitmap(Blob)` under the release CSP.** With the release policy as an HTTP header
   (plus `'self'` in `connect-src` for reporting, and the style nonce), a JPEG `Blob` decoded with
   `createImageBitmap` and drawn on a canvas raised no `securitypolicyviolation`; wavesurfer's
   nonce-stamped style raised none either. **Pending:** the same check inside an E2E build
   (`window.cspViolations`) belongs to phase 9.

## Implementation notes

- **Shared components** moved with `git mv` into `src/tools/shared/` with `split-types.ts`.
  The MP3 splitter changed only its imports and the mock path in its page test. The shared
  components gained options whose defaults keep the MP3 behaviour: tab order and labels
  (`ModePanel`), a Shift column, F2 start editing and ↑/↓ selection (`SegmentList`), a
  heading-less two-column layout, the token list and the source-name clash (`OutputSettings`),
  the progress wording and failure messages (`split-dialogs`), and per-tool overrides in
  `messageFor`.
- **Adapter.** Takes a URL (it creates the `<audio>`) or a media element whose source it keeps;
  reports the span in view on `scroll`, `zoom` and `redraw`, and playhead drags; `setMedia` moves
  the clock to another element.
- **One time conversion.** Everything on screen is cut time. `media-time.ts` converts with an
  origin measured once per playable source (seek to 0, `requestVideoFrameCallback` `mediaTime`
  minus the frame table's first time); without the callback the origin is 0. Peaks are laid out
  on the media timeline from their `startSecs`. Stepping seeks to the middle of the frame and
  then reads the frame actually presented.
- **Timeline.** Ruler, keyframe lane (ticks, or the density band below 3 px), thumbnail strip
  (slots on a 65 px grid of the whole timeline, two requests at a time, cancelled when out of
  view, 400 decoded thumbnails kept per file), the waveform, and a canvas of lines (dotted
  ghosts over every lane; markers and the playhead over the upper lanes). Numbered handles under
  the lanes are one tab stop: ← → move the marker by a frame, Shift to a keyframe, ↑ ↓ move between
  handles, drag moves, click selects.
- **Preview.** Playability from `loadeddata` with `videoWidth > 0` within 10 s. Fallback stills
  (keyframe while dragging, exact frame after) with sequence numbers and cancellation; audio-only
  clock from the per-OS codec allowlist, dropping to "No preview" if the `<audio>` fails; the
  preview copy replaces the source of the `<video>` and is discarded when the file closes or the
  tool unmounts. Cuts always send the original path.
- **Plans.** Rows, ghosts and shifts are computed from the frame table on screen (the keyframe at
  or before each marker, as Rust does); names, the container, the encoder and "needs a choice"
  come from `build_video_split_plan`, which receives frame indices only. A precise cut of H.264 or
  HEVC first runs `encoder_support`.
- **Cancel while building the timeline** closes the file, since markers and steps need the table.
- **Not built:** file sizes in "3 files written" (`SplitResult` carries no sizes), and the
  marker-replacement dialog keeps the MP3 wording. No Rust or `src-tauri` change was needed.

## Todo

- [x] Spikes written up (seek, unloaded media clock, image bitmap CSP)
- [x] Shared components moved, MP3 tests green
- [x] Adapter accepts a video element
- [x] Reducer with tests
- [x] Overlays, playability and fallback
- [x] Page with tests matching every spec scenario

## Verification

- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`.
- A manual check in `pnpm tauri dev` with a WebM, an MP4 and an AVI file.

## Success Criteria

Every video-splitter scenario has a passing Vitest test, and the MP3 splitter's suite is unchanged
and green.

## Risk Assessment

| Assumption | Signal it broke | Response |
|---|---|---|
| Asset-protocol seeking is smooth in multi-GB files | The spike stalls for over 2 s on a seek | Use the fallback stills for files over that size, and record it |
| wavesurfer runs its clock without loaded media | The spike shows no playhead or markers | Drive the timeline from a silent `<audio>` of generated silence, or a manual clock in the adapter |
| `createImageBitmap(Blob)` is clean under the CSP | A violation is recorded | Draw the JPEG through `ImageDecoder`, or decode it in Rust to RGBA |
