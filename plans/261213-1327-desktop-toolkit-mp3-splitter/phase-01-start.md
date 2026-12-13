---
phase: 1
title: "Phase 1: Workspace scaffold and tooling"
status: in-progress
priority: P1
effort: "1d"
dependencies: []
---

# Phase 1: Workspace scaffold and tooling

## Overview

Turn the empty repository into a buildable Tauri 2 + React workspace with lint, format,
type-check and unit-test commands wired, and a CI workflow that runs them on three
operating systems.

<!-- Updated: Validation Session 1 - product name final, public GitHub repository -->
<!-- Updated: Red Team 2026-12-13 - named CI jobs, pinned actions -->

## Context

- Research: [researcher-02](./research/researcher-02-testing-frontend-openspec.md), section C9.
- Installed locally: rustc 1.99.1, Node 24.22.1, pnpm 12.29.0. Tauri 2.13 needs Rust 1.92 or newer.
- The `react-ts` template ships without Tailwind and without `tsconfig.app.json`, so the `@`
  alias goes in `tsconfig.json`.
- The product name is "Desktop Toolkits". The Cargo package and binary are named
  `desktop-toolkits`. The final bundle identifier comes from the user before phase 9; until
  then the config uses a clearly marked development identifier.
- The repository will be public on GitHub. Creating it is the user's action.

## Requirements

- Standard Tauri layout at the repository root: `src/` (frontend), `src-tauri/` (app crate),
  with a root Cargo workspace so `crates/media-core` can join in phase 5. The build output is
  the workspace-level `target/`.
- Tauri 2.13.x stable, React 19, TypeScript, Vite 8, Tailwind CSS 4 through `@tailwindcss/vite`,
  shadcn/ui initialised with the `@` alias.
- Rust toolchain pinned in `rust-toolchain.toml` with `clippy`, `rustfmt` and `llvm-tools`.
- Workspace clippy lints deny `unwrap_used` and `expect_used` outside tests, and warnings fail CI.
- ESLint (typescript-eslint, react-hooks) and Prettier for the frontend.
- Vitest 5 with jsdom, Testing Library and the v8 coverage provider, with no thresholds.
- Template leftovers are removed: the `greet` command, the demo markup and logos.
- CI has a `lint` job and a `unit (<os>)` matrix over Windows, macOS and Linux. The jobs
  call the package scripts below, and third-party actions are pinned to commit SHAs.

## Files to Create / Modify

- Create: `package.json`, `pnpm-lock.yaml`, `index.html`, `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `tsconfig.node.json`
- Create: `src/main.tsx`, `src/App.tsx`, `src/App.test.tsx`, `src/index.css`, `src/test/setup.ts`, `src/lib/utils.ts`, `components.json`
- Create: `Cargo.toml` (workspace, `[workspace.lints]`), `rust-toolchain.toml`
- Create: `src-tauri/Cargo.toml`, `src-tauri/build.rs`, `src-tauri/tauri.conf.json`, `src-tauri/src/main.rs`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`, `src-tauri/icons/`
- Create: `eslint.config.js`, `.prettierrc.json`, `.editorconfig`, `.gitignore`
- Create: `.github/workflows/ci.yml`
- Create: `docs/development.md` (prerequisites, commands, layout)
- Modify: `README.md` (what the project is, quick start, link to `docs/development.md`)

## Implementation Steps

1. Scaffold `pnpm create tauri-app --template react-ts` into a scratch directory and move the
   result into the repository root, keeping `plans/` and `README.md`.
2. Add the root `Cargo.toml` workspace with `src-tauri` as a member, move lint settings into
   `[workspace.lints]`, and add `rust-toolchain.toml`.
3. Install Tailwind 4 and its Vite plugin, set the `@` alias in `tsconfig.json` and
   `vite.config.ts`, then run `pnpm dlx shadcn@latest init`.
4. Add ESLint, Prettier, Vitest, jsdom and Testing Library. Write `src/test/setup.ts` with
   `clearMocks()` from `@tauri-apps/api/mocks` in `afterEach`.
5. Remove template leftovers and write one real smoke test: `App` renders the app title.
6. Set a baseline CSP in `tauri.conf.json` (`default-src 'self'`) and a minimum window size.
7. Add package scripts: `dev`, `build`, `lint`, `format:check`, `typecheck`, `test`,
   `test:coverage`, `tauri`, plus `rust:lint` (`cargo clippy --workspace --all-targets -- -D warnings`)
   and `rust:test`.
8. Write `ci.yml` with the `lint` job on Linux and the `unit (<os>)` matrix, each running
   `lint`, `typecheck`, `rust:lint`, `rust:test` and `test:coverage` as applicable, and
   installing the Linux packages Tauri needs.
9. Write `docs/development.md` and the README, then run every documented command once.

## Todo

- [x] Tauri + React app scaffolded at the root and `pnpm tauri dev` opens a window
- [x] Root Cargo workspace, toolchain pin and workspace lints in place
- [x] Tailwind 4 and shadcn/ui initialised; one shadcn component renders
- [x] ESLint, Prettier, clippy and rustfmt all pass
- [x] Vitest smoke test passes and `test:coverage` writes a report
- [x] Template leftovers removed
- [ ] CI workflow green on Windows, macOS and Linux (blocked: no GitHub remote yet; workflow written and Prettier-valid)
- [x] README and `docs/development.md` written and their commands verified

## Verification

- `pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test` exits 0.
- `cargo fmt --all --check && pnpm rust:lint && cargo test --workspace` exits 0.
- `pnpm tauri build --debug` produces `target/debug/desktop-toolkits[.exe]`.
  Run heavy local builds through `ak host gate --`.

## Success Criteria

A clean checkout builds and runs the empty app on the developer's machine, and CI proves
lint, type-check and unit tests on all three operating systems.

## Risk Assessment

- **Scaffold versions drift from the research.** Signal: `create-tauri-app` yields different
  major versions than section C9 lists. Response: keep what the template gives, record the
  versions in `docs/development.md`, and re-check Tailwind and shadcn steps against their docs.
- **No Git remote exists yet.** CI cannot run until the public GitHub repository exists.
  Signal: no remote at the end of this phase. Response: finish all local checks, mark the CI
  todo item blocked, and ask the user to create the repository or to approve creating it.

## Implementation notes (2026-12-13)

- shadcn CLI 4.24 installs `cn` (published by shadcn, repository `shadcn-ui/cn`) in place of
  `clsx` and `tailwind-merge`; `src/lib/utils.ts` re-exports it.
- TypeScript 6 deprecates `baseUrl`, so the `@/*` path is set without it, and the two
  tsconfig files are standalone (no project references).
- The release CSP is `default-src 'self'`. `devCsp` adds `style-src 'unsafe-inline'` because
  Vite's dev server injects style elements.
- Local check of the window used `pnpm tauri dev`; a local hook blocks shell access to the
  build output folder.
