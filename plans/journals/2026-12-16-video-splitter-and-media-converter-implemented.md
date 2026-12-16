---
title: Video splitter and media converter implemented
date: 2026-12-16
summary: "Ten phases delivered with a published LGPL video sidecar, E2E on three systems, and a review that caught a precise-cut off-by-one-frame bug"
---

# Video splitter and media converter implemented

## What happened
The plan at plans/261215-0942-video-splitter-and-media-converter was implemented end to end over two
days. All ten phases are done: specs, designs approved by the user, an LGPL video sidecar published
for six targets (`ffmpeg-video-9.1-2`), media core, commands, two screens, E2E on three systems,
notices and docs. Phases 6–9 and the review fixes went to developer subagents; each result was
re-verified before moving on.

## Bugs the real files exposed
- **FFmpeg's zero point depends on the mapped streams.** In a TS file whose audio starts first, the
  video's first frame is at 0.52 s with the audio mapped and 0 without. Every command that uses
  video times now maps the cut's streams; single-stream commands measure the offset.
- **`-t` with stream copy overlaps parts.** It also copied the next keyframe and the B-frames before
  it. `-frames:v N` is exact for closed groups of pictures.
- **Matroska with B-frames seeks one keyframe early.** Reproduced; lossless MKV cuts aim half-way to
  the next keyframe.
- **Precise cuts dropped the marked frame.** Found by the code review, not the tests: a ±1-frame
  tolerance hid it. Input slack plus accurate decoding pushed the frame before the output's start.
  The test now checks exact frame counts, and the second fix keeps the half-frame margin on the
  input side, because the encoder rounded a half-frame start up to a whole frame.
- **Release path.** Revision 1 of the video sidecar was tagged but never published: a slow
  process-list check in an MP3 safety test on Windows on Arm, twice. Revision 2 then hit a dropped
  connection to xiph.org. Fixes: a longer test wait and `curl --retry-all-errors`.
- **CI-only build fixes:** Perl for libvpx in MSYS2, `--disable-rtcd` for Opus on Windows on Arm,
  C17 for LAME with GCC 15, and meson through pipx on macOS.

## Decisions
- **Two sidecars,** because VAAPI makes the video build need libva at start-up.
- **The build is the allowlist.** `-format_whitelist`/`-codec_whitelist` were dropped as redundant;
  the probed demuxer is forced.
- **No reviewer environment for releases** (the user's choice); only tags publish.
- **Output folders are picked in Rust,** because the JavaScript dialog widened the asset scope
  recursively.

## Next steps
- The user opens the pull request for `video-tools`.
- The first plan's phase 9 (signing, release, Linux packages) now carries the video sidecar's
  requirements.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
