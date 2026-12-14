# Tasks

Steps and verification commands are in
`plans/261213-1327-desktop-toolkit-mp3-splitter/`. Each group names its phase file.

## 1. Design system (phase-03-design-system.md)

- [x] 1.1 Light and dark tokens selected by the system appearance; verify both themes in the approved mockups
- [x] 1.2 Fonts and icons bundled locally; verify the built CSS contains no external URL

## 2. Shell and engine check (phase-06-app-shell-and-commands.md)

- [x] 2.1 Startup engine check with the engine-missing screen; verify with a Rust unit test and by renaming the sidecar in `pnpm tauri dev`
- [x] 2.2 Tool registry, catalogue, sidebar and navigation; verify with Vitest tests, including a test-only tool that renders with no shell change
- [x] 2.3 Keyboard navigation with visible focus; verify with a Vitest test that opens a tool using only the keyboard
- [x] 2.4 About dialog with version, FFmpeg credit, LGPL text and source link; verify with a Vitest test

## 3. End-to-end proof (phase-08-e2e-and-ci.md)

- [ ] 3.1 Shell launch, catalogue, navigation and About dialog; verify with `e2e/specs/app-shell.spec.ts` on Windows and Linux (passing on Windows; Linux waits for the first CI run)

## Workflow follow-up

- Archive this change in phase 8, after every scenario maps to a passing test.
