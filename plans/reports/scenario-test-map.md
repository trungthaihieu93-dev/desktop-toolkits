# Scenario to test map

Traceability from every scenario in `openspec/specs/app-shell/spec.md` and `openspec/specs/mp3-splitter/spec.md` (archived 2026-12-15) to the automated tests that check it. Totals: 55 scenarios, 37 covered, 14 partial, 4 gaps. Test paths are relative to the repository root. Tests were read directly; Rust unit tests in `split_plan.rs` and `naming.rs` were judged from their names plus spot-checked assertions.

## App shell

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Tool catalogue grouped by category | Catalogue on launch | `src/app/app-shell.test.tsx::shows the catalogue with Multimedia and the MP3 Splitter on launch`; `e2e/specs/app-shell.spec.ts::shows the catalogue with Multimedia and the MP3 Splitter` | vitest, e2e | Covered |
| Navigate between catalogue and tools | Open a tool from the catalogue | `src/app/app-shell.test.tsx::opens a tool from the catalogue and marks it in the sidebar` | vitest | Covered |
| Navigate between catalogue and tools | Open a tool from the sidebar | `src/app/app-shell.test.tsx::opens a tool from the sidebar and returns to the catalogue`; `e2e/specs/app-shell.spec.ts::opens the MP3 Splitter from the sidebar and returns to the catalogue` | vitest, e2e | Covered |
| Navigate between catalogue and tools | Return to the catalogue | Same two tests as above | vitest, e2e | Covered |
| Keyboard navigation | Open a tool with the keyboard | `src/app/app-shell.test.tsx::opens a tool with the keyboard alone` | vitest | Partial (Enter opens the tool; the visible focus marker before Enter is not asserted) |
| Theme follows the operating system | Dark system appearance | none (`src/styles/tokens.css` has the dark media block, untested) | none | Gap |
| Theme follows the operating system | Appearance changes while running | none | none | Gap (justified manual: system theme switching) |
| About dialog with third-party notices | Open the About dialog | `src/app/about-dialog.test.tsx::shows the version, the FFmpeg credit, its licence text and a source link`; `e2e/specs/app-shell.spec.ts::shows the About dialog with the FFmpeg notice` | vitest, e2e | Covered |
| Media engine availability | Engine available | `src/app/app-shell.test.tsx::opens a tool from the catalogue and marks it in the sidebar`; `e2e/specs/app-shell.spec.ts::shows the catalogue with Multimedia and the MP3 Splitter` | vitest, e2e | Covered |
| Media engine availability | Engine missing | `src/app/app-shell.test.tsx::explains a missing media engine and disables tools that need it`; `src-tauri/src/engine.rs::a_missing_sidecar_is_reported_unavailable` | vitest, rust-unit | Partial (the splitter item is only marked disabled, never clicked; "no other engine on the system" is not tested) |
| Offline operation | No network connection | `e2e/specs/app-shell.spec.ts` checks CSP violations only, not network use | e2e (partial signal) | Gap (justified manual: network offline) |

## MP3 splitter

### Opening and input

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Open an MP3 file | Open by file dialog | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::opens a file and shows its details, its waveform and one segment`; `e2e/specs/splitter-manual.spec.ts::splits at a marker placed at the playhead` | vitest, e2e | Covered |
| Open an MP3 file | Open by dropping a file | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::asks before a dropped file replaces one that has markers` (only the replace path; no test drops one file into an empty window) | vitest | Partial |
| Open an MP3 file | Several files dropped | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::opens nothing when several files are dropped, and says one file at a time` | vitest | Covered (component level; the OS drop itself is a justified manual check) |
| Replace the open file | Confirm replacing a file with markers | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::asks before a dropped file replaces one that has markers`; `src/tools/mp3-splitter/splitter-reducer.test.ts::keeps the open file when a new one fails, and shows the error` | vitest | Covered |
| Reject unusable input | File is not an MP3 (name ends in .mp3) | `crates/media-core/tests/probe_integration.rs::rejects_a_file_that_is_not_mp3`; `crates/media-core/src/probe.rs::recognises_files_that_are_not_mp3`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::keeps the open file when a non-MP3 is chosen`; `e2e/specs/splitter-errors.spec.ts::explains a file that is not an MP3` | rust-integration, rust-unit, vitest, e2e | Covered |
| Reject unusable input | File no longer exists | `crates/media-core/tests/probe_integration.rs::reports_a_missing_file`; `src/tools/mp3-splitter/error-messages.test.ts::uses the spec's titles for user-facing failures` (checks the "File not found" title only) | rust-integration, vitest | Partial (no UI test shows the message after opening a missing file) |

### Details and duration

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Show file details | Details of a tagged file | `crates/media-core/tests/probe_integration.rs::probes_a_tagged_cbr_file_with_cover_art`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::opens a file and shows its details, its waveform and one segment` | rust-integration, vitest | Partial (UI test checks sample rate, bitrate, channels, artist, album and cover art; the title and duration are not asserted in the UI) |
| Exact duration | Variable bitrate file without a duration header | `crates/media-core/tests/probe_integration.rs::measures_the_true_duration_of_vbr_without_a_header` | rust-integration | Covered |

### Waveform and playback

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Waveform display | Zoom into the waveform | `src/tools/mp3-splitter/waveform-adapter.test.ts::zooms at once after the audio is decoded`; `src/tools/mp3-splitter/waveform-adapter.test.ts::holds a zoom asked for before the audio is decoded and applies the latest one after`; `e2e/specs/splitter-long.spec.ts::opens, stays responsive, and splits into 20 parts` (clicks Zoom in) | vitest, e2e | Partial (no test scrolls the zoomed waveform) |
| Waveform display | Long file | `e2e/specs/splitter-long.spec.ts::opens, stays responsive, and splits into 20 parts` | e2e | Covered (responsiveness is logged, not asserted against a budget) |
| Playback preview | Seek by clicking | `e2e/specs/splitter-long.spec.ts::opens, stays responsive, and splits into 20 parts` (click on waveform, position changes) | e2e | Covered |
| Playback preview | Play one segment | none (the page calls `playRange` from the segment action, but no test asserts it) | none | Gap |

### Markers by hand

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Place markers by hand | Add a marker at the playback position | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::adds a marker at the playhead with M, previews the names and splits`; `e2e/specs/splitter-manual.spec.ts::splits at a marker placed at the playhead` | vitest, e2e | Covered |
| Place markers by hand | Nudge a marker by one frame | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::moves the selected marker by one frame with the arrow keys and deletes it`; `src/tools/mp3-splitter/splitter-reducer.test.ts::nudges a marker by one frame and stops at the limits`; `e2e/specs/splitter-manual.spec.ts::moves a selected marker with the arrow keys and deletes it` | vitest, e2e | Covered |
| Place markers by hand | Delete a marker | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::moves the selected marker by one frame with the arrow keys and deletes it`; `src/tools/mp3-splitter/splitter-reducer.test.ts::deletes a marker, merging its two segments` | vitest, e2e | Covered |
| Marker placement limits | Marker dragged past the end | `src/tools/mp3-splitter/splitter-reducer.test.ts::stops a marker dragged past the end at the last frame boundary` (the waveform drag gesture itself is not exercised) | vitest | Covered (reducer level) |
| Marker placement limits | Two markers on the same frame | `src/tools/mp3-splitter/splitter-reducer.test.ts::refuses to move a marker onto another marker's frame`; `crates/media-core/src/split_plan.rs::rejects_markers_at_the_edges_and_duplicates` | vitest, rust-unit | Covered |

### Silence and interval markers

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Suggest markers from silence | Three tracks separated by silence | `crates/media-core/tests/silence_integration.rs::suggests_one_marker_inside_each_gap_between_tracks`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::suggests markers from silence and blocks the split until they are reviewed` (also checks -50 dB and 1.5 s defaults); `e2e/specs/splitter-silence.spec.ts::suggests a marker in each gap, and splits once they are accepted` | rust-integration, vitest, e2e | Covered |
| Suggest markers from silence | Silence at the start and end | `crates/media-core/tests/silence_integration.rs::silence_at_the_start_and_end_gives_no_marker`; `crates/media-core/src/silence.rs::silence_at_the_edges_gives_no_marker` | rust-integration, rust-unit | Covered |
| Review suggested markers | Accept suggestions | `src/tools/mp3-splitter/splitter-reducer.test.ts::replaces markers with suggestions and blocks the split until they are reviewed`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::suggests markers from silence and blocks the split until they are reviewed` | vitest | Covered |
| Review suggested markers | Cancel detection | `crates/media-core/tests/silence_integration.rs::detection_can_be_cancelled` (returns Cancelled; no UI test for cancel or for "no markers suggested") | rust-integration | Partial |
| Markers by interval or equal parts | Fixed interval | `crates/media-core/src/markers.rs::interval_leaves_a_shorter_last_segment`; `crates/media-core/src/split_plan.rs::snaps_to_the_nearest_frame`; `e2e/specs/splitter-interval.spec.ts::splits every 12 seconds, with the remainder as the last part` | rust-unit, e2e | Covered |
| Markers by interval or equal parts | Equal parts | `crates/media-core/src/markers.rs::equal_parts_divide_the_duration`; `crates/media-core/tests/split_integration.rs::interval_and_equal_part_markers_split_losslessly`; `e2e/specs/splitter-interval.spec.ts::splits into equal parts` | rust-unit, rust-integration, e2e | Covered |
| Confirm before replacing markers | Regenerate with existing markers | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::asks before generated markers replace existing ones` (interval path; the silence path is not tested) | vitest | Covered |

### Frame boundaries and precision

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Cuts on frame boundaries | Marker between frames | `crates/media-core/src/split_plan.rs::snaps_to_the_nearest_frame` (the displayed boundary time is not asserted in the UI) | rust-unit | Partial |
| Cuts on frame boundaries | Precision notice | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::opens a file and shows its details, its waveform and one segment` (asserts only "Cuts land on MP3 frames, about 26 ms apart"; the "faint click" clause is not asserted) | vitest | Partial |

### Output

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Lossless output | Segments reproduce the source | `crates/media-core/tests/split_integration.rs::manual_markers_split_every_kind_of_file_losslessly`; `crates/media-core/tests/split_integration.rs::interval_and_equal_part_markers_split_losslessly`; `crates/media-core/tests/split_integration.rs::hour_long_files_split_losslessly` (frame-by-frame byte comparison) | rust-integration | Covered |
| Output names from a template | Template preview | `crates/media-core/src/naming.rs::previews_the_spec_example`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::adds a marker at the playhead with M, previews the names and splits` | rust-unit, vitest | Covered |
| Output names from a template | Unknown token | `crates/media-core/src/naming.rs::rejects_bad_templates`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::marks an invalid template and blocks the split` | rust-unit, vitest | Covered |
| Safe output names | Tag with a path separator | `crates/media-core/tests/safety_integration.rs::tag_values_never_place_files_outside_the_output_folder`; `crates/media-core/src/naming.rs::sanitises_separators_and_parent_references`; `crates/media-core/src/split_plan.rs::tag_values_cannot_leave_the_output_folder` | rust-integration, rust-unit | Covered |
| Safe output names | Reserved Windows name | `crates/media-core/src/naming.rs::avoids_windows_reserved_names` | rust-unit | Covered |
| Unique output names | Names differing only in case | `crates/media-core/src/naming.rs::makes_names_unique_ignoring_case_and_normalisation` | rust-unit | Covered |
| Tags, track numbers and cover art | Tagged segments | `crates/media-core/tests/split_integration.rs::segments_carry_tags_track_numbers_and_cover_art` | rust-integration | Covered |
| Output folder | Default folder | `src/tools/mp3-splitter/splitter-reducer.test.ts::opens a file and defaults the output folder to the file's folder`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::adds a marker at the playhead with M, previews the names and splits` (asserts the output folder sent to `execute_split`) | vitest | Covered |
| Output folder | Folder not writable | `crates/media-core/tests/safety_integration.rs::an_unwritable_folder_stops_before_anything_is_written`; `crates/media-core/src/split_plan.rs::requires_an_existing_output_folder`; `crates/media-core/src/split_exec.rs::an_unwritable_folder_is_reported`. The e2e test `e2e/specs/splitter-errors.spec.ts::explains an output folder that does not exist and blocks the split` covers a missing folder, not the not-writable message | rust-integration, rust-unit, e2e | Partial (no UI test for the not-writable message) |
| The source file is never overwritten | Output named like the source | `crates/media-core/src/split_plan.rs::refuses_to_overwrite_the_source_ignoring_case`; `src/tools/mp3-splitter/error-messages.test.ts::uses the spec's titles for user-facing failures` | rust-unit, vitest | Covered |
| Existing files replaced only after confirmation | Confirm replacement | `crates/media-core/src/split_plan.rs::lists_existing_outputs_as_conflicts`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::asks before replacing existing files and passes only the confirmed names`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::going back from the conflict prompt writes nothing`; `e2e/specs/splitter-errors.spec.ts::asks before replacing an existing file, and going back writes nothing` | rust-unit, vitest, e2e | Covered |
| Existing files replaced only after confirmation | File appears during the run | `crates/media-core/tests/safety_integration.rs::a_file_that_appears_after_planning_is_never_replaced`; `crates/media-core/src/split_exec.rs::moving_into_place_never_replaces_without_permission`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::explains a failed split with the specific message` (name-conflict title) | rust-integration, rust-unit, vitest | Covered |
| No partial files | Cancel during a split | `crates/media-core/tests/safety_integration.rs::cancelling_keeps_finished_segments_and_leaves_no_partial_file`; `crates/media-core/tests/safety_integration.rs::cancelling_while_cutting_writes_nothing`; `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::cancels a running split and lists the files written`; `e2e/specs/splitter-cancel.spec.ts::cancels a running split, keeps finished files and leaves no partial file` | rust-integration, vitest, e2e | Covered |
| No partial files | Disk becomes full | `crates/media-core/tests/safety_integration.rs::a_failure_mid_run_leaves_no_partial_file` (generic mid-run failure, not disk full); `src-tauri/src/error.rs::maps_every_media_error_to_a_stable_code` (I/O maps to `internal`, code only) | rust-integration, rust-unit | Partial (real disk-full is a justified manual check; no UI message assertion) |
| Progress and cancel | Progress shown | `crates/media-core/tests/split_integration.rs::progress_rises_to_completion`; `src/tools/mp3-splitter/splitter-reducer.test.ts::follows a run through progress to the result, ignoring other jobs` (state only) | rust-integration, vitest | Partial (the rendered segment number and percentage are not asserted) |
| Completion summary | Split finished | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::adds a marker at the playhead with M, previews the names and splits` (lists files, Open folder); `e2e/specs/splitter-manual.spec.ts::splits at a marker placed at the playhead` | vitest, e2e | Covered |
| Specific error messages | Media engine failure | `src-tauri/src/error.rs::maps_every_media_error_to_a_stable_code` (engine failure maps to `engineFailed`); `src/tools/mp3-splitter/error-messages.test.ts::has a specific title and next step for every error code` | rust-unit, vitest | Partial (the UI message and the list of files written so far are not asserted) |
| Keyboard operation | Split with the keyboard only | `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::adds a marker at the playhead with M, previews the names and splits` (keys used for the marker, not for the split); `src/tools/mp3-splitter/mp3-splitter-page.test.tsx::moves the selected marker by one frame with the arrow keys and deletes it` | vitest | Partial (no test runs the whole flow without the mouse) |

## Gaps and partials

Gaps (4, of which 2 are justified manual checks):

1. **Play one segment** (Playback preview). Add to `src/tools/mp3-splitter/mp3-splitter-page.test.tsx`: find the play control on a segment row (see `src/tools/mp3-splitter/segment-list.tsx`), click it, and assert the mocked waveform handle's `playRange` was called with that segment's start and end.
2. **Dark system appearance**. The theme is CSS-only (`src/styles/tokens.css`, `src/index.css`), so jsdom cannot evaluate it. Smallest useful check: a Vitest test in `src/styles/` that reads `tokens.css` and asserts it contains `color-scheme: light dark` and a `@media (prefers-color-scheme: dark)` block, and that the app shell renders no theme toggle. Live switching stays a justified manual check.
3. **Appearance changes while running**. Justified manual check (system theme switching).
4. **No network connection**. Justified manual check (network offline). Smallest static signal: a Vitest test that scans `index.html` and `src/**/*.css` for `http://` or `https://` URLs outside comments and the licence text.

Partials (14 scenario rows):

1. **Drop one file into an empty window** (Open by dropping). In `mp3-splitter-page.test.tsx`, call `drops.handler` with one path and no open file; assert `probe_audio` was called with that path and the "File details" region shows the file name.
2. **Missing file message** (File no longer exists). In `mp3-splitter-page.test.tsx`, make `probe_audio` throw `{ code: "fileNotFound", ... }` and assert the alert shows "File not found", as the existing "Not an MP3" test does.
3. **Title and duration in details**. In the "opens a file and shows its details" test, assert the title "Harbour Session" and the duration formatted with `formatClock(concert.durationSecs)`.
4. **Scroll the zoomed waveform**. Add an e2e step in `e2e/specs/splitter-long.spec.ts` that scrolls after zoom and asserts the visible position changed. Otherwise leave as a manual check.
5. **Cancel silence detection**. In `mp3-splitter-page.test.tsx`, start detection, cancel it, and assert no markers are suggested and `cancel_job` was called with the silence job id.
6. **Snapped time shown in the UI** (Marker between frames). In the "adds a marker at the playhead" test (marker at 300.4 s), assert the segment table shows the time of frame 300, formatted.
7. **Precision notice wording**. In the "opens a file" test, assert the full sentence, including "a segment may begin with a faint click".
8. **Not-writable message**. In `mp3-splitter-page.test.tsx`, make `build_split_plan` or `execute_split` return `{ code: "folderNotWritable" }` and assert "The output folder is not writable" appears and no write is reported.
9. **Disk full**. Real disk-full is a justified manual check. Automatable part: a Vitest test where `execute_split` returns `status: "failed"` with `code: "internal"` and a `written` list, asserting the dialog lists the written files.
10. **Progress display**. In `mp3-splitter-page.test.tsx`, drive the progress channel passed to `execute_split` with a progress value, then assert the segment number and overall percentage text.
11. **Media engine failure message**. In `mp3-splitter-page.test.tsx`, return `{ status: "failed", error: { code: "engineFailed" } }` with one written file, and assert the "failed in the media engine" text and the written file name.
12. **Keyboard-only split**. In `mp3-splitter-page.test.tsx`, add two markers with `m`, Tab to the split button, press Enter, and assert `execute_split` was called.
13. **Keyboard focus marker** (app shell). `app-shell.test.tsx::opens a tool with the keyboard alone` does not check the focus indicator. Assert the focused link carries the focus-ring class; the visual result stays a justified manual check.
14. **Engine missing, splitter cannot be opened**. In `app-shell.test.tsx`, click the disabled MP3 Splitter item and assert the splitter heading does not appear. The "no other media engine on the system" clause has no test: `src-tauri/src/engine.rs` only builds the sidecar path. Close it with a test that sets `PATH` to a folder holding a fake `ffmpeg` and asserts `check()` on the missing sidecar still reports unavailable, or accept it as a code-review check.

Requirement-level notes (not scenario rows):
- Silence detection does not ask for confirmation before replacing markers in any test; only the interval path is covered (`mp3-splitter-page.test.tsx::asks before generated markers replace existing ones`). Add a copy of that test for the silence tab using `detect_silence`.
- Generated markers are required to be editable. The reducer test `splitter-reducer.test.ts::generated interval markers are ordinary markers` only checks the suggestion flag. Add a nudge on a `markersReplaced` marker with `suggested: false`.

## Caveats

- Rust integration tests in `crates/media-core/tests/` return early when `MEDIA_CORE_FFMPEG` is unset locally (see `crates/media-core/tests/support/mod.rs`). They only fail in CI when `CI` is set and the variable is missing. A local green run therefore does not prove the FFmpeg-backed behaviour.
- `src-tauri/src/engine.rs::a_working_engine_reports_its_version` skips silently without `MEDIA_CORE_FFMPEG`, and it has no CI guard, so a CI run without the variable passes it without checking anything.
- `e2e/specs/app-shell.spec.ts` asserts the hard-coded text "Version 0.1.0", which will fail on a version bump.
- Long-file responsiveness (`e2e/specs/splitter-long.spec.ts`) logs timings but asserts no time budget.

## Closed after this report

Tests added on 2026-12-14 close every automatable gap and partial above:

- `mp3-splitter-page.test.tsx`: details now assert title and duration; the precision notice
  asserts the full sentence; the marker test asserts the snapped boundary time in the list; new
  tests cover a single dropped file, file not found, playing one segment, cancelling silence
  detection, confirmation before suggestions replace markers, progress text and percentage, a
  keyboard-only split, and failures for an unwritable folder, a write failure such as a full disk,
  and a media engine failure.
- `splitter-reducer.test.ts`: generated markers can be nudged like any other.
- `app-shell.test.tsx`: the splitter does not open by its address while the engine is missing.
- `src-tauri/src/engine.rs`: an FFmpeg beside a missing sidecar is not used; the version test
  now fails in CI when `MEDIA_CORE_FFMPEG` is missing instead of skipping.
- `e2e/specs/app-shell.spec.ts`: the background matches the theme the system reports (light or
  dark, so each runner checks its own case); the focused element shows the 2 px focus outline;
  the About version is read from `tauri.conf.json`.
- `e2e/specs/splitter-long.spec.ts`: the zoomed waveform scrolls.

Remaining manual checks: switching the system theme while the app runs, running offline, and a
real full disk. Long-file timings are logged but have no budget.

## Video tools (plan 261215-0942)

Rows for the changes `add-video-splitter` and `add-media-converter` (archived 2026-12-16 into
`openspec/specs/{video-splitter,media-converter,app-shell}/spec.md`), mapped on 2026-12-16 after
the end-to-end specs landed. Totals: 66 scenarios, all with automated tests. Remaining manual
checks: a real full disk, dropping files (the embedded WebDriver cannot drop), and an hour-long
video end to end.

End-to-end notes:

- Every `e2e/specs/video-splitter-*` and `media-converter-*` spec asserts that the release CSP
  blocked nothing, and checks media state or probes the written files with the bundled video
  sidecar (`e2e/helpers/media.ts`), never pixels.
- H.264 with AAC must play on Windows (the Windows Server runner decodes both) and macOS; on
  Linux CI, which leaves out gst-libav as a minimal install does, the fallback is asserted instead.
  Matroska does not play in WebKit on macOS, so `audio-first.mkv` is skipped there.
- The Linux job fetches Tauri's `asset://` GStreamer plugin (pinned release and SHA256) and fails
  before the tests when `vp9dec`, `matroskademux`, `opusdec` or `tauriasset` is missing.
- CI run 49745966219 (2026-12-16): every job green; `e2e (windows)`, `e2e (linux)` and
  `e2e (macos)` pass all 16 spec files.

### App shell (delta in add-video-splitter)

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Tool catalogue grouped by category | Catalogue on launch | `src/app/app-shell.test.tsx::shows the catalogue with Multimedia and its three tools on launch` | vitest | Covered |
| About dialog with third-party notices | Open the About dialog | `src/app/about-dialog.test.tsx::shows the version, the FFmpeg credit, the licences and a source link per engine`; `src/app/about-dialog.test.tsx::links each engine to the release that holds its exact sources`; `e2e/specs/app-shell.spec.ts::shows the About dialog with the FFmpeg notice` | vitest, e2e | Covered |
| Media engine availability | Engine available | `src/app/app-shell.test.tsx::opens a video tool once the video engine is available`; `src-tauri/src/engine.rs::a_working_engine_reports_its_version`; every `e2e/specs/video-splitter-*` and `media-converter-*` spec opens its tool with the real bundled video engine | vitest, rust-unit, e2e | Covered |
| Media engine availability | Engine missing | `src/app/app-shell.test.tsx::explains a missing media engine and disables tools that need it`; `src/app/app-shell.test.tsx::suggests reinstalling when the video engine is missing`; `src-tauri/src/engine.rs::a_missing_sidecar_is_reported_unavailable`; `src-tauri/src/engine.rs::a_missing_video_engine_leaves_the_audio_engine_available` | vitest, rust-unit | Covered |
| Media engine availability | Video engine needs a system library | `src/app/app-shell.test.tsx::names a missing system library and keeps the MP3 Splitter working`; `src-tauri/src/engine.rs::a_video_engine_missing_a_system_library_names_it` | vitest, rust-unit | Covered |
| Media engine availability | Video engine slow to start | `src/app/app-shell.test.tsx::keeps the MP3 Splitter usable while the video engine is still being checked`; `src/app/app-shell.test.tsx::shows the video engine's check on a video tool opened by its address`; `src-tauri/src/engine.rs::a_video_engine_that_hangs_is_unavailable_after_the_time_limit` | vitest, rust-unit | Covered |

### Video splitter

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Open a video file | Open by file dialog | `src/tools/video-splitter/video-splitter-page.test.tsx::opens a file chosen in the dialog and shows its preview, timeline and details`; every `e2e/specs/video-splitter-*` spec (dialog mocked, everything after it real) | vitest, e2e | Covered |
| Open a video file | Open by dropping a file | `src/tools/video-splitter/video-splitter-page.test.tsx::opens a single dropped file` | vitest | Covered (the embedded driver cannot drop files) |
| Open a video file | Broadcast recording | `src/tools/video-splitter/video-splitter-page.test.tsx::loads a broadcast recording like any other video`; `crates/media-core/tests/video_split_integration.rs::lossless_transport_stream`; `crates/media-core/tests/video_split_integration.rs::lossless_hevc_avi_mpeg2_and_ac3` | vitest, rust-integration | Covered |
| Open a video file | Several files dropped | `src/tools/video-splitter/video-splitter-page.test.tsx::opens nothing when several files are dropped, and says one file at a time` | vitest | Covered |
| Replace the open file | Confirm replacing a file with markers | `src/tools/video-splitter/video-splitter-page.test.tsx::asks before another file replaces one with markers, and keeps it on request` | vitest | Covered |
| Reject unusable input | File has no video | `src/tools/video-splitter/video-splitter-page.test.tsx::says a file has no video and keeps the open one`; `crates/media-core/tests/video_integration.rs::probes_an_audio_only_file` | vitest, rust-integration | Covered |
| Reject unusable input | File no longer exists | `src/tools/video-splitter/video-splitter-page.test.tsx::says a file that was moved or deleted was not found` | vitest | Covered |
| Reject unusable input | Not a media file | `src/tools/video-splitter/video-splitter-page.test.tsx::says a file that is not media cannot be read as video, whatever its name`; `crates/media-core/tests/video_integration.rs::refuses_files_that_are_not_media` | vitest, rust-integration | Covered |
| Show file details | Details of an MP4 | `src/tools/video-splitter/video-splitter-page.test.tsx::shows an MP4's container, duration, resolution, frame rate and codecs`; `crates/media-core/tests/video_integration.rs::probes_a_webm_file` | vitest, rust-integration | Covered |
| Video preview | Playable file | `src/tools/video-splitter/video-splitter-page.test.tsx::plays and pauses a playable file`; `src/tools/video-splitter/playability.test.ts`; `e2e/specs/video-splitter-playback.spec.ts::plays a WebM, shows the frame it seeks to and plays muted`; `e2e/specs/video-splitter-playback.spec.ts::plays an H.264 MP4 where the webview decodes H.264, and falls back where it cannot` | vitest, e2e | Covered (H.264 must play on Windows and macOS; the fallback is asserted on Linux CI) |
| Video preview | Seek by clicking | `src/tools/video-splitter/video-splitter-page.test.tsx::seeks the preview where the timeline is clicked` | vitest | Covered (e2e seeks with the step buttons, not a click) |
| Preview fallback | Unplayable video | `src/tools/video-splitter/video-splitter-page.test.tsx::says when the video cannot be previewed, shows a still frame and offers a preview copy`; `src/tools/video-splitter/video-splitter-page.test.tsx::says nothing plays when neither the video nor its audio can`; `e2e/specs/video-splitter-fallback.spec.ts::shows still frames for a video the webview cannot play, then plays its preview copy` | vitest, e2e | Covered |
| Preview fallback | Still frame follows the playhead | `src/tools/video-splitter/video-splitter-page.test.tsx::shows the nearest keyframe while dragging and the exact frame once the playhead stops`; `src/tools/video-splitter/video-preview.test.tsx` (still requester); `crates/media-core/tests/video_integration.rs::makes_still_frames_at_keyframes_and_exact_frames`; `e2e/specs/video-splitter-fallback.spec.ts::shows still frames for a video the webview cannot play, then plays its preview copy` (exact still decoded under the release CSP) | vitest, rust-integration, e2e | Covered |
| Preview copy | Create a preview copy | `src/tools/video-splitter/video-splitter-page.test.tsx::creates a preview copy with progress, plays it, and still cuts the original`; `src/tools/video-splitter/video-splitter-page.test.tsx::cancels a preview copy being made`; `crates/media-core/tests/convert_integration.rs::makes_a_small_webm_preview_copy`; `e2e/specs/video-splitter-fallback.spec.ts::shows still frames for a video the webview cannot play, then plays its preview copy` | vitest, rust-integration, e2e | Covered |
| Preview copy | Copy removed on close | `src/tools/video-splitter/video-splitter-page.test.tsx::deletes its own preview copy, and only that, when the file is closed`; `src/tools/video-splitter/video-splitter-page.test.tsx::deletes the preview copy when another file is opened`; `src-tauri/src/commands/preview_copies.rs::copies_get_opaque_ids_and_are_discarded_by_id`; `src-tauri/src/commands/preview_copies.rs::only_files_inside_this_apps_folder_are_deleted`; `src-tauri/src/commands/preview_copies.rs::remove_all_deletes_this_apps_folder` | vitest, rust-unit | Covered |
| Preview copy | Second app instance | `src-tauri/src/commands/preview_copies.rs::the_sweep_removes_only_folders_whose_lock_is_free`; `src/tools/video-splitter/video-splitter-page.test.tsx::deletes its own preview copy, and only that, when the file is closed` | rust-unit, vitest | Covered |
| Timeline | Keyframes shown | `src/tools/video-splitter/video-splitter-page.test.tsx::marks every keyframe, or their density where marks would overlap`; `src/tools/video-splitter/timeline-overlays.test.ts`; `crates/media-core/tests/video_integration.rs::lists_every_frame_and_the_keyframes` | vitest, rust-integration | Covered |
| Timeline | Thumbnails for the visible span | `src/tools/video-splitter/video-splitter-page.test.tsx::fetches thumbnails for the span in view and cancels those that left it`; `src/tools/video-splitter/timeline-overlays.test.ts` | vitest | Covered |
| Timeline | Long file | `src/tools/video-splitter/video-splitter-page.test.tsx::shows details first and builds the timeline of a long file while the window stays usable` | vitest | Covered (no hour-long video runs end to end) |
| Frame and keyframe stepping | Step one frame | `src/tools/video-splitter/video-splitter-page.test.tsx::steps one frame with the arrow keys and the buttons`; `src/tools/video-splitter/frame-navigation.test.ts`; `e2e/specs/video-splitter-playback.spec.ts::plays a WebM, shows the frame it seeks to and plays muted` (the frame presented is checked) | vitest, e2e | Covered |
| Frame and keyframe stepping | Step to the next keyframe | `src/tools/video-splitter/video-splitter-page.test.tsx::steps to the next and previous keyframe`; `e2e/specs/video-splitter-time-origin.spec.ts` (each case steps two keyframes and a frame) | vitest, e2e | Covered |
| Place markers by hand | Add a marker | `src/tools/video-splitter/video-splitter-page.test.tsx::adds a marker on the current frame and the parts table gains a part` | vitest | Covered |
| Place markers by hand | Two markers on the same frame | `src/tools/video-splitter/video-splitter-page.test.tsx::refuses to move a marker onto another marker's frame` | vitest | Covered |
| Markers by interval, equal parts or silence | Equal parts | `src/tools/video-splitter/video-splitter-page.test.tsx::divides a 30-minute video into 3 equal parts on the frames nearest 10:00 and 20:00`; `e2e/specs/video-splitter-precise.spec.ts::re-encodes each part so it starts within one frame of its marker` (thirds of 10 s on frames 83 and 167) | vitest, e2e | Covered |
| Markers by interval, equal parts or silence | Silence in the audio track | `src/tools/video-splitter/video-splitter-page.test.tsx::suggests a marker inside a silent gap of the audio track, for review`; `crates/media-core/tests/video_integration.rs::finds_silence_in_a_videos_audio` | vitest, rust-integration | Covered |
| Markers by interval, equal parts or silence | No audio | `src/tools/video-splitter/video-splitter-page.test.tsx::offers no silence detection for a video without audio, and draws a flat waveform` | vitest | Covered |
| Lossless cut on keyframes | Cut lands on a keyframe | `src/tools/video-splitter/video-splitter-page.test.tsx::shows that a lossless cut starts at the keyframe before its marker`; `crates/media-core/tests/video_split_integration.rs::lossless_mp4_with_b_frames`; `crates/media-core/tests/video_split_integration.rs::lossless_mkv_with_b_frames`; `e2e/specs/video-splitter-lossless.spec.ts::cuts on the keyframes before the markers, shows the shift and keeps the container` | vitest, rust-integration, e2e | Covered |
| Lossless cut on keyframes | Audio starts before video | `src/tools/video-splitter/video-splitter-page.test.tsx::shows parts on the keyframes the cut will use when the audio starts before the video`; `crates/media-core/tests/video_split_integration.rs::lossless_with_audio_before_the_video`; `crates/media-core/tests/video_integration.rs::keeps_the_start_of_a_video_that_follows_its_audio`; `e2e/specs/video-splitter-time-origin.spec.ts` (`audio-first.webm` everywhere; `audio-first.mkv` and `h264-no-editlist.mp4` where they play) | vitest, rust-integration, e2e | Covered |
| Lossless cut on keyframes | Container kept | `src/tools/video-splitter/video-splitter-page.test.tsx::names lossless parts with the source's container`; `e2e/specs/video-splitter-lossless.spec.ts::cuts on the keyframes before the markers, shows the shift and keeps the container` | vitest, e2e | Covered |
| Precise cut | Frame-exact part | `src/tools/video-splitter/video-splitter-page.test.tsx::starts each precise part on its marker's frame`; `crates/media-core/tests/video_split_integration.rs::precise_parts_start_on_the_marked_frame`; `e2e/specs/video-splitter-precise.spec.ts::re-encodes each part so it starts within one frame of its marker` | vitest, rust-integration, e2e | Covered |
| Precise cut | No matching encoder | `src/tools/video-splitter/video-splitter-page.test.tsx::asks for WebM or a lossless cut when no H.264 encoder works here`; `src/tools/video-splitter/video-splitter-page.test.tsx::switches back to a lossless cut from the encoder question`; `src/tools/video-splitter/cut-mode-panel.test.tsx`; `crates/media-core/src/video_split_plan.rs::a_ten_bit_source_does_not_fit_an_operating_system_encoder` | vitest, rust-unit | Covered |
| Output names from a template | Template preview | `src/tools/video-splitter/video-splitter-page.test.tsx::previews the names from the template` | vitest | Covered |
| Output names from a template | Tag with a path separator | `src/tools/video-splitter/video-splitter-page.test.tsx::shows the names Rust made safe from a tag with a path separator, as text` | vitest | Covered |
| Output folder | Folder not writable | `src/tools/video-splitter/video-splitter-page.test.tsx::says the folder is not writable and blocks the split` | vitest | Covered |
| The source file is never overwritten | Output named like the source | `src/tools/video-splitter/video-splitter-page.test.tsx::marks an output named like the source and blocks the split`; `crates/media-core/src/video_split_plan.rs::refuses_to_overwrite_the_source`; `crates/media-core/src/output.rs::the_source_is_never_replaced_even_when_allowed` | vitest, rust-unit | Covered |
| Existing files are replaced only after confirmation | Confirm replacement | `src/tools/video-splitter/video-splitter-page.test.tsx::lists existing files and writes nothing when the user goes back`; `src/tools/video-splitter/video-splitter-page.test.tsx::replaces only the confirmed files`; `crates/media-core/tests/video_split_integration.rs::an_unconfirmed_conflict_is_left_unchanged`; `e2e/specs/video-splitter-cancel.spec.ts::asks before replacing an existing part, and replaces it only when confirmed` | vitest, rust-integration, e2e | Covered |
| No partial files | Cancel during a split | `src/tools/video-splitter/video-splitter-page.test.tsx::keeps the parts written before a cancel and lists them`; `crates/media-core/tests/video_split_integration.rs::cancelling_leaves_no_partial_files`; `e2e/specs/video-splitter-cancel.spec.ts::cancels a running split, keeps finished parts and leaves no partial file` | vitest, rust-integration, e2e | Covered |
| No partial files | Disk becomes full | `src/tools/video-splitter/video-splitter-page.test.tsx::says the disk is full and lists the files written` | vitest | Covered (a real full disk stays a manual check) |
| Progress, cancel and summary | Split finished | `src/tools/video-splitter/video-splitter-page.test.tsx::lists the files of a finished split and opens their folder`; `e2e/specs/video-splitter-lossless.spec.ts`, `video-splitter-precise.spec.ts` ("3 files written", files probed) | vitest, e2e | Covered |
| Specific error messages | Engine failure | `src/tools/video-splitter/video-splitter-page.test.tsx::says the split failed in the media engine, with the files written so far` | vitest | Covered |
| Keyboard operation | Split with the keyboard only | `src/tools/video-splitter/video-splitter-page.test.tsx::splits with the keyboard alone: open, step to two frames, mark each, split` | vitest | Covered |

### Media converter

| Requirement | Scenario | Tests | Layer | Status |
|---|---|---|---|---|
| Open a media file | Open a video | `src/tools/media-converter/media-converter-page.test.tsx::shows the container, duration, streams and resolution of a video`; every `e2e/specs/media-converter-*` spec | vitest, e2e | Covered |
| Open a media file | Not a media file | `src/tools/media-converter/media-converter-page.test.tsx::says a file cannot be read, and changes nothing else` | vitest | Covered |
| Output kinds | Audio-only source | `src/tools/media-converter/media-converter-page.test.tsx::offers only audio formats for an audio-only file`; `src/tools/media-converter/converter-reducer.test.ts::offers an audio-only file audio formats only`; `e2e/specs/media-converter-audio.spec.ts::converts a tagged FLAC with cover art to MP3, keeping both` (Video is unavailable) | vitest, e2e | Covered |
| Video formats | Convert to WebM | `src/tools/media-converter/media-converter-page.test.tsx::converts to WebM with VP9 at 720p, balanced`; `crates/media-core/tests/convert_integration.rs::converts_video_to_av1_webm_at_a_lower_resolution`; `e2e/specs/media-converter-video.spec.ts::converts a WebM to VP9 WebM at the source's size` | vitest, rust-integration, e2e | Covered |
| Video formats | Never upscale | `src/tools/media-converter/media-converter-page.test.tsx::never upscales: 1080p and 2160p are disabled for a 720p source`; `crates/media-core/src/convert/exec.rs::an_unavailable_encoder_is_explained_and_upscaling_refused`; `e2e/specs/media-converter-video.spec.ts::converts a WebM to VP9 WebM at the source's size` (720p disabled for a 180p source) | vitest, rust-unit, e2e | Covered |
| Audio formats | Extract the soundtrack | `src/tools/media-converter/media-converter-page.test.tsx::extracts the soundtrack of a video as Opus`; `crates/media-core/tests/convert_integration.rs::extracts_the_soundtrack_in_every_audio_format`; `e2e/specs/media-converter-audio.spec.ts::extracts the soundtrack of a video as Opus` | vitest, rust-integration, e2e | Covered |
| Audio formats | FLAC to MP3 with cover art | `src/tools/media-converter/media-converter-page.test.tsx::converts a tagged FLAC with cover art to MP3, keeping both`; `crates/media-core/tests/convert_integration.rs::converts_audio_both_ways_keeping_tags`; `e2e/specs/media-converter-audio.spec.ts::converts a tagged FLAC with cover art to MP3, keeping both` | vitest, rust-integration, e2e | Covered |
| Remux without re-encoding | MKV to MP4 remux | `src/tools/media-converter/media-converter-page.test.tsx::offers a lossless remux from MKV to MP4 without selecting it, and copies the streams`; `crates/media-core/tests/convert_integration.rs::remuxes_h264_from_mkv_to_mp4_unchanged`; `e2e/specs/media-converter-video.spec.ts::offers a lossless remux from MKV to MP4 without choosing it, and copies the streams` | vitest, rust-integration, e2e | Covered |
| Remux without re-encoding | Codecs that do not fit | `src/tools/media-converter/media-converter-page.test.tsx::offers no remux to a container the streams do not fit`; `crates/media-core/src/convert/exec.rs::remux_copies_and_is_refused_when_codecs_do_not_fit` | vitest, rust-unit | Covered |
| Encoder availability | No H.264 encoder | `src/tools/media-converter/media-converter-page.test.tsx::shows H.264 disabled with the missing system encoder, and points to WebM`; `src/tools/media-converter/codec-picker.test.tsx::points to WebM when no MP4 encoder works`; `e2e/specs/media-converter-encoders.spec.ts::shows whether each MP4 encoder works here, and why not when it does not`; `crates/media-core/tests/convert_integration.rs::encodes_mp4_with_the_operating_systems_h264_encoder` (must encode on the blocking macOS unit job) | vitest, e2e, rust-integration | Covered |
| Encoder availability | Encoder busy | `src/tools/media-converter/media-converter-page.test.tsx::says H.264 could not be checked because it was busy, and checks again on request`; `src-tauri/src/commands/media_converter.rs::no_probe_starts_while_a_job_uses_an_os_encoder`; `src-tauri/src/commands/media_converter.rs::an_inconclusive_report_is_probed_again` | vitest, rust-unit | Covered |
| Output folder and name | Same format in the same folder | `src/tools/media-converter/media-converter-page.test.tsx::names a same-format output in the source's folder “(converted)”`; `e2e/specs/media-converter-video.spec.ts::converts a WebM to VP9 WebM at the source's size` (writes `vp9-opus (converted).webm`) | vitest, e2e | Covered |
| The source file is never overwritten | Source chosen as the output | `src/tools/media-converter/media-converter-page.test.tsx::refuses the source's own name before anything is written`; `src/tools/media-converter/media-converter-page.test.tsx::says the source would be overwritten when Rust refuses it after a confirmed replacement`; `crates/media-core/src/convert/exec.rs::naming_the_output_like_the_source_is_refused`; `crates/media-core/tests/convert_integration.rs::never_touches_the_source_and_respects_existing_files` | vitest, rust-unit, rust-integration | Covered |
| Existing files are replaced only after confirmation | Confirm replacement | `src/tools/media-converter/media-converter-page.test.tsx::asks before replacing an existing file, and going back writes nothing`; `crates/media-core/tests/convert_integration.rs::never_touches_the_source_and_respects_existing_files` | vitest, rust-integration | Covered |
| No partial files | Cancel a conversion | `src/tools/media-converter/media-converter-page.test.tsx::shows the percentage, and cancelling leaves no file`; `crates/media-core/tests/convert_integration.rs::cancelling_leaves_nothing_behind` | vitest, rust-integration | Covered |
| No partial files | Disk becomes full | `src/tools/media-converter/media-converter-page.test.tsx::says the disk is full and that no partial file remains` | vitest | Covered (a real full disk stays a manual check) |
| Progress, cancel and result | Conversion finished | `src/tools/media-converter/media-converter-page.test.tsx::shows the size and duration when finished, and opens the folder`; every `e2e/specs/media-converter-*` conversion (result shown, output probed) | vitest, e2e | Covered |
| Specific error messages | Encoder fails on this file | `src/tools/media-converter/media-converter-page.test.tsx::says the operating-system encoder failed on this file and suggests WebM` | vitest | Covered |
| Keyboard operation | Convert with the keyboard only | `src/tools/media-converter/media-converter-page.test.tsx::opens a file, chooses WebM and converts with the keyboard alone`; `src/tools/media-converter/codec-picker.test.tsx::moves onto an unavailable codec with the arrows but never chooses it` | vitest | Covered |
