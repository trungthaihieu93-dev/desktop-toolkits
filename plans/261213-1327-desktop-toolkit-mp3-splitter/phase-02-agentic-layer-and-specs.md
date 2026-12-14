---
phase: 2
title: "Phase 2: Agentic layer and specs"
status: in-progress
priority: P1
effort: "1.5d"
dependencies: [1]
---

# Phase 2: Agentic layer and specs

## Overview

Make the repository self-explanatory to coding agents: a root `AGENTS.md` router, short
coding principles in `.principles/`, OpenSpec initialised in `openspec/`, and change
proposals that specify the app shell and the MP3 splitter before any feature code exists.

<!-- Updated: Red Team 2026-12-13 - data-safety requirements in the splitter spec, backend validation principle -->
<!-- Updated: Validation Session 1 - themes follow the system setting -->

## Context

- Research: [researcher-02](./research/researcher-02-testing-frontend-openspec.md), section D.
- OpenSpec 2.x writes only `openspec/`, `.agents/skills/openspec-*` and per-tool skill links.
  It never creates or overwrites a root `AGENTS.md` or `CLAUDE.md`, and it leaves `plans/` alone.
- Since 2.1.0, `openspec init` installs skills globally unless `--scope project` is passed.
- `.design/`, `openspec/` and `.principles/` are the user's approved exception to the rule
  that Markdown lives only in `plans/` and `docs/`. Many search tools skip dot-directories,
  so `AGENTS.md` must name each one and say when to read it.

## Requirements

- OpenSpec is a pinned dev dependency so `pnpm exec openspec` behaves the same locally and in CI.
- `openspec/config.yaml` context states the stack, points to `.principles/` and `.design/`,
  and says that execution plans live in `plans/` while OpenSpec owns behaviour.
- Two change proposals, each with `proposal.md`, `design.md`, `tasks.md` and a delta spec:
  - `add-app-shell`: capability `app-shell` (tool catalogue grouped by category, navigation,
    light and dark themes that follow the system setting, About dialog with third-party
    notices, startup check for the media engine).
  - `add-mp3-splitter`: capability `mp3-splitter`, covering every behaviour in phases 5 and 7:
    opening a file by dialog or drop, probing, waveform and playback, manual markers, silence
    detection with adjustable threshold and minimum duration, fixed interval and equal parts,
    frame-boundary snapping, naming template, tag and cover-art carry-over with track numbers,
    output folder, conflict handling, progress, cancel, and each error case.
- The splitter spec states the precision limit in plain terms: cuts land on MP3 frame
  boundaries (about 26 ms) and the first frame of a segment may click.
- The splitter spec states the data-safety rules as requirements with scenarios: the source
  file is never an output; no existing file is replaced unless the user confirms, checked at
  the moment of writing; a cancelled or failed run leaves no partial file; output names
  cannot leave the chosen folder.
- Every requirement has at least one scenario, and `openspec validate --all --strict` passes.
- `.principles/` holds five short files; each is under 80 lines and contains only rules a
  linter cannot enforce. Enforceable rules go into clippy and ESLint configuration.
- `AGENTS.md` is the single entry point; `CLAUDE.md` only imports it.

## Files to Create / Modify

- Create: `AGENTS.md` (purpose, commands, directory map, when to read `.principles/`, `openspec/`, `.design/`, `plans/`, `docs/`, and the change workflow)
- Create: `CLAUDE.md` (one line: `@AGENTS.md`)
- Create: `.principles/README.md`, `.principles/architecture.md`, `.principles/rust.md`, `.principles/frontend.md`, `.principles/testing.md`, `.principles/security.md`
- Create: `openspec/config.yaml`, `openspec/specs/`, `openspec/changes/archive/` (by `openspec init`)
- Create: `openspec/changes/add-app-shell/` and `openspec/changes/add-mp3-splitter/` (proposal, design, tasks, `specs/<capability>/spec.md`)
- Create: `.agents/skills/openspec-*/` and `.claude/skills/` copies (by `openspec init`)
- Modify: `package.json` (dev dependency, script `spec:validate`)
- Modify: `eslint.config.js` (restrict `invoke` imports to `src/lib/ipc/`; forbid `src/app/` importing from `src/tools/*` except the registry)
- Modify: `.github/workflows/ci.yml` (run `spec:validate` in the lint job)

## Implementation Steps

1. Add `@fission-ai/openspec` as an exact-pinned dev dependency and run
   `pnpm exec openspec init --scope project --tools claude`. Commit everything it creates.
2. Fill `openspec/config.yaml` context and rules.
3. Create both changes with `openspec new change <name>` and write their proposals, designs,
   task lists and delta specs. Tasks in `tasks.md` point to this plan's phase files instead of
   repeating steps.
4. Write `.principles/`:
   - `architecture.md`: `media-core` has no Tauri dependency; commands are thin; the frontend
     never spawns processes; one tool is one registry entry plus one command module.
   - `rust.md`: one `thiserror` enum per crate, no panics in library code, no shell
     invocation, cancellation on every long task.
   - `frontend.md`: IPC only through `src/lib/ipc/`, state in pure reducers, design tokens
     only, keyboard access for every action.
   - `testing.md`: which layer tests what, fixtures are committed and reproducible, no test
     is skipped in CI, coverage is reported and not gated.
   - `security.md`: least-privilege capabilities, CSP, every command validates its arguments
     in Rust, paths are never passed through a shell, no secrets in the repository.
5. Add the ESLint boundary rules that back `architecture.md` and `frontend.md`.
6. Write `AGENTS.md` and `CLAUDE.md`. Verify every path and command they name.
7. Add `spec:validate` (`openspec validate --all --strict --no-interactive`) and call it in CI.

## Todo

- [x] OpenSpec pinned, initialised with project scope, generated files committed
- [x] `openspec/config.yaml` context and rules written
- [x] `add-app-shell` change complete and valid
- [x] `add-mp3-splitter` change complete and valid, including the precision statement and the data-safety rules
- [x] Five `.principles/` files written, each under 80 lines
- [x] ESLint boundary rules added and passing
- [x] `AGENTS.md` and `CLAUDE.md` written, paths and commands verified
- [ ] `spec:validate` runs in CI (wired into the `lint` job; first run blocked on the GitHub remote)

## Verification

- `pnpm spec:validate` exits 0; `pnpm exec openspec list` shows both changes.
- `git status` shows no OpenSpec file outside `openspec/`, `.agents/skills/` and `.claude/skills/`.
- A script or manual pass confirms each path in `AGENTS.md` exists (`.design/` arrives in phase 3
  and is marked as such until then).
- A deliberate `invoke` import outside `src/lib/ipc/` makes `pnpm lint` fail.

## Success Criteria

An agent that reads only `AGENTS.md` can find the specs, principles and plans, and the two
change proposals fully describe the behaviour that phases 5 to 7 implement.

## Risk Assessment

- **OpenSpec does not run as a local dev dependency.** Signal: `pnpm exec openspec` fails or
  installs skills globally anyway. Response: document a global install at the same pinned
  version in `docs/development.md` and install it in CI with `npm i -g`; the layout is unchanged.
- **OpenSpec telemetry.** It is on by default outside CI. Response: `AGENTS.md` and
  `docs/development.md` tell contributors how to turn it off (`OPENSPEC_TELEMETRY=0`).
- **Spec and code drift.** Signal: phase 5 or 7 needs behaviour the spec lacks. Response:
  update the change's delta spec in the same commit as the code; the change is archived only
  in phase 8, after E2E proves the behaviour.

## Implementation notes (2026-12-13)

- OpenSpec is pinned to 2.4.0, not 2.4.1. pnpm 12's default minimum release age rejected 2.4.1
  (published the day before), and pnpm had written an automatic exemption for it into a new
  `pnpm-workspace.yaml`. The exemption was removed and the lockfile re-resolved instead.
  Upgrade once 2.4.1 is old enough.
- "Generated files committed" means ready to commit: nothing is committed until the user asks.
- `.agents/` and `.claude/` are excluded from Prettier so generated skills stay identical to
  what `openspec init` writes.
- Writing the specs settled four details the plan left open, now propagated to phases 5, 6, 7
  and 9: segment title equals the output file name without extension; a template with an
  unknown token is invalid; silent spans touching the file's start or end give no marker;
  dropping several files opens none. The About dialog's licence content moves into phase 6.
