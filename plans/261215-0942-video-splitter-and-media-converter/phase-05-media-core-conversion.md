---
phase: 5
title: "Phase 5: Media core: conversion"
status: completed
priority: P1
effort: "4d"
dependencies: [1, 3, 4]
---

# Phase 5: Media core: conversion

<!-- Updated: Red Team 2026-12-15 - source guard, per-source encoder fit, encoder results not cached as failures, OS-encoder coverage in CI -->

## Overview

Add conversion to `crates/media-core`. It needs:

- a target model;
- the remux compatibility rules;
- FFmpeg argument building per encoder;
- execution with progress, cancel and safe output;
- the 360p preview copy that the splitter uses as its playback fallback.

## Context

- Research: [researcher-01](./research/researcher-01-ffmpeg-video-sidecar.md) Q1, Q5 and Q7.
  Media Foundation needs `nv12` input and, for HEVC, `-hw_encoding 1`. HEVC in MP4 needs the `hvc1`
  tag. VAAPI needs `-init_hw_device` and `hwupload`.
- Reuse from phase 4: `media_info` (with its forced demuxer), `encoders`
  (`EncoderSupport`, `encoder_fits`), `output.rs` (source guard, temp files, disk full), the runner and
  the progress clock.
- Argument vectors for MF, VideoToolbox and VAAPI are snapshot-tested as pure unit tests, because the
  Windows Server and Linux CI runners cannot run those encoders.

## Requirements

- **Targets (`convert/target.rs`).**
  - Video outputs:
    - MP4 with H.264 or HEVC from an OS encoder, plus AAC;
    - WebM with VP9 or AV1, plus Opus;
    - MKV with any of those video and audio codecs.
  - Audio outputs: MP3 (LAME VBR), AAC in M4A, WAV (PCM 16 or 24 bit, following the source), FLAC
    and Opus.
  - Resolution: source, 2160p, 1080p, 720p or 480p. Never upscale, and keep the width even with `-2`.
  - Quality: high, balanced or small. Map each level to one documented setting per encoder:
    - CRF for libvpx-vp9 and libsvtav1;
    - the quality or bitrate options for MF, VideoToolbox and VAAPI;
    - the VBR level for LAME;
    - bitrates for AAC and Opus;
    - the compression level for FLAC.
- **Remux (`convert/remux.rs`).**
  - A table maps each codec to the containers that accept it.
  - Remux is offered only when every kept stream fits the target.
  - Kept streams are the first video stream and every audio stream. The plan lists the streams it
    drops, for example subtitles and data.
  - `+faststart` for MP4.
- **Argument building (`convert/args.rs`).** A pure function of the source info, the target and
  `EncoderSupport`, unit-tested for every encoder path. Paths that need special handling:
  - MF: `nv12`, plus `-hw_encoding 1` when the probe needed it;
  - VideoToolbox;
  - VAAPI: `format=nv12,hwupload`;
  - `hvc1` for HEVC;
  - metadata carried over with `-map_metadata 0`;
  - cover art copied as an attached picture for MP3, M4A and FLAC when the source has it.
- **Plan and execute (`convert/exec.rs`).**
  - `plan_conversion` validates the request. It refuses an output that is the source (the
    `output.rs` guard, checked before conflicts), and returns the output path, the conflicts, and any
    encoder that is unavailable or does not fit this source (`encoder_fits`), with its reason. The
    default name for a same-format conversion in the source folder gets a suffix such as
    `{name} (converted)`, so it never collides with the source.
  - `execute_conversion` runs with progress and cancel, writes through `output.rs`, and replaces a
    file only when the user confirmed it.
- **Preview copy (`convert/preview_copy.rs`).**
  - A fixed target: 360p WebM, VP9 (`-deadline realtime -cpu-used 8 -row-mt 1 -g 30`) plus Opus.
  - Written to a caller-given cache folder, with progress and cancel.

## Files to Create / Modify

- Create: `crates/media-core/src/convert/{mod,target,remux,args,exec,preview_copy}.rs`
- Create: `crates/media-core/tests/convert_integration.rs`
- Modify: `crates/media-core/src/{lib.rs,error.rs}`

## Implementation Steps

1. Write the target model and the remux table, with unit tests for every codec and container pair.
2. Write the argument builder, with table-driven unit tests for each encoder path and quality level.
3. Write planning and execution, reusing `output.rs`.
4. Write integration tests. Each probes its result's container, codecs and duration (within 0.1 s or
   one frame):
   - VP9 to WebM, and AV1 to WebM;
   - H.264 in MKV remuxed to MP4;
   - video to MP3, M4A, WAV, FLAC and Opus;
   - FLAC to MP3, and MP3 to FLAC;
   - one OS-encoder MP4 conversion, which skips with a reason where the probe fails. The macOS unit
     job, which is blocking, must run it with VideoToolbox: on macOS a skip fails the test;
   - converting a source to the same format in its own folder never touches the source;
   - cancel and an unconfirmed conflict.
5. Write the preview copy, and test it on a fixture.

## Todo

- [x] Target model and remux table
- [x] Argument builder with unit tests
- [x] Plan and execute with safe output
- [x] Integration tests for all four modes
- [x] Preview copy

## Verification

- `pnpm rust:test` with both FFmpeg variables set; `pnpm rust:lint`; `pnpm rust:fmt`.

## Success Criteria

Every converter mode has a passing integration test that verifies its output by probing. The
OS-encoder path passes on every machine whose probe succeeds.

## Risk Assessment

- **An OS encoder passes the probe but fails on real input**, as with MF on 1080p yuv420p. Signal: the
  job fails after the probe passed. Response: the job reports the encoder's error in plain words and
  suggests WebM. Add that case to `encoder_fits`, so the check runs for each source at planning time.
- **Quality settings differ widely between encoders.** Response: document what each level means per
  encoder in the design notes. Equal quality across encoders is not promised.
- **VideoToolbox does not work in the macOS CI VM** ([UNVERIFIED]; researcher-01 open question 5).
  - Signal: the macOS OS-encoder test fails in CI.
  - Response, in order:
    1. Try `-allow_sw 1` in the probe and the job.
    2. If that still fails, ask the user to choose between two options: a self-hosted or local run as
       the required check, or a non-blocking check.

## Implementation notes (2026-12-16)

- Encoder settings live in `encoding.rs`, shared with the precise cut. Media Foundation uses its
  quality mode (`-rate_control quality -quality N`), verified with hardware H.264 and HEVC here.
  VideoToolbox uses a bitrate scaled to the output height, because its constant quality works on
  Apple silicon only.
- Remux is offered only to a container other than the source's (approved design decision,
  2026-12-16) and keeps the cut's mapping: video plus every audio stream. Cover art and
  subtitle/data streams are listed as left out.
- WAV keeps 24 bits for lossless sources (FLAC, ALAC, 24/32-bit PCM), 16 otherwise.
- All conversion integration tests pass locally, including an H.264 MP4 through Media Foundation.
  The macOS CI check (VideoToolbox must encode there) waits for the first CI run with the video
  sidecar.
