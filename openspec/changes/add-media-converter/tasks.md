# Tasks

The steps and verification commands are in `plans/261215-0942-video-splitter-and-media-converter/`.
Each group names the phase file that executes it.

## 1. Screen design (phase-02-screen-designs.md)

- [x] 1.1 Media converter screen and mockup, covering every scenario in this change's spec; verified by user approval recorded in `.design/screens/media-converter.md`

## 2. Conversion core (phase-05-media-core-conversion.md)

- [x] 2.1 Target model and remux table; verify with unit tests for every codec and container pair
- [x] 2.2 Argument building for each encoder path and quality level; verify with table-driven unit tests and argument snapshots for the operating-system encoders
- [x] 2.3 Plan and execute with the source guard, conflicts, cancel and disk full; verify with `crates/media-core/tests/convert_integration.rs`
- [ ] 2.4 All four modes produce probed-valid outputs, including one operating-system encode on the macOS runner; verify with `crates/media-core/tests/convert_integration.rs`
- [x] 2.5 Preview copy (used by the video splitter); verify with an integration test

## 3. Commands (phase-06-engines-and-commands.md)

- [x] 3.1 `probe_media`, encoder support with recheck, plan and execute commands; verify with command tests

## 4. Converter screen (phase-08-media-converter-ui.md)

- [x] 4.1 Output kinds, formats, remux, codecs with reasons, resolution and quality; verify with reducer and format-option tests
- [x] 4.2 Output name, source guard message, conflicts, progress, cancel, result, errors and keyboard use; verify with `src/tools/media-converter/media-converter-page.test.tsx`

## 5. End-to-end proof (phase-09-e2e-and-ci.md)

- [ ] 5.1 Video, audio, remux and encoder availability on the real app; verify with the media converter E2E specs on Windows and Linux
