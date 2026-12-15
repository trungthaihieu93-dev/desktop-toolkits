---
phase: 8
title: "Phase 8: Media converter UI"
status: pending
priority: P1
effort: "3d"
dependencies: [2, 6, 7]
---

# Phase 8: Media converter UI

<!-- Updated: Red Team 2026-12-15 - shared probe, source guard, encoder recheck -->

## Overview

Build the media converter page from the approved design: the source summary, the output kind and
format, remux, the codec choice with availability, resolution and quality, and the output, progress
and result flow.

## Context

- Design: `.design/screens/media-converter.md`, approved in phase 2.
- Commands from phase 6: `probe_media` (shared with the video splitter), `encoder_support` (with
  `recheck`), `plan_conversion`, `execute_conversion`.
- Shared components from phase 7: `src/tools/shared/` (output settings, dialogs, error messages).
  This phase depends on phase 7 only for that move.

## Requirements

- Open a file by button or by dropping it; probe it; show the summary.
- Output kind: Video or Audio. Sources with only audio show only Audio.
- Format list per kind:
  - Remux appears first, marked "Lossless, instant", only when `plan_conversion` says the codecs fit.
  - When Remux is offered, it is not selected by default; the user chooses it.
- Codec list per format:
  - Every encoder is visible. An unavailable encoder is disabled and shows the reason from
    `encoder_support`, such as "No H.264 encoder on this PC (Media Foundation)".
  - "Checking encoders…" shows while the probe runs.
  - An encoder whose result was `Unknown` (busy or timed out) shows its reason and a "Check again"
    action.
  - An encoder that does not fit this source (for example a 10-bit source on an 8-bit-only encoder)
    is disabled, and its reason names the source property.
  - When no MP4 encoder works, the page points to WebM.
- Resolution: options above the source resolution are disabled with "Never upscaled". Quality:
  high, balanced or small, with one line on what each means.
- Output: the folder, and a name defaulting to `{name}` plus the new extension.
  - When that would be the source file itself (same folder, same format), the name gets
    " (converted)" appended.
  - Rust refuses the source as an output in every case, even after a confirmed "Replace", and the
    page shows that error.
  - The MP3 splitter's conflict prompt applies to every other existing file.
- Progress with cancel. The result shows the size, the duration and a "Show in folder" action.
- Late async results (a new file opened mid-probe, or the encoder check finishing after the format
  changed) never overwrite the current state.

## Files to Create / Modify

- Create: `src/tools/media-converter/{index.ts,media-converter-page.tsx,converter-reducer.ts,format-options.ts,codec-picker.tsx}` and a test per module

## Implementation Steps

1. Write the reducer and the format-options helper, test-first. Cover:
   - which kinds, formats and codecs are offered for each source type;
   - the remux rule and the disabled reasons;
   - the never-upscale rule;
   - stale results ignored.
2. Build the codec picker, with the disabled reason exposed to assistive technology
   (`aria-describedby`).
3. Build the page and its tests for every converter scenario, with keyboard-only use included.

## Todo

- [ ] Reducer and format options with tests
- [ ] Codec picker with accessible disabled reasons
- [ ] Page with tests matching every spec scenario

## Verification

- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`.

## Success Criteria

Every media-converter scenario has a passing Vitest test.

## Risk Assessment

- **The encoder check is slow on some machines.** Signal: over 2 s. Response: the page stays usable
  and only the affected codec options wait.
