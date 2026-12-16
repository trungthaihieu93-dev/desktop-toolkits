---
phase: 9
title: "Phase 9: E2E and CI"
status: completed
priority: P1
effort: "4d"
dependencies: [7, 8]
---

# Phase 9: E2E and CI

<!-- Updated: Red Team 2026-12-15 - one fixture folder, video sidecar wired in phase 3, time-origin E2E, libva on every Linux job -->

## Overview

Run both tools end to end on the real app on Windows, Linux and macOS:

- add video fixtures;
- make Linux CI able to play asset video;
- extend unit and integration CI to the video sidecar;
- close the OpenSpec changes once every scenario maps to a passing test.

## Context

- Research: [researcher-02](./research/researcher-02-video-preview-webview.md) Q6 and
  [researcher-01](./research/researcher-01-ffmpeg-video-sidecar.md) Q8.
- **Linux blocker:** `pnpm build:e2e` builds with `--no-bundle` and without `cfg(dev)`, so Tauri does
  not put `libgsttauriasset.so` on `GST_PLUGIN_PATH`. `asset://` media therefore does not play in
  today's Linux E2E build.
- Existing pieces: `.github/workflows/ci.yml` (jobs `lint`, `unit (...)`, `e2e (...)`),
  `e2e/helpers/app.ts`, `e2e/specs/*`, `scripts/fixtures/generate-mp3-fixtures.sh`,
  `plans/reports/scenario-test-map.md`.

## Requirements

- **Fixtures.** There is one folder, `crates/media-core/tests/fixtures/video/`, created in phase 4.
  This phase only adds what E2E needs to it.
  - `scripts/fixtures/generate-video-fixtures.sh` generates the VP9/Opus WebM and the AV1, AAC, MP3,
    FLAC, WAV and Opus fixtures with `dtk-ffmpeg-video` from `testsrc2` and `sine`. Each is 2 to 10 s
    long, with a short GOP and an audio gap for the silence test.
  - The committed fixtures (H.264, HEVC, MPEG-4 Part 2, AC-3, MPEG-2 TS, and the audio-leading and
    no-edit-list files) already exist from phase 4. E2E reuses them.
- **CI, unit jobs.**
  - Phase 3 already wired both sidecars, `MEDIA_CORE_FFMPEG_VIDEO`, libva on every Linux job and the
    CI assertion. This phase only checks that the macOS unit job runs the OS-encoder conversion
    (phase 5) instead of skipping it.
- **CI, Linux E2E.**
  - Install `gstreamer1.0-plugins-good` and `gstreamer1.0-gl`.
  - Obtain `libgsttauriasset.so`, either built from `tauri-apps/tauri-gstreamer-plugin` at a pinned
    commit or extracted by a deb bundle step. Pick whichever is simpler; the other is the fallback.
  - Export `GST_PLUGIN_PATH`, and fail loudly with
    `gst-inspect-1.0 vpxdec matroskademux opusdec tauriasset` when a plugin is missing.
  - Do not install `gstreamer1.0-libav`, so CI mirrors a minimal install.
- **E2E specs.** Assertions use media state, never pixels.
  - `video-splitter-playback.spec.ts`: on the WebM, `loadeddata`, `videoWidth`, a seek to frame n
    confirmed by `requestVideoFrameCallback`, and `play()` while muted.
  - `video-splitter-time-origin.spec.ts`: on the audio-leading MKV, and on the B-frame MP4 without
    an edit list where the engine plays it, the `mediaTime` after a seek to frame n matches Rust's
    frame table through `media-time.ts`.
  - `video-splitter-fallback.spec.ts`: the AVI shows the fallback with a still frame; the preview
    copy is made and plays.
  - `video-splitter-lossless.spec.ts`: markers, the snapped shifts shown, the split, the files
    written, then probed by a test helper.
  - `video-splitter-precise.spec.ts`: a VP9 source, precise cut, each segment starting within one
    frame of its marker.
  - `video-splitter-cancel.spec.ts` and the conflict prompt.
  - `media-converter-video.spec.ts`: WebM VP9, plus remux from MKV to MP4 offered and done.
  - `media-converter-audio.spec.ts`: video to Opus and FLAC to MP3.
  - `media-converter-encoders.spec.ts`: the H.264 option shows its availability. Where it is
    unavailable, as on Windows Server runners, the reason is shown.
  - Every spec asserts no CSP violations.
  - The H.264 MP4 playback check is non-blocking on Windows until the runner's AAC support is known.
    It is expected to fall back on Linux.
- **Close-out.** Update the scenario-test map. Tick the OpenSpec tasks, archive both changes, and run
  `pnpm spec:validate`.

## Files to Create / Modify

- Create: `scripts/fixtures/generate-video-fixtures.sh`, the E2E specs above (fixtures live in `crates/media-core/tests/fixtures/video/`)
- Modify: `.github/workflows/ci.yml`, `e2e/helpers/app.ts` (video helpers: wait for media state, frame time), `wdio.conf.ts` if fixtures need setup, `plans/reports/scenario-test-map.md`, `openspec/changes/add-{video-splitter,media-converter}/tasks.md`

## Implementation Steps

1. Generate and commit the fixtures; write the README.
2. Add the E2E helpers and specs. Run them on Windows with `pnpm build:e2e`, then `pnpm test:e2e`.
3. Extend the Linux E2E job with the GStreamer asset plugin and its check.
4. Ask the user before pushing the branch and opening the pull request. Then watch CI and fix any
   failures.
5. Map the scenarios, tick the tasks, archive the changes, and validate.

## Todo

- [x] Fixtures generated and committed
- [x] E2E specs passing on Windows locally
- [x] Linux asset-media fix in CI
- [x] Unit and integration CI use the video sidecar
- [x] CI green under the gating rules
- [x] Scenario map complete; OpenSpec tasks ticked (archiving moved to phase 10, after its About credits)

## Implementation notes

- **Fixtures.** E2E needs only three new files, made with the published LGPL video sidecar by
  `scripts/fixtures/generate-e2e-media-fixtures.sh`: `vp9-opus.webm` (10 s, 320x180, 1 s GOP,
  246 KB), `audio-first.webm` (audio 0.5 s ahead, so the time-origin check runs where H.264 does
  not play) and `tagged-cover.flac`. The AV1, AAC, MP3, WAV and Opus inputs the plan listed are
  generated inside `convert_integration.rs`, so none were committed.
- **Helpers.** `e2e/helpers/video.ts` reads the preview's media state, records presented frames
  with `requestVideoFrameCallback`, and fetches Rust's frame table through the app's own
  `frame_table` command, decoded by `decodeFrameTable`; the specs then use `media-time.ts` and
  `frame-navigation.ts` directly (the e2e tsconfig maps `@/`). `e2e/helpers/media.ts` probes
  written files with the bundled video sidecar. `app.ts` gained `openTool`, an `openFile` per tool,
  `outputsIn` by extension, `option` for radio groups and `convertAndWait`.
- **Linux asset media.** A deb bundle step did extract the plugin, but `tauri bundle` also patched
  the test binary's bundle type to "deb". CI now downloads the release the CLI bundles
  (`gst-plugin-tauri-v0.0.2`, SHA256 pinned, built from tauri-gstreamer-plugin@17eb91d) and sets
  `GST_PLUGIN_PATH`. The element check uses `vp9dec`: `vpxdec` is not an element name (the vpx
  plugin provides `vp8dec`/`vp9dec`).
- **Spikes settled in CI.** `createImageBitmap` of FFmpeg stills runs under the release CSP on all
  three webviews (fallback spec); frame seeks land on the named frame on macOS too. Windows Server
  decodes H.264 and AAC, so H.264 playback is now required on Windows; H.264 encoding works there
  through Media Foundation, HEVC does not (its reason is shown). Linux CI has no VAAPI device, so
  both OS encoders show "unavailable" with the reason.
- **macOS unit job.** `encodes_mp4_with_the_operating_systems_h264_encoder` runs and passes on
  `unit (macos)` and fails there rather than skip when VideoToolbox does not encode.
- **No app code changed**: E2E found no bug.

Report: [developer-phase-09-e2e-and-ci.md](./reports/developer-phase-09-e2e-and-ci.md).

## Verification

- Local: `pnpm build:e2e` and `pnpm test:e2e` on Windows.
- CI: `e2e (windows)` and `e2e (linux)` green; `e2e (macos)` reported.

## Success Criteria

Every scenario in both changes maps to a passing test, and both changes are archived.

## Risk Assessment

- **WebKitGTK under Xvfb fails to decode VP9 even with plugins-good.** Signal: the playback spec
  times out on Linux. Response: add Mesa or GL packages. If that still fails, make the Linux playback
  check non-blocking, keep the fallback specs blocking, and tell the user.
- **The asset plugin path breaks when Tauri updates.** Response: pin the plugin commit, and add a
  comment linking Tauri's `app.rs` logic.
