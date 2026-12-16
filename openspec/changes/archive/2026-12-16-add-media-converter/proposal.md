# Proposal

## Why

Turning an MKV into an MP4 that a phone plays, pulling the soundtrack out of a video, or turning
FLAC into MP3 usually means a command-line tool or an app that bundles GPL encoders. The media
converter does these jobs with the app's own LGPL media engine and the encoders built into the
operating system. It also explains exactly which outputs this computer can produce.

## What Changes

- Open one video or audio file and see its container, duration, streams and resolution.
- **Video to video:**
  - MP4 with H.264 or HEVC, through the operating system's encoder when one is available;
  - WebM with VP9 or AV1 and Opus, on every system;
  - MKV with any of those codecs;
  - a choice of resolution (never upscaled) and quality.
- **Video to audio** and **audio to audio:** MP3, AAC (M4A), WAV, FLAC and Opus, keeping tags and,
  where the format holds it, cover art.
- **Remux:** the container changes without re-encoding, offered only when every kept stream fits
  the new container.
- Every encoder stays visible. One this computer cannot use, or that does not suit the source, is
  disabled with the reason. A check that was inconclusive can be run again.
- The splitter's output safety: chosen folder and name, never overwriting the source (even after a
  confirmed replacement), replacing other files only after confirmation, no partial files,
  progress, cancel and a summary.

## Capabilities

### New Capabilities

- `media-converter`: converting one media file to another container, codec, resolution or quality,
  or remuxing it, with safe output.

### Modified Capabilities

None. The catalogue and engine changes are in change `add-video-splitter`.

## Impact

- Uses the video media engine from `add-video-splitter`. Adds conversion functions, commands and
  a converter screen.
- Execution: `plans/261215-0942-video-splitter-and-media-converter/`, phases 2, 3, 5, 6, 8 and 9.
