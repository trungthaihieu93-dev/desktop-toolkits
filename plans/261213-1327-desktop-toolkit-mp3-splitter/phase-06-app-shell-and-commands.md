---
phase: 6
title: "Phase 6: App shell and commands"
status: in-progress
priority: P1
effort: "2.5d"
dependencies: [3, 5]
---

# Phase 6: App shell and commands

## Overview

Build the app shell (category sidebar, tool catalogue, routing, About dialog), the static
tool registry, and the Tauri command layer that exposes `media-core` to the frontend,
proven by one vertical slice: open an MP3 and show its probed details.

<!-- Updated: OpenSpec spec 2026-12-13 - About dialog content delivered in this phase -->
<!-- Updated: Red Team 2026-12-13 - job id contract, exit cleanup, backend validation, hand-written IPC wrappers, registry type location -->
<!-- Updated: Validation Session 1 - themes follow the system setting, no in-app switch -->

## Context

- Research: [researcher-01](./research/researcher-01-ffmpeg-sidecar-distribution.md) sections B4 and B5;
  [researcher-02](./research/researcher-02-testing-frontend-openspec.md) sections B4, B6 and C8.
- Spec: `openspec/changes/add-app-shell/`. Design: `.design/screens/app-shell.md`.
- Rust spawns FFmpeg directly, so the shell plugin and its capabilities are not needed.
- Typed IPC uses hand-written TypeScript wrappers. The generator `tauri-specta` is still a
  release candidate, and seven commands do not justify it.
- Threat model: the webview loads only the app's bundled content under a `'self'` CSP, and
  tag text is rendered as text. The backend still validates every argument, because a path
  built from a tag or a template is the realistic way a bad path reaches it.

## Requirements

### Engine and jobs

- The FFmpeg path is resolved once at startup as `external_bin_dir()` joined with
  `dtk-ffmpeg[.exe]`, checked with `-version`, and held in managed state. If the check
  fails the shell shows the engine-missing error and tools are disabled. A release build
  never falls back to an FFmpeg on `PATH`.
- Every long operation (peaks, silence detection, split) takes a job id that the frontend
  generates. Registering the id's cancellation token is the first synchronous step of the
  command, before any await.
- `cancel_job(id)` cancels a registered job. For an id not yet registered it leaves a
  short-lived tombstone, so a job that registers afterwards starts cancelled.
- A registry entry is removed when its job ends for any reason; tombstones expire.
- On app exit the handler cancels every job and waits, with a bound, for the child
  processes to end before the process exits.

### Commands

- Commands in `src-tauri/src/commands/mp3_splitter.rs` are thin: validate input, call
  `media-core`, map the result. Commands: `probe_audio`, `compute_peaks`, `detect_silence`,
  `generate_markers`, `build_split_plan`, `execute_split`, `cancel_job`.
- `execute_split` receives markers, naming options, the output folder and an overwrite
  flag, and builds and validates the plan itself in Rust. It never executes a plan sent
  back from the webview. If the plan has conflicts and the flag is off, it returns them
  without writing anything.
- The input must be an existing file and the output folder an existing directory; both are
  checked in Rust. Output names come only from `media-core`.
- `execute_split` streams progress over a `tauri::ipc::Channel<T>` command argument, paired
  with a `Channel` object on the JavaScript side, and long work never blocks the main thread.
- `media-core` errors map to one serialisable `AppError { code, message, detail }`.

### Frontend boundary

- The frontend calls commands only through `src/lib/ipc/`: `types.ts` mirrors the Rust
  data types and `commands.ts` wraps each `invoke`. The E2E suite in phase 8 exercises
  every command through the real boundary, which is what catches a mismatch.
- Plugins are limited to file dialog and reveal-in-folder, with the narrowest permissions
  their documentation offers. [UNVERIFIED] exact permission identifiers; take them from the
  plugin docs for the installed versions.
- `tauri.conf.json` lists the app's capabilities explicitly in `app.security.capabilities`.
  Once that list is set only the listed capabilities are used, so a capability file added
  to the folder is not loaded by accident.
- Local audio plays through the asset protocol: `protocol-asset` feature on, CSP gains
  `media-src 'self' asset: http://asset.localhost`, and the scope admits only the file the
  user opened. [UNVERIFIED] the 2.13 API for adding one file to the scope at runtime; if none
  exists, stop and ask the user before widening the static scope. On Linux, Tauri's media
  plugin reads the requested file directly and is not limited by this scope; that is
  recorded in `.principles/security.md` as a known platform difference.

### Shell

- The tool registry, `src/tools/registry.ts`, exports the `ToolDefinition` type
  (`id`, `category`, `title`, `description`, `icon`, lazy `component`) and the array of
  tools. The shell renders categories, catalogue and routes from it and knows no tool by name.
- The shell matches the approved design: sidebar, catalogue, About dialog. The About dialog
  shows the version, an FFmpeg credit, the LGPL 2.1 text bundled into the frontend build, and
  a link to the FFmpeg source; phase 9 also ships the text as a file in each installer. Light and dark
  themes follow the operating system setting through CSS; there is no in-app switch.

## Extension trace

The registry and the command layer are the boundary every later tool shares. Traced with a
credible second tool, an MP3 joiner:

- Stays stable: `ToolDefinition`, the shell, the job registry, `AppError`, the FFmpeg runner
  with progress and cancel, and the sidecar itself.
- Must change: one new `media-core` module, one new `commands/<tool>.rs`, one new
  `src/tools/<tool>/` folder, one registry entry, new wrappers in `src/lib/ipc/`, and one
  OpenSpec capability. If the tool needs an FFmpeg component the minimal build lacks, the
  flags file and build revision change too.
- Proof in this phase: a Vitest test registers a tool defined only in the test and asserts
  the catalogue, sidebar and route all render it with no change to `src/app/`; the ESLint
  rule from phase 2 stops the shell importing anything under `src/tools/` except the registry.
- Cost of the seam: one registry module and one lint rule. No plugin loader, no dynamic
  discovery, no configuration layer.

## Files to Create / Modify

- Create: `src-tauri/src/engine.rs` (FFmpeg path resolution and startup check)
- Create: `src-tauri/src/jobs.rs` (job registry)
- Create: `src-tauri/src/error.rs` (`AppError`)
- Create: `src-tauri/src/commands/mod.rs`, `src-tauri/src/commands/mp3_splitter.rs`
- Create: `src/lib/ipc/types.ts`, `src/lib/ipc/commands.ts`, `src/lib/ipc/index.ts`
- Create: `src/tools/registry.ts`
- Create: `src/tools/mp3-splitter/index.ts`, `src/tools/mp3-splitter/mp3-splitter-page.tsx` (slice: open file, show probe result)
- Create: `src/app/app-shell.tsx`, `src/app/sidebar.tsx`, `src/app/tool-catalogue.tsx`, `src/app/router.tsx`, `src/app/about-dialog.tsx`, `src/app/engine-error.tsx`
- Create: test files beside each of the above (`*.test.tsx`, Rust `#[cfg(test)]` modules)
- Create: `docs/architecture.md` (crate boundaries, IPC flow, job lifecycle, how to add a tool)
- Modify: `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`
- Modify: `src/App.tsx`, `package.json`, `.principles/security.md`

## Implementation Steps

1. Add `media-core`, the dialog and opener plugins, and the `protocol-asset` feature.
   Run `pnpm ffmpeg:fetch`.
2. Implement `engine.rs`, `jobs.rs` and `error.rs` with unit tests: removal on success,
   failure and cancel; cancel before registration; tombstone expiry; exit cleanup.
3. Implement the commands with argument validation and register them.
4. Write `src/lib/ipc/` to mirror the Rust types and commands.
5. Set the explicit capability list, the CSP and the asset protocol configuration.
6. Build the registry and the shell components from the design, with Vitest tests using `mockIPC`.
7. Build the vertical slice: the splitter page opens a file through the dialog, calls
   `probe_audio` and shows duration, sample rate, bitrate and tags.
8. Write `docs/architecture.md`, including the steps to add a tool from the extension trace.

## Todo

- [x] Engine resolution and startup check, with the engine-missing screen
- [x] Job registry with frontend-supplied ids, tombstones and exit cleanup, unit-tested
- [x] `AppError` mapping for every `media-core` error
- [x] Seven commands implemented with Rust-side validation; progress over a channel
- [x] `execute_split` rebuilds the plan in Rust and returns conflicts without writing
- [x] Hand-written `src/lib/ipc/` wrappers and types
- [x] Explicit capability list, CSP and asset protocol limited to what the app uses
- [x] Tool registry and shell built to the approved design, themes following the system
- [x] Registry test proving a test-only tool renders with no shell change
- [ ] Vertical slice works in `pnpm tauri dev` on the developer's machine (shell and engine check confirmed in the running app; opening a file through the native dialog is covered by component tests now and by E2E in phase 8)
- [x] `docs/architecture.md` written and checked against the code

## Verification

- `cargo test --workspace` and `pnpm test` pass.
- `pnpm tauri dev`: the catalogue lists Multimedia with MP3 Splitter; opening a fixture MP3
  shows its details; renaming the sidecar file produces the engine-missing screen.
- Closing the app during a long peaks run leaves no `dtk-ffmpeg` process (checked in the
  process list).
- The capabilities file contains no `shell:` permission and no wildcard file-system scope.
- A unit test calls `execute_split` with an output folder that does not exist and with
  markers out of range, and gets a validation error for each.

## Success Criteria

The shell renders entirely from the registry, every `media-core` operation is reachable
through a typed, validated command, jobs can always be cancelled and never outlive the
app, and the open-and-probe slice works end to end.

## Risk Assessment

- **Hand-written types drift from the Rust types.** Signal: an E2E test fails on a field
  that is undefined or misnamed. Response: fix `types.ts`. If drift recurs more than twice,
  ask the user whether to adopt a generator.
- **Asset-protocol seeking fails in one webview engine.** Signal: phase 7 playback cannot
  seek on a large file on that system. Response: stop and replan playback for that system
  with the user; splitting itself is unaffected because it never uses the webview's audio.
- **Linux playback needs GStreamer's MP3 plugin.** Signal: no audio on Linux. Response:
  declare the plugin package as a dependency (phase 9) and install it in CI (phase 8).
- **The exit handler cannot block long enough.** Signal: the process-list check finds a
  surviving child. Response: `kill_on_drop` from phase 5 is the backstop; shorten the wait
  and kill immediately on exit.

## Implementation notes (2026-12-13)

- Resolved from the installed crate source: `tauri::utils::platform::external_bin_dir()`,
  `Manager::asset_protocol_scope().allow_file()` (so the static scope stays empty and each opened
  file is allowed when probed), and `tauri::ipc::Channel<T>`. Tauri's build validated the
  permission identifiers `dialog:allow-open`, `opener:allow-reveal-item-in-dir` and
  `opener:allow-open-url` (scoped to `https://ffmpeg.org/*` for the About dialog's source link).
- `execute_split` takes the file names the user confirmed for replacement, not a boolean, so a
  file that appears between the conflict prompt and the click is never replaced.
- An eighth command, `engine_status`, serves the startup check; probed details are cached per file
  (size and modification time) so plan previews do not re-probe.
- The About dialog reads FFmpeg's version and source URL from `scripts/ffmpeg/ffmpeg-version.conf`
  and the LGPL text from `src-tauri/resources/licenses/lgpl-2.1.txt`, the file phase 9 ships.
- Routing is hash-based (`src/app/router.ts`), so navigation uses real links.
- Tests: 21 Rust tests in the app crate (including conflict confirmation against real FFmpeg) and
  30 Vitest tests. A component test caught a real accessibility bug: the About dialog's name read
  "AboutDesktop Toolkits".
