---
phase: 7
title: "Phase 7: MP3 splitter UI"
status: in-progress
priority: P1
effort: "4d"
dependencies: [3, 6]
---

# Phase 7: MP3 splitter UI

## Overview

Build the full MP3 splitter screen: waveform editor with draggable markers and playback,
the three split modes, the segment list, output settings, and the split run with progress,
cancel, conflict handling and errors.

<!-- Updated: OpenSpec spec 2026-12-13 - several-files drop rule -->
<!-- Updated: Red Team 2026-12-13 - segment names come from the template only, stale results are discarded, Run executes a plan built in Rust -->

## Context

- Research: [researcher-02](./research/researcher-02-testing-frontend-openspec.md), sections A3, B4, C7 and C8.
- Spec: `openspec/changes/add-mp3-splitter/`. Design: `.design/screens/mp3-splitter.md`,
  approved by the user in phase 3.
- With precomputed peaks and a duration, wavesurfer streams the file through a media element
  and never decodes it whole. A marker is a region whose start equals its end.
- A VBR file can drift between browser playback time and true position, so every time shown
  or used for cutting comes from Rust.

## Requirements

- Opening: a file dialog and a drop onto the window both call one function, `openAudioPath`.
  A second file replaces the first after confirmation if markers exist. Dropping several
  files at once opens none and says that one file at a time is supported.
- Waveform: peaks and duration come from `compute_peaks` and `probe_audio`; the audio URL is
  `convertFileSrc(path)`. Zoom is clamped by duration so the canvas width stays within
  browser limits. Peak density is requested according to duration.
- Transport: play, pause, seek by click, play one segment, zoom in and out, all with keyboard shortcuts.
- Manual mode: add a marker at the playhead, drag it, nudge it by one frame with arrow keys,
  delete it. Markers cannot cross each other or leave the file.
- Silence mode: threshold and minimum duration controls with the defaults from the spec
  (-50 dB, 1.5 s); running detection shows suggested markers, which the user can accept,
  adjust or discard. Detection can be cancelled.
- Interval mode: every N minutes and seconds, or N equal parts; the generated markers are
  then editable like any other.
- Switching mode or regenerating asks before replacing existing markers.
- Segment list: index, start, end, duration and output name per segment, using the snapped
  times and names returned by `build_split_plan`. Names come from the template only.
- Output: folder picker (default is the source file's folder), naming template with a live
  preview and a token reference, and validation messages for invalid names.
- Every asynchronous result carries the file session and request number it belongs to, and
  the reducer ignores a result from an earlier file or an earlier request. Each long
  operation (peaks, detection, split) uses a job id the frontend generates, so it can be cancelled.
- Run: the button is disabled while a plan request is pending. Run sends the current
  markers and options to `execute_split`, which builds the plan in Rust. If it returns
  conflicts they are shown with a choice to overwrite or go back; progress
  shows the current segment and overall percentage; cancel stops the run and reports which
  files were written; completion offers to open the output folder.
- Every `AppError` code has a specific, actionable message.
- A short notice explains that cuts land on MP3 frame boundaries and that a segment may
  begin with a faint click.
- Every control is reachable by keyboard and has an accessible name; the marker list is
  usable without the waveform.
- State lives in one pure reducer. Wavesurfer is reached only through a thin adapter module.

## Files to Create / Modify

- Create in `src/tools/mp3-splitter/`:
  - `splitter-reducer.ts`, `splitter-context.tsx`, `open-audio-path.ts`
  - `waveform-adapter.ts` (the only file that imports wavesurfer), `waveform-editor.tsx`, `transport-controls.tsx`
  - `mode-panel.tsx`, `silence-settings.tsx`, `interval-settings.tsx`
  - `segment-list.tsx`, `output-settings.tsx`, `naming-template-help.tsx`
  - `conflict-dialog.tsx`, `split-progress-dialog.tsx`, `split-summary.tsx`, `error-messages.ts`
  - a `*.test.ts(x)` file beside each of the above
- Modify: `src/tools/mp3-splitter/mp3-splitter-page.tsx` (compose the screen)
- Modify: `package.json` (add `wavesurfer.js`)
- Modify: `openspec/changes/add-mp3-splitter/` (only if behaviour had to change; same commit as the code)

## Implementation Steps

1. Write the reducer test-first: file lifecycle, marker add, move, delete and ordering,
   mode switches, suggestion acceptance, plan and conflict states, run progress, cancel,
   errors, and results that arrive late for an earlier file or request.
2. Implement `open-audio-path.ts` and wire the dialog and the `onDragDropEvent` listener to it.
3. Implement `waveform-adapter.ts` over wavesurfer and its Regions plugin, then
   `waveform-editor.tsx` and the transport, including zoom clamping and frame nudging.
4. Implement the three mode panels against `detect_silence` and `generate_markers`.
5. Implement the segment list and output settings against a debounced `build_split_plan`.
6. Implement the run flow: conflict dialog, progress over the channel, cancel, summary, errors.
7. Apply the design tokens and check the screen against both mockups in both themes.
8. Write component tests with `mockIPC`, including the drop path with `shouldMockEvents`,
   and replace `waveform-adapter` with a test double in component tests.
9. Manually test with a real MP3 of two hours or more: open time, scrolling, zooming,
   seeking, silence detection and a 20-segment split.

## Todo

- [x] Reducer with full unit tests
- [x] Open by dialog and by drop through `openAudioPath`
- [x] Waveform editor, transport, zoom clamp and frame nudge
- [x] Manual, silence and interval modes
- [x] Segment list with snapped times and template names
- [x] Late results for an earlier file or request are discarded
- [x] Output settings with template preview and validation
- [x] Run flow: conflicts, progress, cancel, summary, open folder
- [x] Specific message for every error code
- [x] Keyboard access and accessible names for every control
- [x] Component tests for every file, including the drop path
- [x] Long-file test recorded with timings, run as `e2e/specs/splitter-long.spec.ts` on the real app (synthetic keystrokes were abandoned because they can reach other windows). Windows, debug build, two-hour 128 kb/s file: details 1.5 s, waveform 4.8 s, zoom in twice, seek by click and fit all respond, 20-part split 3.9 s.

## Verification

- `pnpm test` and `pnpm lint` pass; coverage for `src/tools/mp3-splitter/` is reported.
- In `pnpm tauri dev`, each mode splits a fixture MP3 and the output files play.
- With the keyboard only, a user can open a file, add and move markers, and run a split.
- The long-file test opens a two-hour file without the window freezing, and seeking works.
- Each spec scenario in `add-mp3-splitter` is covered by a named unit or component test here
  or an E2E test listed in phase 8.

## Success Criteria

A user can split an MP3 in each of the three modes through the UI, with output that honours
the naming template and folder choice, and can cancel a run cleanly.

## Risk Assessment

- **Wavesurfer cannot handle very long files at deep zoom.** Signal: the long-file test
  freezes or blanks when zoomed. Response: lower the zoom clamp and request denser peaks
  only for the visible range; the adapter hides this from the rest of the UI.
- **Playback position drifts on VBR files.** Signal: the playhead and audible position
  disagree in the manual test. Response: keep cuts authoritative from Rust (already the
  design) and show the notice that playback position is approximate for VBR files.
- **A synthetic drop cannot be produced in E2E.** The drop path is therefore proven by the
  component test in step 8 and by a manual check; this is recorded in phase 8.

## Implementation notes (2026-12-13)

- Files are grouped by unit rather than one per control: `waveform-editor.tsx` (with the
  transport), `mode-panel.tsx` (all three modes), `segment-list.tsx` (with the precision notice),
  `output-settings.tsx`, `split-dialogs.tsx` (confirm, conflicts, progress, result). Opening by
  dialog or drop goes through one `openPath` in the page. No context provider was needed.
- Markers are stored as frame indices, so snapping, limits and duplicates are exact integer checks.
- wavesurfer draws inside a shadow root, so marker handles are styled inline from the design tokens;
  colours follow the system theme while the waveform is open.
- The split sends markers and options to `execute_split`, which rebuilds the plan in Rust; a
  conflict answer opens the prompt, and only the confirmed names are sent on the second call.
- Component tests caught two real accessibility bugs (the preview list's name; earlier the About
  dialog's), and a crash when no Tauri webview is present, now handled.
- Tests: 18 reducer tests and 13 page tests covering every splitter spec scenario group with UI.
