---
phase: 5
title: "Phase 5: Media core engine"
status: in-progress
priority: P1
effort: "5d"
dependencies: [1, 2, 4]
---

# Phase 5: Media core engine

## Overview

Implement `crates/media-core`, a Rust library with no Tauri dependency that probes an MP3,
computes waveform peaks, detects silence, builds a split plan and executes it losslessly
through the FFmpeg binary, with progress, cancellation, and no way to damage a user's files.

<!-- Updated: OpenSpec spec 2026-12-13 - title rule, unknown-token error, edge silence spans -->
<!-- Updated: Red Team 2026-12-13 - temp-file writes, input protection, name validation, cancel and failure cleanup, long-file and VBR proof, CI wiring -->

## Context

- Research: [researcher-01](./research/researcher-01-ffmpeg-sidecar-distribution.md), sections B4, B6 (console window) and C.
- Behaviour is specified by the MP3 splitter spec written in phase 2; this phase implements it.
- Development can start against any local FFmpeg through `MEDIA_CORE_FFMPEG` before phase 4
  finishes, but the phase is complete only when tests pass against the phase 4 binary.
- The research command for splitting passes `-y` and writes to the final name. This plan
  does not: FFmpeg only ever writes to a temporary path that this crate created.

## Requirements

### Engine

- The crate never locates FFmpeg itself. Callers pass a path; tests read `MEDIA_CORE_FFMPEG`.
- FFmpeg is spawned with `tokio::process`, with `CREATE_NO_WINDOW` on Windows,
  `kill_on_drop(true)`, and no shell. Input is always opened with `-f mp3`.
- Every long operation takes a cancellation token.
  - Split runs keep stdin piped: cancel writes `q`, waits for exit up to a timeout, then kills.
  - Probe, peaks and silence runs pass `-nostdin` and are cancelled by killing the process.
  - In both cases the code waits for the process to exit before touching its files.

### Probe, peaks, silence

- Probe returns sample rate, channel layout, bitrate, MPEG version, tags, whether cover art
  is present, and an exact duration and frame count. Tags come from `-f ffmetadata -`;
  stream facts from `-i` stderr; exact duration and frame count from a stream-copy pass to
  the `null` muxer, so files without a Xing or Info header are measured, not estimated.
- A file that is not an MP3 is rejected at probe with its own error.
- Peaks are computed in Rust from 8 kHz mono `s16le` streamed on stdout, never buffered whole.
- Silence detection parses `silencedetect` stderr lines, treats an unmatched `silence_start`
  as running to the end of file, and converts spans to markers at each span's midpoint.
  Spans that touch the start or end of the file produce no marker.

### Plan

- Marker generators exist for fixed interval and for equal parts.
- The plan builder snaps markers to MP3 frame boundaries: 1152 samples per frame for MPEG-1
  Layer III, 576 for MPEG-2 and 2.5 (from the MPEG audio specification; proven here by the
  22.05 kHz fixture). It rejects out-of-range, duplicate and too-close markers.
- Output names come only from the naming template. Tokens: `{name}` (source file stem),
  `{title}`, `{artist}`, `{album}`, `{index}`, `{index:02}` style zero padding, `{count}`, `{start}`.
  A template with an unknown token is an error.
- Every output name is one normal path component after expansion. Path separators, `..`,
  control characters, Windows reserved names, and trailing dots and spaces coming from tags
  or the template are removed or replaced, and over-long names are shortened.
- Names within a plan are unique when compared case-insensitively and Unicode-normalised.
- An output path that resolves to the input file is an error, compared on canonical paths.
- The plan lists outputs that already exist, as conflicts.

### Execution

- One FFmpeg process per segment with `-ss`/`-to` before `-i`, `-c copy`,
  `-map 0:a:0 -map 0:v?`, `-map_metadata 0`, `-id3v2_version 3`, a per-segment title equal to
  the output file name without its extension, and `track=<n>/<total>`.
- FFmpeg writes to a uniquely named temporary file in the output folder. On success the
  file is renamed to its final name. The temporary path is a real file path, so the
  Xing/Info header is still rewritten.
- Conflicts are checked again at rename time. Without the caller's overwrite permission an
  existing final file is never replaced, even if it appeared after the plan was built.
- The cancellation token is checked before each segment starts.
- On cancel or on any failure (FFmpeg error, disk full, permission denied) the temporary
  file is deleted, with retries on Windows, and the run stops. Completed segments stay.
- Every outcome, success, cancel or error, carries the list of segments written.
- Progress is reported per segment and overall, from `-progress pipe:1`.
- All errors are one `thiserror` enum with variants a UI can map to messages: file not
  found, not an MP3, FFmpeg missing, FFmpeg failed with captured stderr tail, output folder
  not writable, output would overwrite the source, name conflict, cancelled.

## Files to Create / Modify

- Create: `crates/media-core/Cargo.toml`
- Create: `crates/media-core/src/lib.rs`, `error.rs`
- Create: `crates/media-core/src/ffmpeg/mod.rs`, `runner.rs`, `progress.rs`
- Create: `crates/media-core/src/probe.rs`, `peaks.rs`, `silence.rs`
- Create: `crates/media-core/src/markers.rs`, `split_plan.rs`, `naming.rs`, `split_exec.rs`
- Create: `crates/media-core/tests/fixtures/` (MP3 files and captured FFmpeg stderr text)
- Create: `crates/media-core/tests/support/mp3_frames.rs` (independent frame-header parser, used as ground truth), `tests/support/long_fixture.rs`
- Create: `crates/media-core/tests/split_integration.rs`, `probe_integration.rs`, `silence_integration.rs`, `safety_integration.rs`
- Create: `scripts/fixtures/generate-mp3-fixtures.sh` (documents how the committed fixtures were made)
- Modify: `Cargo.toml` (workspace member)
- Modify: `.github/workflows/ci.yml` (set `MEDIA_CORE_FFMPEG` to the fetched sidecar in the `unit` jobs)

## Implementation Steps

1. Generate fixtures once with a full FFmpeg and commit them: CBR 44.1 kHz stereo with ID3
   tags and cover art; VBR with a Xing header; VBR without a Xing header; 22.05 kHz MPEG-2;
   three tones separated by silence; trailing silence; a 30-second low-bitrate mono file;
   a file whose tags contain path separators and `..`; a non-MP3 file renamed `.mp3`. The
   minimal sidecar has no MP3 encoder, so fixtures cannot be generated at test time.
2. Write the test support code: the frame parser, and a builder that makes an hour-long MP3
   by repeating a fixture's audio frames without its header frame. A stream-copy pass
   through FFmpeg then gives the long VBR file a correct Xing header.
3. Capture stderr from the pinned FFmpeg for `-i`, `silencedetect` and `-progress` runs into
   text fixtures, then write the parsers test-first against them.
4. Implement the runner: spawn, line readers, progress parsing, both cancel styles.
5. Implement probe, peaks and silence detection on the runner.
6. Implement markers, frame snapping, plan validation and naming as pure functions with
   table-driven unit tests.
7. Implement execution: temporary file, rename, conflict re-check, cleanup, outcome report.
8. Write the integration tests listed under Verification and set `MEDIA_CORE_FFMPEG` in CI.

## Todo

- [x] MP3 and stderr fixtures committed with their generation script
- [x] Test support: independent frame parser and long-file builder
- [x] Runner with progress parsing, both cancel styles, kill on drop, no console window on Windows
- [x] Probe with exact duration and frame count; peaks; silence detection
- [x] Marker generators, frame snapping, plan validation
- [x] Naming template, single-component validation, case-insensitive uniqueness, source protection
- [x] Execution through temporary files with rename, conflict re-check, cleanup and outcome report
- [x] Unit tests for every pure function and parser
- [ ] Integration tests green against the phase 4 binary on Windows, macOS and Linux (green on Windows against FFmpeg 9.1 full build; phase 4 binary and macOS/Linux pending)
- [ ] `MEDIA_CORE_FFMPEG` set in the CI `unit` jobs (moved into phase 4's CI commit, which adds the fetch step it points at)

## Verification

- `cargo test -p media-core` passes with `MEDIA_CORE_FFMPEG` set. When `CI` is set and the
  variable is missing, integration tests fail instead of skipping.
- `cargo tree -p media-core` shows no `tauri` crate.
- Correctness, using the independent frame parser as ground truth, on the short fixtures
  and on hour-long CBR, VBR-with-Xing and VBR-without-Xing files, with cuts near the end:
  - Segment count equals marker count plus one, for each of the three marker sources.
  - The frames of all segments, in order, are byte-identical to the source's frames: none
    lost, none duplicated, none re-encoded.
  - Each segment starts at its snapped marker's frame.
  - Each segment's probed duration matches its frame count, proving the header was rewritten.
  - Tags, track numbers and cover art are present on every segment.
- Analysis:
  - Silence detection on the three-tone fixture yields two markers inside the silent gaps.
  - Probe reports the true duration of the VBR file without a Xing header.
  - Peaks for the hour-long file finish with memory use that does not grow with file
    length, and the run time is recorded.
- Safety:
  - A plan whose output would be the source file is rejected, including a name differing
    only in letter case on Windows and macOS.
  - Tags containing separators or `..` produce names inside the output folder.
  - A file created at a final path after planning is not replaced without overwrite permission.
  - Cancelling from the progress callback after the first of 300 segments ends as cancelled,
    with fewer than 300 files, no temporary file, and an accurate written list.
  - A simulated FFmpeg failure mid-run leaves no temporary or truncated file.
  - Dropping the future of a running operation leaves no FFmpeg process behind.
  - A non-MP3 input and an unwritable folder each return their specific error variant.

## Success Criteria

All three split modes produce frame-exact, tagged, lossless segments through the public API
on the three operating systems, including hour-long and VBR files, no test can make the
crate overwrite or delete a file it did not create, and every item under Verification is
an automated test.

## Risk Assessment

- **FFmpeg's MP3 seeking is not frame-exact on long or VBR files, or adjacent `-ss`/`-to`
  runs duplicate or drop a frame.** Signal: the byte-identity test fails on any fixture.
  Response: switch execution to one `segment` muxer pass with `-segment_times`, then a
  stream-copy pass per file to set its title and track number, still through temporary
  files. The public API and the plan type do not change.
- **Per-segment seeking is slow on long files.** Signal: the hour-long 20-segment split
  takes more than a few times one stream-copy pass. Response: the same `segment` muxer switch.
- **Cover art may not survive input seeking, and `track` may not map to `TRCK`.** Signal: the
  tag and cover assertions fail. Response: write tags and cover in a second stream-copy pass
  per segment; adjust only `split_exec.rs`.
- **FFmpeg stderr formats are not a stable contract.** Signal: parser fixture tests fail after
  an FFmpeg version bump. Response: re-capture fixtures and fix parsers in the same change
  that bumps the pin.
- **The exact-duration pass is slow on very large files.** [UNVERIFIED] its cost. Signal: the
  hour-long probe takes more than a few seconds. Response: show the estimate first and
  replace it when the exact pass finishes; markers are validated against the exact value.
- **Bit-reservoir artefact.** The first frame of a segment can decode as a click or about
  26 ms of silence. This is inherent to stream copy and is stated in the spec and the UI;
  it is not a defect to fix in this plan.

## Implementation notes (2026-12-13)

Measured before building, with a throwaway frame parser and the FFmpeg 9.1 full build:

- Input-side `-ss` with stream copy adds one frame of pre-roll per cut. Output-side `-ss`/`-to`
  without `-copyts` drops a frame for files with a LAME header, because FFmpeg shifts timestamps
  by the encoder delay and discards the first frame. Output-side cuts with `-copyts`, half a frame
  before each boundary, are byte-identical.
- Output-side seeking drops cover art, and FFmpeg cannot reopen a one-frame MP3, so cuts go into
  the NUT container and a second pass adds tags and cover art.
- The plan's "per-segment seeking is slow" signal fired: on an hour-long file one stream-copy pass
  takes 1.6 s, per-segment cutting about 1.6 s per segment, the `segment` muxer 2.3 s for five
  cuts. Execution therefore uses the pre-decided fallback: one `segment` muxer pass, then a tag
  pass per file. Progress reports a `cutting` and a `finishing` stage.
- Frame counts come from the `framecrc` muxer (one line per frame) rather than the `null` muxer.
- `silencedetect` reports times on the decoded audio, which omits encoder delay and padding, so a
  span within three frames of an edge counts as touching it.

Phase 4 consequences: the minimal FFmpeg build must also enable the `framecrc` and `nut` muxers and
the `nut` demuxer.

Results on Windows: 46 unit and 26 integration tests pass. Hour-long CBR, VBR with header and VBR
without header split into five segments in about 6 s each, byte-identical. Peaks for two hours of
audio took 11.6 s and grew memory by 152 KiB (the decoded audio would be 112 MB).
