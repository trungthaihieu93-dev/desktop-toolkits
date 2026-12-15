# Tasks

The steps and verification commands are in `plans/261215-0942-video-splitter-and-media-converter/`.
Each group names the phase file that executes it.

## 1. Screen design (phase-02-screen-designs.md)

- [ ] 1.1 Video splitter screen and mockup, covering every scenario in this change's video-splitter spec; verified by user approval recorded in `.design/screens/video-splitter.md`

## 2. Video engine (phase-03-video-ffmpeg-sidecar.md)

- [ ] 2.1 LGPL video engine for six targets with TS, AVI and MPEG-2 support; verify with the per-container lossless round trip in the smoke test
- [ ] 2.2 Fetch script with checksums for both engines; verify it rejects a tampered binary

## 3. Media core (phase-04-media-core-video-splitting.md)

- [ ] 3.1 Probe with forced format, whitelists and stream facts cross-checked; verify with parser tests including an injected metadata key
- [ ] 3.2 Frame table in the engine's seek coordinates with a packet cap; verify with parser tests for MP4, MKV, TS and AVI
- [ ] 3.3 Still frames bounded in size and time, keyframe at or before the time when not exact; verify with unit and integration tests including the last group of pictures
- [ ] 3.4 Encoder detection with timeouts, one hardware probe at a time, and a fit check per source; verify with unit tests and live probes where available
- [ ] 3.5 Peaks and silence for a video's audio in the same time reference; verify with the audio-leading fixtures
- [ ] 3.6 Lossless and precise split plans and execution; verify with `crates/media-core/tests/video_split_integration.rs` across containers
- [ ] 3.7 Source never an output, even after confirmation; temp sweep; disk full; verify with `output.rs` unit tests

## 4. Engines and commands (phase-06-engines-and-commands.md)

- [ ] 4.1 Engine status per engine, with a reason for a missing system library; verify with Rust tests using stub engines that are missing, exit with 127, or hang
- [ ] 4.2 Shell gating per engine and the About credits; verify with `src/app/app-shell.test.tsx` and the About dialog test
- [ ] 4.3 Video splitter commands, frame table cached in the backend, bounded still frames; verify with command tests
- [ ] 4.4 Preview copies with opaque ids and per-instance folders; verify with command tests

## 5. Splitter screen (phase-07-video-splitter-ui.md)

- [ ] 5.1 Shared components moved without changing MP3 splitter behaviour; verify that the MP3 splitter test suite passes unchanged
- [ ] 5.2 Timeline with keyframe marks, thumbnails, markers and frame stepping; verify with component tests
- [ ] 5.3 Playability check, fallback, still frames and preview copy; verify with component tests using mocked media events
- [ ] 5.4 Modes, cut modes, output, conflicts, progress, cancel, summary, errors and keyboard use; verify with `src/tools/video-splitter/video-splitter-page.test.tsx`

## 6. End-to-end proof (phase-09-e2e-and-ci.md)

- [ ] 6.1 Playback, time origin, fallback, lossless, precise, cancel and conflict on the real app; verify with the video splitter E2E specs on Windows and Linux
