---
title: "Desktop toolkit app with MP3 splitter"
description: "Build a public cross-platform Tauri 2 toolkit app whose first tool splits MP3 files without re-encoding."
status: pending
priority: P1
effort: "26.5d"
branch: multimedia-toolkits
tags: [feature, frontend, backend, infra]
blockedBy: []
blocks: []
created: 2026-12-13
---

# Desktop toolkit app with MP3 splitter

## Overview

Build a public cross-platform Tauri 2 toolkit app whose first tool splits MP3 files without re-encoding.
The app, named "Desktop Toolkits", is one shell with a tool catalogue grouped by category;
multimedia is the first category. The repository starts empty, so this plan also sets up
the workspace, the agent-facing specs, design and principles, the test suites, and the
signed release pipeline.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Split an MP3 by manual markers, by detected silence, or by fixed interval or equal parts, losslessly and without ever damaging a user's files | P1 |
| 2 | One app shell with a category-grouped tool catalogue that a second tool can join without shell changes | P1 |
| 3 | Agent-ready repository: `AGENTS.md`, `openspec/`, `.design/`, `.principles/` | P1 |
| 4 | Unit, integration and E2E suites in a three-OS CI matrix, with coverage reported | P1 |
| 5 | Signed Windows installers, notarized macOS builds and Linux packages for six targets from a release workflow | P1 |

## Locked decisions

Made by the user on 2026-12-13; phases must not reverse them.

- FFmpeg is bundled as a Tauri sidecar. It is built in CI from source for every target
  with one minimal audio-only LGPL 2.1 recipe, and licence notices ship with the app.
- Cutting is stream copy only, so cuts land on MP3 frame boundaries (about 26 ms).
- All three split modes are in the first version.
- Specs live in `openspec/`, design in `.design/`, coding principles in `.principles/`.
  These are an approved exception to the rule that Markdown lives only in `plans/` and `docs/`.
- UI design is produced with the `/ak-ui-ux-pro-max` skill. Light and dark themes follow
  the operating system setting; there is no in-app switch.
- Coverage is reported with no blocking threshold. E2E blocks merges on Windows and Linux;
  macOS E2E runs and reports without blocking.
- Six release targets: Windows x64 and arm64, macOS arm64 and x64, Linux x64 and arm64.
- Linux ships as deb, rpm and AppImage.
- The repository is public on GitHub; CI, FFmpeg binaries and releases use GitHub.
- OpenSpec owns what changes (specs and change proposals); `plans/` owns execution phases.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Workspace scaffold and tooling](./phase-01-start.md) | Pending |
| 2 | [Agentic layer and specs](./phase-02-agentic-layer-and-specs.md) | Pending |
| 3 | [Design system](./phase-03-design-system.md) | Pending |
| 4 | [FFmpeg sidecar provisioning](./phase-04-ffmpeg-sidecar-provisioning.md) | Pending |
| 5 | [Media core engine](./phase-05-media-core-engine.md) | Pending |
| 6 | [App shell and commands](./phase-06-app-shell-and-commands.md) | Pending |
| 7 | [MP3 splitter UI](./phase-07-mp3-splitter-ui.md) | Pending |
| 8 | [E2E and CI](./phase-08-e2e-and-ci.md) | Pending |
| 9 | [Signing and release](./phase-09-signing-and-release.md) | Pending |

## Dependencies

- Phase 1 blocks every other phase. Phases 2 and 4 can then run in parallel.
- Phase 3 needs phase 2 (screens follow the specs) and ends with the user approving mockups.
- Phase 5 needs phase 4 (a real FFmpeg binary) and phase 2 (the splitter spec).
- Phase 6 needs phases 3 and 5. Phase 7 needs phase 6. Phase 8 needs phase 7.
- Phase 9 needs phases 4 and 8.
- Research is in [research/](./research/); reviewer reports are in [reports/](./reports/).

## Inputs only the user can give

| Input | Needed by |
|-------|-----------|
| Public GitHub repository created | End of phase 1 (CI), phase 4 (FFmpeg workflow) |
| Approval of the UI mockups | End of phase 3, before phase 6 |
| Reverse-domain bundle identifier | Phase 9, before the first tagged release |
| Publishing entity, which decides the Windows signing route | Phase 9, step 8 |
| Apple Developer ID and App Store Connect key; Windows signing credentials | Phase 9, steps 7 and 8 |
| Branch protection, the `release` environment reviewers, tag protection | Phases 8 and 9 |

## Not in scope

Other audio formats, video tools, a plugin system, auto-update, app-store distribution,
cue sheet import, batch processing of many files, sample-accurate re-encode mode, and
manually edited segment names.

## Success Criteria

- [ ] Each of the three split modes produces correct segments from an MP3 on Windows, macOS and Linux, with no re-encoding, including hour-long and VBR files.
- [ ] No run can overwrite the source file, replace an existing file without confirmation, or leave a partial file behind.
- [ ] Output honours the naming template, carries ID3 tags with track numbers, writes to the chosen folder, and shows progress with a working cancel.
- [ ] Unit, integration and E2E suites pass in the three-OS CI matrix under the gating rules above, and coverage is published as a report.
- [ ] The release workflow produces signed Windows installers, notarized macOS builds, and deb, rpm and AppImage packages for the six targets, each carrying FFmpeg licence notices.
- [ ] `AGENTS.md`, `.design/`, `openspec/` and `.principles/` exist, and the MP3 splitter has an OpenSpec spec that matches the shipped behaviour.

## Red Team Review

### Session — 2026-12-13
**Findings:** 36 raw, merged to 15 (15 accepted, 3 of them in part; 0 rejected outright)
**Severity breakdown:** 3 Critical, 9 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | FFmpeg wrote to final names with overwrite, so a run could clobber the source or an existing file, and cancel could delete it | Critical | Accept | Phases 2, 5, 7 |
| 2 | CI had no FFmpeg binary or `MEDIA_CORE_FFMPEG` after the sidecar was registered | Critical | Accept | Phases 4, 5 |
| 3 | Signing credentials shared a job with dependency install and tests, with no approval before signing | Critical | Accept (modified): approval-gated environment and step-scoped secrets; a separate re-signing job is not practical because Tauri signs while bundling | Phase 9 |
| 4 | Backend trusted names and paths from the webview; tags could inject path separators | High | Accept in part: Rust-side validation and single-component names. The "any webview script" threat is recorded as low, since the webview loads only bundled content | Phases 2, 5, 6 |
| 5 | Job ids, cancel ordering, cancellable detection and orphaned FFmpeg processes were undefined | High | Accept in part: frontend job ids, tombstones, kill on drop, exit cleanup. A Windows Job Object is not added, because an orphan ends on its own when its pipe closes or its segment completes | Phases 5, 6, 7 |
| 6 | Late async results could overwrite current UI state; Run could use a stale plan | High | Accept | Phases 6, 7 |
| 7 | No cleanup or written-segment report for failures other than cancel | High | Accept | Phase 5 |
| 8 | The prebuilt-binary fallback for Windows did not fit the fetch script, the version pin or the licence text | High | Accept: fallback removed; a failing target goes to the user | Phase 4 |
| 9 | Frame-exact cutting was proven only on short fixtures; duration was an estimate for VBR files without a header | High | Accept | Phase 5 |
| 10 | "Static" binaries were smoke-tested only inside their build environment | High | Accept | Phase 4 |
| 11 | FFmpeg source provenance was unverified; input format was not forced; no process for FFmpeg security fixes | High | Accept in part: signature check, `-f mp3`, trimmed components, maintenance procedure. Checksums are still produced by the build run, since they protect download integrity, not build trust | Phases 4, 5, 9 |
| 12 | The E2E build never set `VITE_E2E`; nothing proved test code stays out of release builds | High | Accept | Phases 6, 8, 9 |
| 13 | Scope added beyond the request: editable segment names, a theme switch, a generated-bindings toolchain | Medium | Accept: names removed, bindings replaced by hand-written wrappers, themes and Linux formats decided by the user | Phases 3, 6, 7, 9 |
| 14 | Release integrity: overlapping tag triggers, mutable FFmpeg releases, build revision stored nowhere, wrong licence check | Medium | Accept | Phases 4, 9 |
| 15 | Cross-phase contract gaps: lint rule blocked the registry type, phase 3 contradicted the dependency graph, unnamed CI jobs, fixture path, timing-dependent cancel test, unmarked unverified claims | Medium | Accept | Phases 1, 2, 3, 6, 8 |

### Whole-Plan Consistency Sweep
- Files reread: plan.md and all nine phase files
- Decision deltas checked: 14
- Reconciled stale references: see the validation sweep below, run after both sessions
- Unresolved contradictions: 0

## Validation Log

### Session 1 — 2026-12-13
**Trigger:** Plan drafted in hard mode; research and red team raised decisions only the user can make.
**Questions asked:** 7

### Verification Results
- **Tier:** Full
- **Claims checked:** 55 (54 by the red-team fact checker, plus the arm64 runner labels)
- **Verified:** 50 | **Failed:** 0 | **Unverified:** 5
- The fact checker found 45 claims backed by research, 3 not found there, and 6 stated
  without an `[UNVERIFIED]` tag. Resolved here from primary sources: FFmpeg publishes a
  signature per release tarball (this replaced the unsupported claim that it publishes
  checksums); `tauri build` accepts `--debug`, `--features` and `--config` (CLI 2.13.1
  help); progress can stream over `tauri::ipc::Channel`; `app.security.capabilities`
  restricts a build to the listed capabilities; GitHub offers `windows-11-arm` and
  `ubuntu-22.04-arm` runners to public repositories.
- Unverified from that set, now tagged or re-sourced in their phases: the deb `/usr/bin`
  name clash, the macOS x64 cross-build flags, signing verification command forms, rpm
  sidecar placement, and the 576-samples frame size (cited to the MPEG audio
  specification and proven by a fixture test in phase 5).
- Other `[UNVERIFIED]` tags in the phases, each with a fallback: the Windows arm64
  toolchain, plugin permission identifiers, the runtime asset-scope API, how `--config`
  merges arrays, and the cost of the exact-duration pass.

#### Questions & Answers

1. **[Risks]** Who will publish the app? This decides the Windows code-signing route.
   - Options: Org in eligible country | Org elsewhere | Individual | Decide later
   - **Answer:** Decide later
   - **Rationale:** Azure Artifact Signing is limited by country; the alternative costs more and expires within 460 days.
2. **[Architecture]** Where will the repository be hosted?
   - Options: GitHub, public (Recommended) | GitHub, private | Another host
   - **Answer:** GitHub, public
   - **Rationale:** CI, FFmpeg binary hosting and releases depend on it.
3. **[Tradeoffs]** How should the FFmpeg sidecar binaries be produced?
   - Options: Build all in CI (Recommended) | Prebuilt for Win/Linux
   - **Answer:** Build all in CI
   - **Rationale:** No LGPL prebuilt exists for macOS; one recipe gives one licence story.
4. **[Scope]** Which CPU architectures should the first release ship for?
   - Options: Four targets (Recommended) | Six targets | Three targets
   - **Answer:** Six targets
   - **Rationale:** Each target adds an FFmpeg build, an installer and CI jobs.
5. **[Scope]** What is the app's product name?
   - Options: Working name for now (Recommended) | 'Desktop Toolkits' is final
   - **Answer:** 'Desktop Toolkits' is final
   - **Rationale:** The name and bundle identifier cannot change freely after release.
6. **[Scope]** Which Linux package formats should the release ship?
   - Options: deb, rpm, AppImage (Recommended) | deb and rpm | deb only
   - **Answer:** deb, rpm, AppImage
   - **Rationale:** AppImage has open upstream bugs that can break sidecars.
7. **[Scope]** Which colour themes should the app have?
   - Options: Light and dark, follow system (Recommended) | Light and dark with switch | One theme
   - **Answer:** Light and dark, follow system
   - **Rationale:** The earlier draft added a switch the user had not asked for.

#### Confirmed Decisions
- Windows signing route: open — phase 9 keeps both routes and ships unsigned pre-releases until decided.
- Hosting: public GitHub — binaries download without a token; arm64 runners are available.
- FFmpeg: built in CI for all targets — no third-party prebuilt, no fallback to one.
- Targets: six — Windows arm64 and Linux arm64 added to builds, smoke tests and non-blocking unit jobs.
- Name: "Desktop Toolkits" — the bundle identifier is still owed before the first tagged release.
- Linux formats: deb, rpm, AppImage — dropping AppImage needs the user's say.
- Themes: light and dark following the system — no in-app switch.

#### Action Items
- [ ] User: create the public GitHub repository
- [ ] User: supply the bundle identifier before phase 9
- [ ] User: decide the publishing entity before phase 9 step 8

#### Impact on Phases
- Phase 1: product name, public repository, named CI jobs.
- Phase 3: themes follow the system; no switch.
- Phase 4: six targets, all built in CI, no prebuilt fallback.
- Phase 6: no theme switch; hand-written IPC wrappers.
- Phase 8: arm64 unit jobs, non-blocking.
- Phase 9: six targets, three Linux formats, open Windows signing route, bundle identifier step.

### Whole-Plan Consistency Sweep
- Files reread: plan.md, phase-01-start.md, phase-02-agentic-layer-and-specs.md, phase-03-design-system.md, phase-04-ffmpeg-sidecar-provisioning.md, phase-05-media-core-engine.md, phase-06-app-shell-and-commands.md, phase-07-mp3-splitter-ui.md, phase-08-e2e-and-ci.md, phase-09-signing-and-release.md
- Decision deltas checked: 14
- Reconciled stale references: 24 targeted edits in phases 1, 2, 3, 4, 6, 7, 8 and 9, and phases 4, 5, 6, 8 and 9 rewritten in full; a final search for 16 superseded terms found none
- Unresolved contradictions: 0

<!-- slug: desktop-toolkit-mp3-splitter -->
