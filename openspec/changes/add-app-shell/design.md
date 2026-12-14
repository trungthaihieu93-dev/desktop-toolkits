# Design

## Context

See `proposal.md` for motivation and `specs/app-shell/spec.md` for behaviour. The step-by-step
execution, with verification commands, is in
`plans/261213-1327-desktop-toolkit-mp3-splitter/phase-06-app-shell-and-commands.md`.

## Goals / Non-Goals

**Goals:**

- A shell that renders entirely from one static tool registry, so a new tool needs a registry
  entry and its own folder, and no shell change.
- One place, the Rust side, that finds and checks the media engine.

**Non-Goals:**

- Plugin loading, dynamic tool discovery or user-configurable tool lists.
- An in-app theme switch.

## Decisions

- **Static typed registry.** `src/tools/registry.ts` exports the tool definition type and the
  list of tools with lazily loaded components. The shell imports only the registry; a lint rule
  stops it importing tools directly. Alternative considered: a plugin system, rejected because
  there is no second toolkit to load and the user ruled plugins out.
- **Engine path resolved once in Rust.** The app looks for the engine next to its own executable
  (where Tauri places sidecars), runs it once with `-version`, and stores the result. Release
  builds never fall back to a system FFmpeg, so a different build with different licence terms
  or behaviour cannot be picked up. Alternative considered: the shell plugin's sidecar API,
  rejected because the frontend never needs to spawn processes.
- **Themes through CSS only.** Tokens define light and dark values, selected by the
  `prefers-color-scheme` media query, so the theme follows the system with no state in the app.
- **Licence text bundled with the frontend.** The About dialog shows the LGPL text from a file
  bundled into the frontend build, so it works offline. The installers also ship the text as a
  separate file (plan phase 9).

## Risks / Trade-offs

- [The engine check adds startup time] → It runs once in the background; the catalogue renders
  immediately and tools are enabled when the check finishes.
- [Hand-written IPC types can drift from Rust types] → End-to-end tests exercise every command.
