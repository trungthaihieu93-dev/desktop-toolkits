---
phase: 8
title: "Phase 8: E2E and CI"
status: in-progress
priority: P1
effort: "3d"
dependencies: [7]
---

# Phase 8: E2E and CI

## Overview

Add end-to-end tests that drive the real built app on Windows, macOS and Linux, finish the
CI workflow with the agreed gating and coverage reporting, and archive the OpenSpec changes
once the tests prove the specified behaviour.

<!-- Updated: Red Team 2026-12-13 - E2E build wiring, test-code isolation, deterministic cancel test, named CI jobs, fixture location -->
<!-- Updated: Validation Session 1 - six release targets; arm64 test jobs report without blocking -->

## Context

- Research: [researcher-02](./research/researcher-02-testing-frontend-openspec.md), sections A and B5.
- The stable `@wdio/tauri-service@1.5.1` requires WebdriverIO v9, not v10. Follow the docs
  at the `wdio-tauri-service@v1.5.1` tag, because the `main` branch documents the 2.x prerelease.
- The embedded WebDriver server exists only in debug builds made by the Tauri CLI.
- macOS embedded E2E is about four months old and has an open issue where a script may run
  more than once. The user decided macOS E2E reports without blocking.
- Native dialogs and OS drag-and-drop cannot be driven by WebDriver.
- The `lint` and `unit` jobs already fetch FFmpeg and set `MEDIA_CORE_FFMPEG` (phases 4 and 5).

## Requirements

### E2E build

- E2E uses `@wdio/tauri-service@1.5.1`, `webdriverio` and `@wdio/cli` at v9, the embedded
  provider on all three systems, and Mocha.
- Test-only code never ships:
  - The two WebDriver crates sit behind an `e2e` cargo feature.
  - `src-tauri/tauri.e2e.conf.json`, passed with `--config`, sets `withGlobalTauri`, sets
    `app.security.capabilities` to the default capability plus the E2E one, and sets
    `build.beforeBuildCommand` to `pnpm build:web:e2e`. [UNVERIFIED] how `--config` merges
    an array value; the risk section covers the fallback.
  - `build:web:e2e` runs `vite build --mode e2e`, and `.env.e2e` sets `VITE_E2E=1`, so the
    frontend imports `@wdio/tauri-plugin` only in that mode.
  - The E2E capability file lives in `src-tauri/capabilities-e2e/`, outside the default
    capability folder, and the main config lists its capabilities explicitly (phase 6).
- `build:e2e` is `tauri build --debug --features e2e --config src-tauri/tauri.e2e.conf.json`
  (flags confirmed against the 2.13.1 CLI help).

### Specs

- E2E selects files and folders by mocking `plugin:dialog|open` and `plugin:dialog|save`
  with `browser.tauri.mock()`, then lets the real commands and the real sidecar do the work.
- Fixtures are read from `crates/media-core/tests/fixtures/`.
- Outputs are written to a fresh temporary folder per test and checked from Node: file
  count, file names and non-zero sizes. Audio correctness is already proven in phase 5.
- Specs cover: shell launch, catalogue and navigation, About dialog; manual split; silence
  split; interval and equal-parts split; cancel; conflict prompt; a non-MP3 file; an
  unwritable folder.
- The cancel spec splits the 30-second fixture into 300 equal parts and cancels when the
  first segment is reported, then asserts a cancelled result, fewer than 300 files and no
  temporary file. It does not depend on clicking within a time window.
- No test is skipped or retried silently; retries, if any, are visible in the report.

### CI

- Job names, used for branch protection: `lint`, `unit (windows)`, `unit (macos)`,
  `unit (linux)`, `e2e (windows)`, `e2e (linux)`, `e2e (macos)`.
- Required checks, per the user's decision: all of the above except `e2e (macos)`, which
  runs with `continue-on-error`.
- `unit (windows-arm64)` and `unit (linux-arm64)` run the Rust and frontend unit tests on
  GitHub's `windows-11-arm` and `ubuntu-22.04-arm` runners and report without blocking.
  They run without Rust coverage, which `cargo-llvm-cov` does not support on Windows arm64.
  macOS x64 has no test job and is covered by the package smoke test in phase 9.
- Coverage from `cargo llvm-cov` and Vitest is uploaded as artefacts and summarised in the
  job summary. No thresholds, no `--fail-under`, no external coverage service.
- A failing E2E run uploads its logs and screenshots.
- Third-party actions are pinned to commit SHAs.

## Files to Create / Modify

- Create: `wdio.conf.ts`, `e2e/tsconfig.json`
- Create: `e2e/helpers/app.ts` (dialog mocks, temporary folders, fixture paths)
- Create: `e2e/specs/app-shell.spec.ts`, `splitter-manual.spec.ts`, `splitter-silence.spec.ts`, `splitter-interval.spec.ts`, `splitter-cancel.spec.ts`, `splitter-errors.spec.ts`
- Create: `src-tauri/tauri.e2e.conf.json`, `src-tauri/capabilities-e2e/e2e.json`, `.env.e2e`
- Modify: `src-tauri/Cargo.toml` (`e2e` feature and the two crates), `src-tauri/src/lib.rs` (plugin registration under the feature)
- Modify: `src/main.tsx` (conditional import), `package.json` (`build:web:e2e`, `build:e2e`, `test:e2e`)
- Modify: `.github/workflows/ci.yml` (E2E matrix, arm64 unit jobs, coverage, artefacts, summary)
- Modify: `docs/development.md` (test layers, running E2E locally, fixtures, required checks)
- Modify: `openspec/` (archive both changes into `openspec/specs/`)

## Implementation Steps

1. Add the WebDriver crates behind the `e2e` feature, the config overlay, the capability
   file, `.env.e2e`, the conditional frontend import and the three package scripts.
2. Write `wdio.conf.ts` pointing at `target/debug/desktop-toolkits[.exe]`, with one instance
   and the timeouts from the research.
3. Write the helpers, then the shell spec, and get it green locally on Windows.
4. Write the splitter specs.
5. Extend `ci.yml`: the E2E matrix fetches FFmpeg, builds with `build:e2e`, and runs
   `test:e2e` (under `xvfb-run -a` on Linux, with GStreamer's "good" plugins installed).
6. Add the arm64 unit jobs and the coverage steps, and write both summaries to the job summary.
7. Run the workflow ten times on each system and record pass rates in this phase file.
8. Map every scenario in both OpenSpec changes to a test name, close gaps, then archive the
   changes with the archive skill and run `pnpm spec:validate`.
9. Update `docs/development.md`, and give the user the list of required checks to set in
   branch protection, a repository setting only the owner can change.

## Todo

- [x] `e2e` feature, config overlay, capability, Vite mode and conditional import
- [x] Release-style build proven free of test code (see Verification)
- [x] `wdio.conf.ts` and helpers
- [ ] Shell spec and splitter specs green on Windows and Linux (Windows: 14 of 14 tests in 7 spec files pass; Linux waits for the first CI run)
- [ ] macOS E2E running and reporting (job written; waits for the first CI run)
- [x] CI jobs named as listed, gating as decided, logs and screenshots on failure (actionlint clean; not yet run on GitHub)
- [x] arm64 unit jobs written, non-blocking (not yet run on GitHub)
- [x] Coverage artefacts and job summary for Rust and frontend, no thresholds (summary script checked on sample reports)
- [ ] Ten-run pass rates recorded per system (needs the GitHub repository)
- [ ] Every spec scenario mapped to a test (done: `plans/reports/scenario-test-map.md`, all automatable gaps closed); both changes archived (waits for Linux E2E and the six-target FFmpeg build); `spec:validate` green
- [x] `docs/development.md` updated; required-checks list handed to the user

## Implementation Notes

Deviations from the requirements above, each forced by what was found:

- **WebDriver packages.** The stable 1.5.1 crates pull GTK crates that downgrade Tauri to
  2.11.6 and break the build. Used the 2.0 prereleases instead, pinned exactly:
  `@wdio/tauri-service@2.0.0-next.2`, `@wdio/tauri-plugin@2.0.0-next.1`, crates
  `tauri-plugin-wdio` and `tauri-plugin-wdio-webdriver` `=2.0.0-next.1`. The Tauri lockfile entries
  were restored to 2.13.1; the lockfile diff only adds packages.
- **Capability.** Declared inline in `src-tauri/tauri.e2e.conf.json` rather than in a
  `capabilities-e2e/` file; `--config` replaced the capability list as hoped, so the fallback in
  the risk section was not needed.
- **Vite mode.** `src/main.tsx` checks `import.meta.env.MODE === "e2e"` directly; no `.env.e2e`
  file (and none of the dotenv-style names the repository's tooling guards).
- **pnpm build scripts.** `pnpm-workspace.yaml` allows `esbuild`'s install script and denies the
  unused `edgedriver` and `geckodriver` downloads.

Real bugs the end-to-end run found, which unit tests could not:

- Opening any MP3 blanked the window: an effect zoomed the waveform before wavesurfer had
  decoded its data, and wavesurfer throws. The adapter now holds the zoom until the `decode`
  event (`waveform-adapter.test.ts`).
- The release CSP blocked wavesurfer's shadow-root stylesheet (the waveform overlapped the
  transport and panels) and Radix's scroll-lock style. The dev CSP allows inline styles, so it
  never showed in development. Fixed with Tauri's style nonce (`src/lib/style-nonce.ts`); the
  test build records CSP violations and the specs assert there are none.
- The interval spec expected 3 files from a 30.04 s file every 10 s; the app correctly made 4
  (the 0.05 s remainder is its own part, as the spec's scenario says). The test now uses 12 s.

Test harness findings: a reload inside `browser.execute` never returns, so `openSplitter`
schedules it; the embedded driver cannot click into a shadow root, so `clickWaveformAt` dispatches
on wavesurfer's element; bare `*=text` selectors match links only, which had made the
"waveform built" wait pass vacuously.

Windows timings, debug build, two-hour 128 kb/s file: details 1.5 s, waveform 4.8 s, 20-part
split 3.9 s. Full suite: 46 s.

## Verification

- `pnpm build:e2e && pnpm test:e2e` passes locally on Windows.
- For a normal `pnpm tauri build`: `cargo tree -p desktop-toolkits -e normal` lists no `wdio`
  crate, `tauri.conf.json` has `withGlobalTauri` unset, and searching the built frontend
  bundle for `wdio` finds nothing.
- A CI run shows required jobs green, `e2e (macos)` present and non-blocking, and a
  coverage table in the summary.
- `pnpm exec openspec list --specs` shows `app-shell` and `mp3-splitter`; no active change remains.

## Success Criteria

The real app is driven through every split mode in CI on three systems under the agreed
gating, coverage is visible on every run, no test code reaches a release build, and the
archived specs match tested behaviour.

## Risk Assessment

- **Windows or Linux E2E is flaky.** Signal: under 9 of 10 runs pass on a required system.
  Response: fix the cause; do not add silent retries or relax gating without asking the user.
- **macOS E2E is unstable.** Expected. Signal: failures tied to runner images. Response:
  keep it non-blocking, record the pass rate, and report it to the user.
- **`@wdio/tauri-service` 2.0 becomes `latest` mid-project.** Response: stay on the pinned
  1.5.1 for this plan; migration is a separate change.
- **The debug binary cannot find Tauri's Linux media plugin.** Signal: playback assertions
  fail only on Linux. Response: keep E2E assertions on split results, which do not need
  playback, and check Linux playback by hand in phase 9's release candidate test.
- **`--config` does not replace the capability list as expected.** Signal: the `e2e` build
  fails on unknown permissions, or the app lacks the WebDriver permissions. Response: generate
  a complete E2E config file from the main one and pass that instead of an overlay.
