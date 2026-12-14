# Proposal

## Why

Desktop Toolkits collects several small tools in one app. Before the first tool can ship, the
app needs a shell that lists tools by category, lets the user move between them, explains
when the bundled media engine is unusable, and credits the third-party software it ships.

## What Changes

- A tool catalogue grouped by category, with Multimedia as the first category.
- Navigation between the catalogue and individual tools, by pointer and by keyboard.
- Light and dark themes that follow the operating system setting.
- An About dialog with the app version and third-party notices, including FFmpeg's licence.
- A startup check of the bundled media engine, with an explanation when it cannot run.
- The app works without a network connection.

## Capabilities

### New Capabilities

- `app-shell`: the app frame around every tool: catalogue, navigation, themes, About dialog,
  media engine availability and offline operation.

### Modified Capabilities

None.

## Impact

- New frontend shell and tool registry; new Rust startup check of the bundled FFmpeg.
- The MP3 splitter (change `add-mp3-splitter`) is the first tool the shell lists.
- Execution: plan phases 3 (design), 6 (shell and commands) and 9 (licence files in installers).
