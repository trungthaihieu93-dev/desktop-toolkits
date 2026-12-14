# Tasks

Steps and verification commands are in
`plans/261213-1327-desktop-toolkit-mp3-splitter/`. Each group names its phase file.

## 1. Bundled FFmpeg (phase-04-ffmpeg-sidecar-provisioning.md)

- [x] 1.1 Minimal LGPL FFmpeg built for six targets with mp3 and silencedetect; verify with the clean-runner smoke test per target (release `ffmpeg-9.1-5`)
- [x] 1.2 Fetch script with checksum verification; verify it rejects a tampered binary

## 2. Media core (phase-05-media-core-engine.md)

- [x] 2.1 Probe with exact duration, details and tags; verify with integration tests including a variable bitrate file without a duration header
- [x] 2.2 Waveform peaks streamed from FFmpeg; verify memory stays flat on an hour-long file
- [x] 2.3 Silence detection with threshold, minimum duration and edge-span exclusion; verify two markers on the three-tone fixture
- [x] 2.4 Interval and equal-parts markers, frame snapping and placement limits; verify with table-driven unit tests
- [x] 2.5 Naming template, safe names and case-insensitive uniqueness; verify with unit tests including path separators and reserved names
- [x] 2.6 Lossless execution through temporary files with tags, track numbers and cover art; verify byte-identity of frames on short and hour-long files
- [x] 2.7 Source protection, conflict re-check at rename, cancel and failure cleanup; verify with the safety integration tests

## 3. Commands (phase-06-app-shell-and-commands.md)

- [x] 3.1 Commands for probe, peaks, silence, markers, plan, split and cancel, with argument validation; verify with Rust unit tests
- [x] 3.2 Job registry with frontend ids and early-cancel markers; verify cancel-before-register and exit cleanup in unit tests

## 4. Splitter screen (phase-07-mp3-splitter-ui.md)

- [x] 4.1 Open by dialog and drop, including the several-files message and replace confirmation; verify with component tests
- [x] 4.2 Waveform, playback preview, zoom and scroll; verify with component tests and the two-hour check (`e2e/specs/splitter-long.spec.ts`)
- [x] 4.3 Manual, silence and interval modes with suggestion review and replace confirmation; verify with reducer and component tests
- [x] 4.4 Segment list, template preview, output folder, precision notice; verify with component tests
- [x] 4.5 Run flow: conflicts, progress, cancel, summary and error messages; verify with component tests using mocked IPC
- [x] 4.6 Keyboard operation of every action; verify with a keyboard-only component test

## 5. End-to-end proof (phase-08-e2e-and-ci.md)

- [ ] 5.1 Manual, silence and interval splits, cancel, conflict prompt and error cases on the real app; verify with the splitter E2E specs on Windows and Linux (passing on Windows; Linux waits for the first CI run)

## Workflow follow-up

- Archive this change in phase 8, after every scenario maps to a passing test.
