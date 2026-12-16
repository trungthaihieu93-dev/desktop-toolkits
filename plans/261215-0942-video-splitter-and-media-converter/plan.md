---
title: "Video splitter and media converter"
description: "Add a video splitter and a media converter to Desktop Toolkits, backed by a second, LGPL video FFmpeg sidecar."
status: completed
priority: P1
effort: "35d"
branch: video-tools
tags: [feature, frontend, backend, infra]
blockedBy: []
blocks: []
created: 2026-12-15
---

# Video splitter and media converter

## Overview

Add a video splitter and a media converter to Desktop Toolkits, backed by a second, LGPL video FFmpeg sidecar.
Both tools join the Multimedia category on Windows, macOS and Linux. The splitter cuts
losslessly on keyframes by default and re-encodes on request for frame-exact cuts. The
converter covers video to video, video to audio, audio to audio, and remux without re-encoding.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Split a video by manual markers, interval, equal parts or audio silence, losslessly on keyframes or precisely by re-encoding, without ever damaging a user's files | P1 |
| 2 | Convert video and audio between the agreed formats, remux when codecs allow, and explain every encoder that this machine cannot use | P1 |
| 3 | Keep the app LGPL-compatible, with the MP3 splitter's audio sidecar unchanged | P1 |
| 4 | Cover both tools with OpenSpec scenarios mapped to unit, integration and E2E tests in the three-OS CI | P1 |

## Locked decisions

Made by the user on 2026-12-15; phases must not reverse them.

- Splitter: lossless keyframe-snapped cut by default, plus an optional precise (re-encoded) cut.
- Converter: video to video, video to audio, audio to audio, and remux.
- Licence route: no GPL or nonfree components, no x264/x265. H.264/HEVC output uses OS encoders
  (Media Foundation, VideoToolbox, VAAPI when present). WebM (VP9/AV1 + Opus) works everywhere.
- Bundle identifier `com.innovation-labs.desktop-toolkits`; the user publishes as an individual.
- Validation, 2026-12-15:
  - the splitter offers a 360p preview copy when the webview cannot play a file;
  - the timeline shows a thumbnail strip;
  - broadcast `.ts` input (MPEG-2 video, MP2 audio) is supported.
- Standing decisions from the first plan still hold: CI-built sidecars for six targets,
  OpenSpec first, coverage report-only, E2E blocking on Windows and Linux, themes follow the system.

## Design decisions from research

Evidence: [researcher-01](./research/researcher-01-ffmpeg-video-sidecar.md),
[researcher-02](./research/researcher-02-video-preview-webview.md).

- **One time reference:** raw framecrc times in FFmpeg's `-ss` coordinates throughout Rust. The UI
  converts to `<video>` time in a single function.
- **No output may be the source file**, even after a confirmed replacement. The guard lives in the
  shared `output.rs`.
- **Second sidecar `dtk-ffmpeg-video`.** VAAPI makes the binary need `libva.so.2` at start-up, so one
  binary would break the MP3 splitter on Linux hosts without libva. Release `ffmpeg-9.1-5` stays as is.
- **External libraries:** libvpx (VP9), SVT-AV1 (AV1 encode), dav1d (AV1 decode), libopus, LAME,
  built from pinned source on all six targets and cached.
- **Frame truth comes from Rust:** one `-c copy -f framecrc` pass lists every packet's time and
  keyframe flag. Markers are frame indices.
- **Lossless cut:** one FFmpeg call per segment with `-ss` on the exact keyframe and
  `-avoid_negative_ts make_zero`. **Precise cut:** full re-encode of each segment; no smart cut.
- **Preview:** the existing asset protocol, playability decided from media events, and a fallback of
  FFmpeg still frames, a thumbnail strip and audio-only playback.
- **Timeline:** the existing wavesurfer adapter drives a `<video>`; keyframes and thumbnails are drawn
  on canvases outside wavesurfer's shadow DOM.
- **Encoder availability** is detected with a real one-frame encode, cached for the session.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Specs and housekeeping](./phase-01-start.md) | Completed |
| 2 | [Screen designs](./phase-02-screen-designs.md) | Completed |
| 3 | [Video FFmpeg sidecar](./phase-03-video-ffmpeg-sidecar.md) | Completed |
| 4 | [Media core: video splitting](./phase-04-media-core-video-splitting.md) | Completed |
| 5 | [Media core: conversion](./phase-05-media-core-conversion.md) | Completed |
| 6 | [Engines and commands](./phase-06-engines-and-commands.md) | Completed |
| 7 | [Video splitter UI](./phase-07-video-splitter-ui.md) | Completed |
| 8 | [Media converter UI](./phase-08-media-converter-ui.md) | Completed |
| 9 | [E2E and CI](./phase-09-e2e-and-ci.md) | Completed |
| 10 | [Notices, docs and release hand-off](./phase-10-linux-packaging-notices-and-docs.md) | Completed |

## Dependencies

- Phase 1 blocks every other phase. Phases 2 and 3 can then run in parallel.
- Phases 4 and 5 need phase 3 (a real video binary). Run them in order: both edit `crates/media-core/src/lib.rs`.
- Phase 6 needs phases 4 and 5. Phases 7 and 8 need phases 2 (approved designs) and 6; phase 8
  also needs phase 7, which moves the shared output and dialog components.
- Phase 9 needs phases 7 and 8. Phase 10 needs phases 3 and 9.
- Cross-plan: the first plan's phase 9 (signing and release) owns `bundle.*`, Linux package
  dependencies and the AppImage plugin allowlist. Phase 10 writes the video requirements into it.

## Inputs only the user can give

| Input | Needed by |
|-------|-----------|
| Approval of the two screen designs and mockups | End of phase 2, before phases 7 and 8 |
| Approval to push the `ffmpeg-video-9.1-N` tag, which publishes a public release | Phase 3 |
| Approval to push the branch and open the pull request | Phase 9 |

## Not in scope

Batch processing, editing beyond cutting (filters, overlays, burned-in subtitles), streaming or
downloads, GPU tuning beyond choosing an available OS encoder, GPL components, auto-update,
smart cut, live-transcoded playback, and release signing (first plan, phase 9).

## Success Criteria

- [x] Both tools appear under Multimedia and work on Windows, macOS and Linux.
- [x] A lossless split produces playable segments that start on the snapped keyframes; a precise split starts each segment within one frame of its marker.
- [x] Each converter mode produces a file whose container, codecs and duration (within tolerance) are verified by probing; remux is offered only when the codecs fit.
- [x] Unavailable encoders are explained in the UI, never silently hidden.
- [x] No run overwrites a source, replaces a file without confirmation, or leaves a partial file behind.
- [x] The video sidecar is built for six targets with no GPL or nonfree parts, smoke-tested, checksummed, with licence notices shipped and its size recorded.
- [x] OpenSpec scenarios map to passing tests; CI is green under the gating rules.

## Red Team Review

### Session — 2026-12-15
**Findings:** 38 raw, merged to 15 (15 accepted, 2 of them in part; 0 rejected)
**Severity breakdown:** 2 Critical, 11 High, 2 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Frame table normalised to the first video pts while cuts use `-ss`; peaks, silence and `<video>` use other origins, so lossless cuts land a GOP early | Critical | Accept | Phases 4, 7, 9 |
| 2 | The video build has no `mpegts` or `avi` muxer, yet lossless cuts keep the source container | Critical | Accept | Phase 3 |
| 3 | The source-overwrite guard is private to the MP3 plan; the converter could replace its source after "Replace" | High | Accept | Phases 1, 4, 5, 8 |
| 4 | `compute_peaks` forces `-f mp3`; `detect_silence` callers missing; new commands would collide with existing names | High | Accept | Phases 4, 6 |
| 5 | The frame table has no owner: plans would recompute it or trust the webview; JSON size | High | Accept | Phase 6 |
| 6 | One engine status: a slow or missing video engine blocks the MP3 splitter; about 20 consumers unlisted; reinstall text wrong for libva | High | Accept | Phases 1, 6 |
| 7 | `frame_jpeg` has no job id or concurrency cap; unbounded `width`/`t`; `-skip_frame nokey` returns the next keyframe | High | Accept | Phases 4, 6, 7 |
| 8 | Encoder probe has no timeout, runs hardware probes in parallel, caches transient failures, ignores the source's bit depth | High | Accept | Phases 4, 5, 6, 8 |
| 9 | Preview-copy deletion could take any path; start-up sweep hits other instances; exit races the encode | High | Accept | Phase 6 |
| 10 | Hostile media: no forced format for video, tags and stream facts from spoofable stderr, no dependency security policy | High | Accept | Phases 1, 4, 10 |
| 11 | `MEDIA_CORE_FFMPEG_VIDEO` and libva wired too late and in too few places; OS-encoder paths never run in CI | High | Accept | Phases 3, 5, 9 |
| 12 | FFmpeg workflow: cache key ignores the target, dispatch can publish, tag and checksum globs overlap, cached libs on release | High | Accept | Phase 3 |
| 13 | Packaging duplicated with the first plan's phase 9; licences in a second folder; the About links the wrong source; AppImage check is a denylist | High | Accept | Phase 10 |
| 14 | Processes outlive the app at exit; crash leaves multi-GB temp files | Medium | Accept in part: register every spawn, `EXIT_WAIT` above `GRACEFUL_STOP`, kill leftovers, sweep stale temp files, typed disk-full error. No Windows Job Object or `PR_SET_PDEATHSIG` (first plan's decision stands) | Phases 4, 6 |
| 15 | Duplicated code: framecrc and input-dump parsers, two fixture folders, the shared-component move under-specified | Medium | Accept in part: shared parser, one fixture folder, exact move list. The thumbnail strip stayed, by user decision | Phases 4, 7, 9 |

### Whole-Plan Consistency Sweep
- Files reread: plan.md, phase-01 to phase-10.
- Decision deltas checked: 9. These were the time reference; TS/AVI/MPEG-2 in the build; the source
  guard location; generalised commands and `probe_media`; the frame-table cache; the per-engine
  status; preview-copy ids; packaging ownership; and one fixture folder.
- Reconciled stale references: 6 (`e2e/fixtures/video`, `src-tauri/licenses/`, `docs/release.md`,
  `macos-13`, "normalise to the first video pts", "MKV-only compensation").
- Unresolved contradictions: 0.

## Validation Log

### Session 1 — 2026-12-15
**Trigger:** the plan's hard-mode validation gate, after the red team.
**Questions asked:** 4

#### Questions & Answers

1. **[Risks]** Apply the 15 merged red-team findings?
   - Options: Apply all | Review each one | Reject all
   - **Answer:** Apply all
   - **Rationale:** Two findings were critical to cut accuracy and to output formats.
2. **[Scope]** Offer a "Create 360p preview copy" when the webview cannot play a file?
   - Options: Include it | Leave it out
   - **Answer:** Include it
   - **Rationale:** Research had left it as a product decision.
3. **[Scope]** Show a thumbnail strip on the splitter timeline?
   - Options: Include it | Leave it out
   - **Answer:** Include it
   - **Rationale:** The scope reviewer had raised it as unrequested.
4. **[Scope]** Support broadcast `.ts` recordings (MPEG-2 video, MP2 audio)?
   - Options: Yes, include them | No
   - **Answer:** Yes, include them
   - **Rationale:** Adds two decoders (about 1 MB) to the video build.

#### Confirmed Decisions
- Preview copy, thumbnail strip and broadcast TS are in scope.
- AV1 encoding stays: the user's licence-route answer named VP9/AV1 for WebM.

#### Verification Results
- **Tier:** Full (10 phases); the red-team reviewers carried the four roles.
- **Claims checked:** 22 (Fact Checker) plus caller lists for 7 interface changes (Contract Verifier).
- **Verified:** 18 | **Failed:** 2 | **Unverified:** 2
- Both failures are fixed in the plan: the source guard is not in `naming.rs`, and the licence folder
  is `src-tauri/resources/licenses/`. The unverified claims (CI run 49245028807; `dump.c` printing
  metadata keys unfiltered) are covered by design: the run is green per `gh run view`, and stream
  facts no longer come from stderr alone.

#### Impact on Phases
- Phase 1: scenarios for TS input, thumbnails, the converter's source guard and engine reasons; security principle amendments.
- Phase 3: MPEG-2 and MP2 decoders, TS and AVI muxers, container round-trip smoke test.
- Phases 4 to 10: red-team fixes as listed above.

## Code Review — 2026-12-16

An independent review of the whole branch, after phase 10, found one high finding, three medium and
seven low. It found no path that overwrites or deletes a user's file without confirmation.

- **High.** Precise cuts dropped the frame on each marker: the input seek's slack pushed it before
  the output's start. Fixed in `8b8ffb2`. The precise-cut test now checks exact frame counts per
  part, which the old cut fails.
- **Medium.** All three fixed, with tests (`plans/.../reports/developer-review-fixes.md`):
  - **Output-folder scope:** picking an output folder through the JavaScript dialog widened the
    asset scope to the whole folder. Folders are now picked in Rust.
  - **Probe limits:** `probe_media` had no time limit. Probes now give up after 60 s (video) or
    10 min (MP3, `b2fa79c`).
  - **Failed opens:** a failed open left the open video's frame table stuck.
- **Low, fixed:**
  - cancelling no longer waits 3 s for nothing (`-nostdin` with piped stdin);
  - deleting a preview copy no longer blocks the main thread;
  - stale temporary files are swept only after 10 minutes without writes, for shared folders;
  - a remux now lists cover art it leaves out.
- **Low, accepted:**
  - a rename race on file systems without hard links (existing MP3 logic);
  - an encoder probe overlapping a job (harmless);
  - a preview-folder race between two instances starting at once (only the copy fails).

Final CI run 49756409972, on `b2fa79c`, was green on every job: lint, unit on five platforms and
E2E on three. Both OpenSpec changes are archived.
