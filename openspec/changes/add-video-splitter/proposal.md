# Proposal

## Why

Cutting a recording (a lecture, a stream, a TV programme) into parts usually means re-encoding
in a video editor, which is slow and loses quality, or a command-line tool. The video splitter
cuts a video without re-encoding by default, from a timeline the user can see and play, and
re-encodes only when the user asks for frame-exact cuts.

## What Changes

- Open one video by file dialog or by dropping it on the window: MP4, MOV, MKV, WebM, AVI and
  MPEG transport streams, including broadcast recordings with MPEG-2 video.
- A preview that plays the video where the system can decode it. Otherwise the preview shows
  still frames, plays the audio alone when it can, and offers a small preview copy for smooth
  playback.
- A timeline with the audio waveform, keyframe marks, a thumbnail strip, markers and a playhead,
  with frame and keyframe stepping.
- The MP3 splitter's ways to place markers: by hand, by fixed interval or equal parts, and from
  silence in the audio track.
- Two cut modes:
  - **Lossless** (default): streams are copied unchanged and each part starts on the keyframe at or
    before its marker. The timeline shows where each cut will land.
  - **Precise**: the video is re-encoded so each part starts on the marked frame.
- The MP3 splitter's output safety: names from a template, a chosen folder, never overwriting the
  source, replacing files only after confirmation, no partial files, progress, cancel and a summary.
- The app shell learns that tools need different media engines. A tool whose engine cannot run is
  disabled with the reason, and the MP3 splitter keeps working when only the video engine is missing.

## Capabilities

### New Capabilities

- `video-splitter`: splitting one video file into parts, losslessly on keyframes or precisely by
  re-encoding, from marker placement to written output files.

### Modified Capabilities

- `app-shell`: the catalogue lists the new tools, and engine availability is reported per engine
  with the reason, instead of one engine for all tools.

## Impact

- A second bundled media engine for video, built like the first and kept separate, so the MP3
  splitter is unaffected.
- New media library functions, commands and a splitter screen.
- Execution: `plans/261215-0942-video-splitter-and-media-converter/`, phases 2 to 7 and 9.
