---
phase: 7
title: "Phase 7: Video splitter UI"
status: pending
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

## Todo

- [ ] Spikes written up (seek, unloaded media clock, image bitmap CSP)
- [ ] Shared components moved, MP3 tests green
- [ ] Adapter accepts a video element
- [ ] Reducer with tests
- [ ] Overlays, playability and fallback
- [ ] Page with tests matching every spec scenario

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
