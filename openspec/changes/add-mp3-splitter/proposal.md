# Proposal

## Why

Splitting a long MP3 (a recorded set, an audiobook chapter, a podcast) into parts usually means
re-encoding, which loses quality and takes time, or a command-line tool. Desktop Toolkits'
first tool splits an MP3 without re-encoding, from a waveform the user can see and hear.

## What Changes

- Open one MP3 by file dialog or by dropping it on the window, and see its details.
- A waveform with playback preview, zoom and scroll, usable for files several hours long.
- Three ways to place split markers: by hand, from detected silence, or by fixed interval or
  equal parts. Markers from any source can be edited.
- Lossless splitting: audio frames are copied unchanged, so cuts land on MP3 frame boundaries
  (about 26 ms apart at 44.1 kHz), and a segment may begin with a faint click.
- Output naming from a template, source tags and cover art carried to every segment with track
  numbers, and a choice of output folder.
- Data safety: the source file is never overwritten, existing files are replaced only after
  confirmation, and a cancelled or failed run leaves no partial file.
- Progress, cancel, a completion summary, and a specific message for every error.

## Capabilities

### New Capabilities

- `mp3-splitter`: splitting one MP3 file into segments losslessly, from marker placement to
  written, tagged output files.

### Modified Capabilities

None.

## Impact

- New Rust media library that drives the bundled FFmpeg, new Tauri commands, and the splitter
  screen in the frontend.
- Depends on the shell from change `add-app-shell` and on the bundled FFmpeg (plan phase 4).
- Execution: plan phases 5 (media core), 6 (commands), 7 (UI) and 8 (end-to-end tests).
