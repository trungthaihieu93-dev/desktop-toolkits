---
phase: 4
title: "Phase 4: Media core: video splitting"
status: completed
priority: P1
effort: "6d"
dependencies: [1, 3]
---

# Phase 4: Media core: video splitting

<!-- Updated: Red Team 2026-12-15 - one time reference, peaks/silence generalised, source guard in output.rs, hostile-input limits, encoder probe robustness, shared parsers, one fixture folder -->

## Overview

Add everything the video splitter needs to `crates/media-core`, driven through `dtk-ffmpeg-video`
and tested against real fixtures:

- media probing;
- the frame table;
- preview frames;
- encoder detection;
- video peaks and silence;
- split planning and execution.

## Context

- Research: [researcher-01](./research/researcher-01-ffmpeg-video-sidecar.md) Q5–Q8 and
  [researcher-02](./research/researcher-02-video-preview-webview.md) Q5.
- Existing code to reuse:
  - `ffmpeg/{runner,progress}.rs`, `naming.rs`, `markers.rs`, `silence.rs` and `error.rs`.
  - `probe.rs`, which already parses `ffmpeg -i` stream dumps (`parse_input_dump`, line 87),
    framecrc output including the `#tb` header (`FrameCounter`, lines 262-300), and tags through the
    escaped `ffmetadata` muxer (lines 69 and 133). Its hostile-tags fixture is at line 373.
- The MP3 code forces `-f mp3` on input (`silence.rs:76`, `peaks.rs:48`, `split_exec.rs:148`) and
  uses `-copyts` with the segment muxer. The MP3 call paths must stay byte-for-byte unchanged.
- Safety code to share:
  - The temp-and-rename helper `move_into_place` (`split_exec.rs:317`) and its neighbours
    `check_writable`, `TempFiles` and `unique_prefix` (`split_exec.rs:106-107, 340-416`).
  - The private source guard `would_overwrite_source` (`split_plan.rs:155-179`).
  - `naming.rs` currently hard-codes the `.mp3` extension (`naming.rs:223`, `split_plan.rs:101`).
- **The workspace builds as a whole.** `pnpm rust:test` runs `cargo test --workspace`
  (`Cargo.toml:3`, `package.json:20`). Every signature change in this phase must update its callers in
  `src-tauri` and in `crates/media-core/tests` within this same phase.

## Requirements

### One time reference

- All times in Rust are **raw framecrc pts converted to seconds**. They are already in FFmpeg's `-ss`
  coordinates, with the input start time removed (researcher-01 Q6: subtracting an offset again made
  cuts land 1.4 s early).
- Nothing in `media-core` normalises to the first video pts.
- `FrameTable` also stores `video_start` (the first video pts), which the UI uses to convert times in
  phase 7.
- Peaks and silence report their times in the same coordinates: peaks carry the audio stream's start
  time, and silencedetect times are mapped through it.

### Shared code (no duplicates)

- Extract the framecrc line and header parser and the input-dump parser from `probe.rs` into
  `ffmpeg/parse.rs`. Use them from `probe.rs`, `frames.rs` and `media_info.rs`.
- Move into `output.rs`: `move_into_place`, `check_writable`, `TempFiles`, `unique_prefix`, and the
  source guard, made public within the crate.
  - The source guard runs **unconditionally inside the final move**. A destination that
    canonicalises to the input, or that has the same name in the same folder ignoring case, is
    refused even when the user confirmed an overwrite.
  - Before writing, `output.rs` deletes stale `.dtk-<pid>-*.part` files in the target folder whose
    PID is no longer running.
  - It maps "disk full" to a typed `MediaError::DiskFull`.
- `naming.rs` takes the output extension as a parameter. The MP3 split passes `mp3`.

### Modules

- **`media_info.rs`, `probe_media`.**
  - Reads container, duration and streams through the shared input-dump parser, and tags through
    `ffmetadata`, as `probe.rs` does.
  - Each video stream's codec, dimensions and timebase are cross-checked against the framecrc header
    (`#codec_id`, `#dimensions`, `#tb`), which tags cannot spoof.
  - Records the detected demuxer name. Every later call on that file passes `-f <demuxer>`, plus
    `-format_whitelist` and `-codec_whitelist` restricted to the enabled set.
  - Refuses files with no video stream (for the splitter), missing files, and unreadable files, with
    typed errors.
- **`frames.rs`, `frame_table`.**
  - Reads `-map 0:v:0 -c copy -f framecrc -`.
  - A packet is a keyframe when it has no `F=` field or when bit 0x1 is set; packets with the
    discard flag (0x4) are skipped.
  - Sorts by pts.
  - Returns `FrameTable` (timebase, raw pts, keyframe indices, `video_start`) with `frame_at(t)`,
    `keyframe_at_or_before(frame)` and `next_keyframe(frame)`.
  - Caps the packet count (for example 5 million) with a typed error beyond it.
  - Has progress and cancel.
- **`preview.rs`, `frame_jpeg`.**
  - Takes `(path, t, width, exact, table)`.
  - `width` is limited to 16–1920. `t` must be finite and within the duration.
  - `exact = false` seeks to `keyframe_at_or_before(t)` with `-noaccurate_seek`.
  - `exact = true` uses the accurate seek.
  - Empty output is a typed error.
  - Uses `-vf scale=W:-2 -c:v mjpeg -f image2pipe -` and returns the JPEG bytes. Cancelled through its token.
- **`encoders.rs`, `probe_encoders`.**
  - Runs a one-frame encode from `-filter_complex color=...` for:
    - Windows: `h264_mf` and `hevc_mf`, with `-hw_encoding 1` first and then without, and `-pix_fmt nv12`;
    - macOS: `h264_videotoolbox` and `hevc_videotoolbox`;
    - Linux: `h264_vaapi` and `hevc_vaapi` on each `/dev/dri/renderD*`, with `format=nv12,hwupload`.
  - Each probe has a **5 s timeout**, then a kill.
  - Hardware probes run **one at a time per device**.
  - Each result is `Available { mode }`, `Unavailable { reason }`, or `Unknown { reason }`.
    `Unknown` covers a timeout, a busy device, or a failure that looks transient.
  - Software encoders (libvpx-vp9, libsvtav1, libopus, aac, flac, pcm, libmp3lame) are always listed.
  - A sidecar that cannot start (Linux exit 127) gives `MediaError::EngineDependencyMissing`.
  - `encoder_fits(source, encoder)` checks bit depth, chroma and size limits against what is known
    for each encoder. A 10-bit source never silently goes through an 8-bit-only path.
- **`peaks.rs` and `silence.rs`, generalised.**
  - Both accept an optional forced input format and an audio stream index, and return times in the
    shared reference.
  - A file with no audio gets flat peaks from Rust.
  - The MP3 calls keep `-f mp3` and `0:a:0`.
- **`video_split_plan.rs`.**
  - Markers are frame indices, and segments run between them.
  - Lossless:
    - each start snaps to `keyframe_at_or_before`;
    - the plan reports every shift;
    - the output keeps the source container (MP4, MOV, MKV, WebM, TS or AVI);
    - HEVC in MP4/MOV gets `hvc1`.
  - Precise:
    - exact start frames;
    - the encoder comes from the source codec family:
      - H.264 or HEVC: the OS encoder, when `EncoderSupport` says it is available and `encoder_fits`
        passes;
      - VP9: libvpx-vp9;
      - AV1: libsvtav1;
    - otherwise the plan reports "needs a choice" until the user picks WebM (VP9 + Opus) or
      Lossless.
  - Naming uses `naming.rs` with the container's extension. Conflicts and the source guard use `output.rs`.
- **`video_split_exec.rs`.**
  - Lossless runs one call per segment:
    `-ss <keyframe pts> -i IN -t <dur> -map 0:v:0 -map 0:a? -c copy -avoid_negative_ts make_zero -map_metadata 0`,
    plus `+faststart` for MP4/MOV. Never `-copyts`.
  - Precise runs `-ss <keyframe before> -i IN -ss <offset> -t <dur>`, the chosen encoder, and an
    audio re-encode (AAC for MP4, Opus for WebM/MKV).
  - Progress covers all segments. Cancel cleans up. Writes go through `output.rs`, and only
    confirmed overwrites are allowed.

## Files to Create / Modify

- Create:
  - `crates/media-core/src/{media_info,frames,preview,encoders,video_split_plan,video_split_exec,output}.rs`
  - `crates/media-core/src/ffmpeg/parse.rs`
  - `crates/media-core/tests/video_split_integration.rs`
- Create: `crates/media-core/tests/fixtures/video/`, the **only** video fixture folder (E2E reads it,
  as `e2e/helpers/app.ts:15` does for MP3). It holds committed small fixtures with a README recording
  how each was made, including:
  - an H.264 B-frame MP4 without an edit list;
  - TS and MKV files whose audio starts 0.5 s before the video;
  - an MPEG-2 + MP2 `.ts`;
  - an HEVC MP4, an MPEG-4 Part 2 AVI and an AC-3 MKV.
- Modify:
  - `crates/media-core/src/{lib.rs,error.rs,probe.rs,peaks.rs,silence.rs,naming.rs,split_plan.rs,split_exec.rs}`
  - `crates/media-core/tests/silence_integration.rs`
  - `src-tauri/src/commands/mp3_splitter.rs` (call sites only, so the workspace builds)

## Implementation Steps

1. Extract `ffmpeg/parse.rs` from `probe.rs`, then `output.rs` from `split_exec.rs` and
   `split_plan.rs`. Parameterise the extension in `naming.rs`. Run the MP3 tests and confirm they
   still pass unchanged.
2. Add the source-guard tests in `output.rs`:
   - the same file;
   - a case-only difference;
   - a destination that differs from the source path text but resolves to the same file after
     canonicalisation;
   - a confirmed overwrite of the source, which must still be refused.
3. Write `media_info` and `frames`:
   - parser unit tests on recorded stderr and framecrc text for MP4, MKV, TS and AVI;
   - a recorded stderr with an injected metadata key;
   - the packet cap.
4. Write `preview` and `encoders`:
   - unit tests for result classification, timeouts, `encoder_fits`, and the probe argument vectors
     as snapshots;
   - live probes where they succeed.
5. Generalise peaks and silence, and update their callers. Test on a video fixture with an audio gap
   and on the audio-leading fixtures.
6. Write the split plan with unit tests:
   - snapping and the shift report;
   - the encoder choice table and the "needs a choice" state;
   - the last segment, a marker exactly on a keyframe, and a single-segment file.
7. Write split execution with integration tests:
   - lossless cuts in MP4, MKV with B-frames, TS, AVI, audio-leading TS/MKV, the MP4 without an edit
     list, and MPEG-2 TS. The first packet of each segment must match the snapped source keyframe,
     by CRC or pts.
   - Precise VP9: each segment's first frame is within one frame of its marker.
   - Cancel leaves no temp files, and an unconfirmed conflict writes nothing.

## Todo

- [x] Shared parsers and `output.rs` (guard, stale-temp sweep, disk full); MP3 tests unchanged and green
- [x] Media probe with the cross-check and forced demuxer; frame table with its cap
- [x] Preview frames with bounds and keyframe-before seeking
- [x] Encoder detection with timeouts, serial hardware probes, `Unknown` results and `encoder_fits`
- [x] Peaks and silence generalised in one time reference
- [x] Video split plan and execution with integration tests across containers

## Verification

- `pnpm rust:test` (the whole workspace) with `MEDIA_CORE_FFMPEG` and `MEDIA_CORE_FFMPEG_VIDEO` set.
  The CI helper asserts that both are set.
- `pnpm rust:lint`, `pnpm rust:fmt`.

## Success Criteria

- Lossless segments start on the planned keyframe for every fixture container, including the
  audio-leading and no-edit-list files.
- Precise segments start within one frame.
- The source can never be replaced.
- No test leaves files behind.

## Risk Assessment

- **An MKV with B-frames still lands one keyframe off after the time-reference fix.**
  - Signal: the MKV integration test fails.
  - Response: confirm the cause with the fixture first. Add LosslessCut's seek compensation only if
    the cause is the demuxer seek itself, and test it.
- **Open-GOP HEVC or recovery-point keyframes are flagged as key but are not clean cut points.**
  - Signal: the first frames of a segment decode with errors.
  - Response: treat CRA and recovery points as not cuttable when the parser can tell. Otherwise
    document it in the precision notice.
- **Building the frame table for a multi-hour MKV or TS file on a hard disk takes 30 s or more.**
  - Response: show progress. Probe information appears first, and the timeline appears once the
    table is ready.

## Implementation notes (2026-12-16)

- **Whitelists dropped in favour of the build.** `-format_whitelist` and `-codec_whitelist` would
  only repeat what `--disable-everything` plus the enabled list already guarantee: the sidecar
  contains no other demuxer or decoder. Every later call still forces the probed demuxer with
  `-f`. `.principles/security.md` says so.
- **Missing system library.** The Linux loader's "error while loading shared libraries" becomes
  `MediaError::EngineDependencyMissing { library }`, verified in a container without libva.
- **Encoders on this machine** (Windows x64, NVIDIA): H.264 and HEVC through Media Foundation's
  hardware path both pass the trial.
- **FFmpeg's zero point depends on the mapped streams.** In the audio-first TS fixture, the first
  video frame is at 0.52 s when the audio is mapped too and at 0 when it is not. Every command that
  uses video times maps the cut's streams (video plus all audio, `frames::cut_maps`). Peaks,
  silence and still frames map one stream, so they measure the difference with two short packet
  listings and shift by it. This refines "one time reference" from the red team: same coordinates
  *and* same mapping.
- **Lossless parts are capped by frame count** (`-frames:v N`). `-t` alone also copied the next
  keyframe and the B-frames before it (28 packets instead of 25). In a closed group of pictures, the
  first N packets in decoding order are exactly the part's frames.
- **The first part starts at the file's beginning**, with no seek, so audio before the first video
  frame is kept, and a transport stream's imprecise seek cannot shorten it.
- **Matroska with B-frames seeks one keyframe early** (reproduced: targets up to 0.08 s past the
  keyframe failed at 25 fps with two B-frames). Lossless Matroska cuts aim half-way to the next
  keyframe, at most 1 s. Precise cuts don't need this: they decode from wherever the seek lands.
- **Open groups of pictures** (broadcast MPEG-2) carry B-frames shown before the keyframe a part
  starts on. Pure stream copy keeps them, and players drop or briefly show them broken. The tests
  check the first packet in decoding order; the precision notice covers the rest.
- **Fixtures:** ten files, 123–210 KB each, made by `scripts/fixtures/generate-video-fixtures.sh`
  with a development FFmpeg (libx264 for H.264 with B-frames: Media Foundation writes Constrained
  Baseline only). The script's header records how; there is no README, to keep Markdown in
  `plans/` and `docs/`.
