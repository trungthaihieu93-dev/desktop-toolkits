---
phase: 1
title: "Phase 1: Specs and housekeeping"
status: completed
priority: P1
effort: "1d"
dependencies: []
---

# Phase 1: Specs and housekeeping

<!-- Updated: Red Team 2026-12-15 - security principle for video inputs, engine-reason scenario -->
<!-- Updated: Validation Session 1 - preview copy, thumbnail strip and broadcast TS confirmed -->

## Overview

Close the first plan's open OpenSpec work, then write the behaviour of the two new tools as
OpenSpec changes before any code, as `AGENTS.md` requires.

## Context

- The first plan's OpenSpec tasks 3.1 and 5.1 wait only on Linux E2E, which passed in CI run
  49245028807 on `main`. `openspec/specs/` is still empty because neither change is archived.
- The app-shell spec says the catalogue gates tools on "the media engine"; with two engines that
  requirement changes, so app-shell gets a delta.
- Research: both reports in [research/](./research/).

## Requirements

- Archive `add-app-shell` and `add-mp3-splitter` so `openspec/specs/` holds the shipped behaviour.
- New change `add-video-splitter` with proposal, design, tasks and a delta spec `video-splitter`.
- New change `add-media-converter` with proposal, design, tasks and a delta spec `media-converter`.
- An app-shell delta (inside `add-video-splitter`):
  - Each tool names the engine it needs.
  - A tool whose engine is missing or cannot start is shown as unavailable, with the reason.
  - The "suggest reinstalling" scenario applies only to a missing sidecar. A missing system library,
    such as libva, names the library instead.
  - The MP3 splitter stays usable whatever the video engine's state.
- Amend `.principles/security.md`, section "Processes", for video inputs:
  - the MP3 paths keep `-f mp3`;
  - video and conversion paths pass the demuxer detected at first probe (`-f <demuxer>`), plus
    `-format_whitelist` and `-codec_whitelist` limited to the enabled set;
  - stream facts are never taken from tags.
- Amend `.principles/security.md`, section "User files": no output may be the source file, even
  after a confirmed replacement.
- Every scenario is written so it can map to one test; the design notes record the research
  decisions listed in [plan.md](./plan.md).

### Video splitter scenarios (minimum)

- Open a video: container, duration, resolution, frame rate, video and audio codecs are shown; a file
  with no video stream is refused with a message; a missing file reports "not found".
- Broadcast `.ts` recordings (MPEG-2 video, MP2 audio) open, split and convert like other inputs.
- Keyframes appear on the timeline, with a thumbnail strip for the visible range. In lossless mode each marker shows where the cut will land and
  how far it moved ("starts 1.27 s earlier").
- Preview plays when the webview can decode the file; otherwise the fallback shows still frames, a
  thumbnail strip and audio-only playback where the audio decodes, and offers a 360p preview copy.
- Split modes: manual markers, fixed interval, equal parts, and silence detection when the file has audio.
- Lossless split: segments are stream copies in the source container, each starting on its snapped keyframe.
- Precise split: each segment starts within one frame of its marker; the encoder follows the source
  codec when this machine has it; otherwise the user chooses WebM (VP9 + Opus) or lossless.
- Naming template, folder choice, conflict prompt, progress, cancel with clean-up, completion summary,
  and the source is never overwritten — as in the MP3 splitter.

### Media converter scenarios (minimum)

- The tool offers video-to-video and video-to-audio for files with video, and audio-to-audio for
  audio-only files.
- Remux is offered, and marked lossless, only when every kept stream fits the target container.
- Video targets: MP4 (H.264 or HEVC through an available OS encoder), WebM (VP9 or AV1 + Opus), MKV.
  Resolution (source, 2160p, 1080p, 720p, 480p; never upscale) and quality (high, balanced, small).
- Audio targets: MP3, AAC (M4A), WAV, FLAC, Opus; tags carried over; cover art kept where the format holds it.
- Encoders this machine cannot use stay visible, disabled, with the reason.
- Output folder, name, conflict prompt, progress, cancel with clean-up.
- The source is never overwritten, even after a confirmed "Replace". A same-format conversion in
  the source folder defaults to a " (converted)" name.

## Files to Create / Modify

- Modify: `openspec/changes/add-app-shell/tasks.md`, `openspec/changes/add-mp3-splitter/tasks.md` (tick 3.1, 5.1), then archive both (`/openspec-archive-change`).
- Create: `openspec/changes/add-video-splitter/{proposal.md,design.md,tasks.md,specs/video-splitter/spec.md,specs/app-shell/spec.md}`
- Create: `openspec/changes/add-media-converter/{proposal.md,design.md,tasks.md,specs/media-converter/spec.md}`
- Modify: `plans/reports/scenario-test-map.md` (new rows, tests "to be written").
- Modify: `.principles/security.md` (video input rule, source never an output).

## Implementation Steps

1. Tick tasks 3.1 and 5.1 citing the CI run, archive both changes, run `pnpm spec:validate`.
2. `pnpm exec openspec new change add-video-splitter` and `add-media-converter` (with `OPENSPEC_TELEMETRY=0`).
3. Write proposals and designs from the research decisions; write delta specs with the scenarios above.
4. Write `tasks.md` for each change, one task per phase deliverable, each naming its verifying test file.
5. `pnpm spec:validate`; commit `docs(openspec): ...` per change.

## Todo

- [x] Tasks 3.1 and 5.1 ticked; both first-plan changes archived
- [x] `add-video-splitter` change with video-splitter and app-shell deltas
- [x] `add-media-converter` change
- [x] Scenario-test map rows added
- [x] `pnpm spec:validate` passes

## Verification

- `pnpm spec:validate`
- `openspec/specs/app-shell/spec.md` and `openspec/specs/mp3-splitter/spec.md` exist after archiving.

## Success Criteria

Both new changes validate strictly, and every scenario has a planned test in the scenario-test map.

## Risk Assessment

- Archiving merges deltas into `openspec/specs/`; if validation fails, fix the delta, never hand-edit around the tool.
