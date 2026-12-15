---
title: Plan for video splitter and media converter
date: 2026-12-15
summary: "Researched, drafted, red-teamed and validated a 10-phase plan for two video tools on a second LGPL FFmpeg sidecar"
---

# Plan for video splitter and media converter

## What happened
- The user chose a video splitter and a media converter as the next tools. Their choices:
  - lossless keyframe cuts plus an optional precise re-encode;
  - all four converter modes;
  - an LGPL route that uses OS encoders for H.264/HEVC;
  - the bundle identifier `com.innovation-labs.desktop-toolkits` (committed as 1ff018f).
- The user publishes as an individual.
- Two researchers covered the FFmpeg video build and webview playback. Their key results:
  - **A second sidecar.** VAAPI makes the binary need libva.so.2 at start, so a single binary would
    break the MP3 splitter on hosts without libva.
  - **Keyframes.** `framecrc` with `-discard:v nokey` lists the keyframes of a 2-hour MP4 in about 1 s.
  - **Encoder probes.** One-frame test encodes are required. `hevc_mf` is listed but fails without
    `-hw_encoding`.
  - **A Linux blocker.** The `--no-bundle` E2E build never puts Tauri's GStreamer asset plugin on
    GST_PLUGIN_PATH, so asset:// media does not play in Linux CI today. The AppImage also cannot play
    the MP3 splitter's audio without `bundleMediaFramework`.
- The plan has 10 phases, about 35 days, at plans/261215-0942-video-splitter-and-media-converter.

## What the red team caught
38 findings merged to 15, all accepted. The serious ones:
- The draft normalised frame times to the first video pts while cutting with `-ss`, which
  contradicts research that measured framecrc times as already in `-ss` coordinates. Cuts would have
  landed a GOP early on files where audio leads video.
- The planned muxer list had no `mpegts` or `avi`, although lossless cuts keep the source container.
- The source-overwrite guard is private to the MP3 split plan, so the converter could have replaced
  its source after "Replace".
- Video peaks still forced `-f mp3`.
- A single engine status would let a slow video engine block the MP3 splitter.
- `workflow_dispatch` could publish an FFmpeg release without approval.

## Decisions
- The preview copy, the thumbnail strip and broadcast TS (MPEG-2 + MP2) are in scope (user, validation).
- Packaging stays owned by the first plan's phase 9; this plan hands it requirements.
- No Windows Job Object; the first plan's decision stands.

## Next steps
- The user chooses whether to implement with /ak-cook.
- Open questions remain: VideoToolbox in the macOS CI VM, and WebView2 AAC support on Windows Server runners.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
