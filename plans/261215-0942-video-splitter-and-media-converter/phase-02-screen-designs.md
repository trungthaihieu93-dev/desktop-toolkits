---
phase: 2
title: "Phase 2: Screen designs"
status: completed
priority: P1
effort: "2d"
dependencies: [1]
---

# Phase 2: Screen designs

## Overview

Design the video splitter and media converter screens within the existing design system, and get
the user's approval before any UI is built.

## Context

- Design system: `.design/DESIGN.md`; token values in `src/styles/tokens.css`; existing screens
  `.design/screens/{app-shell,mp3-splitter}.md` and mockups `.design/mockups/*.html`.
- Use the `/ak-ui-ux-pro-max` skill, as the first plan did.
- Behaviour comes from the phase 1 delta specs; screens must not add behaviour the specs lack.

## Requirements

- **Video splitter screen** (`.design/screens/video-splitter.md` + `.design/mockups/video-splitter.html`):
  - Video preview above the timeline. The timeline shows the waveform, keyframe ticks (density band
    when crowded), a thumbnail strip, markers and the playhead.
  - Cut-mode switch: Lossless (default) and Precise. Lossless shows each marker's snapped keyframe as
    a ghost line with the shift ("starts 1.27 s earlier"). Precise shows the encoder that will be used,
    or the choice between WebM and Lossless when none is available.
  - Frame stepping controls and the current frame time; previous and next keyframe controls.
  - Fallback state: a still frame instead of video, an "Audio only" or "No preview" note, and the
    "Create 360p preview copy" action with progress and cancel.
  - The modes panel (Manual, Interval, Silence when audio exists), segment list, output panel, and
    the MP3 splitter's dialogs, reused.
  - Fits 960 × 640.
- **Media converter screen** (`.design/screens/media-converter.md` + `.design/mockups/media-converter.html`):
  - Source summary (container, duration, streams, resolution).
  - Output kind: Video or Audio (only Audio for audio-only sources).
  - Format choice; a Remux option marked "Lossless, instant" when it is offered.
  - Codec choice, with unavailable encoders disabled and their reason shown inline. While the
    encoder check runs, show "Checking encoders…".
  - Resolution and quality controls; folder and name; the Convert button; progress, cancel and a
    result summary.
- **Design system additions** in `DESIGN.md` and `tokens.css`: keyframe tick, snapped-cut ghost,
  thumbnail strip and unavailable-option reason, all with contrast checked in both themes.

## Files to Create / Modify

- Create: `.design/screens/video-splitter.md`, `.design/screens/media-converter.md`, `.design/mockups/video-splitter.html`, `.design/mockups/media-converter.html`
- Modify: `.design/DESIGN.md`, `src/styles/tokens.css` (new roles only)

## Implementation Steps

1. Read DESIGN.md and both existing screens; list the reusable components.
2. Draft both screens with layouts at 1200 × 800 and 960 × 640, every state from the specs, and the
   keyboard map (frame step ←/→, keyframe step Shift+←/→, add marker M, play Space).
3. Build the static mockups with `mockup.css`, light and dark.
4. Run `node scripts/design/check-contrast.mjs` for the new roles.
5. Ask the user to approve both mockups; revise until approved.

## Todo

- [x] Video splitter screen and mockup
- [x] Media converter screen and mockup
- [x] New colour roles with contrast checked
- [x] User approval recorded in each screen file

## Verification

- `node scripts/design/check-contrast.mjs` passes.
- Each screen file lists every scenario from its delta spec and the state that shows it.

## Success Criteria

The user has approved both mockups, and every spec scenario has a visible state.

## Risk Assessment

- If approval stalls, phases 3 to 6 continue; phases 7 and 8 wait.
