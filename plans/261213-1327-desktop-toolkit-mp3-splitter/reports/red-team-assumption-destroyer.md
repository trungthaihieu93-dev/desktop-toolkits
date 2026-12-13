# Red Team: Assumption Destroyer (Scope Auditor)

Plan: `plans/261213-1327-desktop-toolkit-mp3-splitter/`. Reviewed 2026-12-13. Read-only; claims checked by grep against the plan and research files. Locked decisions (Tauri 2, LGPL FFmpeg sidecar, stream copy, OpenSpec layout, ungated coverage, non-blocking macOS E2E, signed public distribution) are not challenged.

Sorted by severity.

## Finding 1: The FFmpeg binary is never provided to the lint and unit CI jobs, so CI goes red from phase 4 to the end of the plan
- **Severity:** Critical
- **Location:** Phase 4, "Files to Create / Modify"; Phase 5, "Verification"; Phase 8, "Implementation Steps" step 5
- **Flaw:** Two pieces of new state need the binary in every job that compiles or tests Rust: `bundle.externalBin` (read by `tauri-build`'s build script on every `cargo build/clippy/test` of `src-tauri`) and `MEDIA_CORE_FFMPEG` (read by every `media-core` integration test run, which must fail when `CI` is set). Neither phase 4 nor phase 5 touches `ci.yml`. Phase 6 fetches only on the developer's machine. Phase 8 adds the fetch step only to the new E2E matrix. Nothing in the plan sets `MEDIA_CORE_FFMPEG`, so its value is never defined in CI or in `docs/development.md`.
- **Failure scenario:** Once phase 4 adds `externalBin`, the phase 1 lint job (`cargo clippy --workspace --all-targets`) and the unit matrix (`cargo test --workspace`) fail on all three systems. `tauri-build`'s `copy_binaries` cannot find `src-tauri/binaries/dtk-ffmpeg-<triple>`, which is gitignored. After phase 5, even if the build passed, `cargo test --workspace` would fail by design because `CI` is set and `MEDIA_CORE_FFMPEG` is not. Required checks stay red. That breaks the success criterion "suites pass in the three-OS CI matrix", and it hides real regressions behind a permanent red state.
- **Evidence:**
  - `phase-04-ffmpeg-sidecar-provisioning.md:48-50`: modifies only `tauri.conf.json`, `.gitignore`, `package.json`. There is no `ci.yml` change.
  - `phase-04-ffmpeg-sidecar-provisioning.md:49`: "`.gitignore` (`src-tauri/binaries/`)"
  - `phase-05-media-core-engine.md:64`: "Modify: `Cargo.toml` (workspace member)". This is the only modify entry.
  - `phase-05-media-core-engine.md:94-95`: "When `CI` is set and the variable is missing, integration tests fail instead of skipping."
  - `phase-01-start.md:65-67,85`: the unit matrix runs `cargo clippy --workspace --all-targets` and `cargo test --workspace`.
  - `phase-06-app-shell-and-commands.md:88`: "Run `pnpm ffmpeg:fetch`." This is a local step.
  - `phase-08-e2e-and-ci.md:73`: "an E2E matrix that fetches FFmpeg". Only the E2E matrix gets it.
  - `research-01:107`: copy_binaries "errors" on the sidecar setup. `research-01:119`: "set it from the CI step that builds or downloads FFmpeg".
- **Suggested fix:** In phase 4, add an `ffmpeg:fetch` step (with a cache keyed on `checksums.sha256`) to every `ci.yml` job that runs cargo. Also have `fetch-ffmpeg.mjs` print or export the path, and set `MEDIA_CORE_FFMPEG` from that output in phase 5. Document the variable in `docs/development.md`. Make "CI green" a phase 4 and phase 5 todo, not only a phase 1 one.

## Finding 2: "Static" sidecars are assumed to be portable, but the smoke test runs inside the build environment and the two workflows pin different OS baselines
- **Severity:** High
- **Location:** Phase 4, "Requirements" and "Implementation Steps" 2-4; Phase 9, "Risk Assessment" (runner image)
- **Flaw:** `--enable-static --disable-shared` only makes FFmpeg's own libraries static. It does not statically link the MinGW runtime (`libwinpthread-1.dll`, `libgcc_s_seh-1.dll`) or glibc. The smoke test runs on the build host, where those DLLs and that glibc are present, so it cannot catch a missing runtime. The minimum OS is runner-image state, and it appears twice with different lifetimes. `ffmpeg-build.yml` (per `<rev>`) has no pinned image. `release.yml` (per app tag) pins `ubuntu-22.04` for glibc reach. The macOS deployment target is also duplicated, in `tauri.conf.json` and in `build-ffmpeg.sh`.
- **Failure scenario:** The Windows sidecar is built under MSYS2 MinGW, and its smoke test passes inside MSYS2. On a clean Windows 11 install the engine check fails with "libwinpthread-1.dll was not found", and the shell shows the engine-missing screen. Separately, the Linux sidecar is built on `ubuntu-latest` (24.04) and dynamically linked to glibc 2.39. The app is built on 22.04 and claims 22.04 reach, but the sidecar fails there with `GLIBC_2.38 not found`. Both problems surface only at phase 9 step 8 (manual install on a clean machine), after signing work is done.
- **Evidence:**
  - `phase-04-ffmpeg-sidecar-provisioning.md:34-35`: the smoke test checks `-version`, `-muxers`, `-demuxers` and `-filters` only.
  - `phase-04-ffmpeg-sidecar-provisioning.md:57`: "configure with `configure-flags.txt`, build statically, strip". There are no `-static` link flags.
  - `phase-04-ffmpeg-sidecar-provisioning.md:61`: "Windows through MSYS2 MinGW". No runner image is pinned.
  - `research-01:44`: "`--enable-static --disable-shared`". These are library flags only.
  - `phase-09-signing-and-release.md:108-110`: "`ubuntu-22.04` gives the widest reach ... record the minimum glibc".
  - `phase-04-ffmpeg-sidecar-provisioning.md:57-58`: "deployment target equal to `bundle.macOS.minimumSystemVersion`". The value is copied, not read from one source.
- **Suggested fix:** Add `--extra-ldflags=-static` (MinGW) and pin the Linux build image to 22.04, or build in a manylinux-style container. Make the smoke test also run the binary in a clean context: on Windows, from `cmd` with only `System32` on `PATH`; on Linux, run `objdump -p`/`ldd` and assert no non-system DLL or `.so` and a maximum `GLIBC_` symbol version. Have `build-ffmpeg.sh` read `minimumSystemVersion` from `tauri.conf.json` instead of a copied value.

## Finding 3: Frame-exact, lossless cutting is proven only on fixtures of a few seconds; the claim that "every frame is a seek point" does not hold at scale
- **Severity:** High
- **Location:** Phase 5, "Implementation Steps" step 1, "Verification" and "Risk Assessment"; Phase 8, "Requirements"
- **Flaw:** Precision rests on input `-ss` landing within one frame of the snapped marker. FFmpeg's mp3 demuxer seeks by Xing TOC (100 entries) or by bitrate and byte estimate, not by a frame index. The error grows with file length and VBR variance. Every precision assertion runs on fixtures that are "a few seconds long". The two-hour synthetic file is used only to measure peaks memory, and the E2E long fixture is checked only for file count, names and non-zero size. The long fixture is also built "by repeating a fixture's frames", which carries over the source's Xing/Info header and ID3 tag. Probed duration, progress and snapping on that file then reflect a header that claims a few seconds.
- **Failure scenario:** All phase 5 frame-sum and byte-identity tests pass on a 5-second VBR fixture, where the TOC error is below one frame. A user splits a 90-minute VBR podcast. Segments 10 to 20 start 0.5 to 2 s away from the markers shown in the UI, with frames duplicated or dropped at the cuts. No automated test fails, because no test splits a long VBR file. Success criterion 1 ("correct segments") fails in production. The cancel E2E test also runs on a long fixture whose header says it is a few seconds long, so progress jumps past 100% or ends early and timing-based cancel becomes flaky.
- **Evidence:**
  - `phase-05-media-core-engine.md:68`: "commit them (each a few seconds long)".
  - `phase-05-media-core-engine.md:98-105`: frame-sum, "within one frame" and byte-identical assertions, with no length requirement.
  - `phase-05-media-core-engine.md:107-108`: the two-hour file covers only "Peaks ... memory use".
  - `phase-08-e2e-and-ci.md:39-40`: "file count, file names and non-zero sizes. Audio correctness is already proven in phase 5."
  - `phase-08-e2e-and-ci.md:54`: "builds a long MP3 by repeating a fixture's frames".
  - `research-01:174`: "Every MP3 frame is a seek point". This is asserted without a source for demuxer seek behaviour.
  - `phase-05-media-core-engine.md:119-123`: the fallback only triggers on "the frame-count sum test fails", which a short fixture will not trip.
- **Suggested fix:** Add an integration test that splits a long (60 minute or more) VBR file synthesised from frames, with markers far from the start, and runs the frame-sum and byte-identity assertions on it. The long-fixture builder must strip ID3 and Xing/Info from repeated frames and write one valid header. Consider making the single-pass `segment` approach (sequential read, exact timestamps) the primary design rather than the fallback.

## Finding 4: The JobRegistry id lifetime is undefined, and async results have no request identity, so stale results apply to the wrong file
- **Severity:** High
- **Location:** Phase 6, "Requirements" (commands, Channel, JobRegistry); Phase 7, "Requirements" (Opening, Silence mode) and step 5
- **Flaw:** `cancel_job` needs a job id while `execute_split` is still running, but `invoke` resolves only when the command returns. The plan never says who mints the id (frontend or backend) or how it reaches the frontend before completion. Silence detection and peaks are long, cancellable tasks under `.principles/rust.md`, and phase 7 requires detection to be cancellable. Yet only `execute_split` gets a Channel, and the registry is described only for splits. Nothing ties a `compute_peaks`, `detect_silence` or debounced `build_split_plan` response to the file or request that triggered it.
- **Failure scenario:** A user opens file A, so `compute_peaks` starts on a two-hour file. They drop file B and confirm. B's peaks return first, then A's peaks return and the reducer writes them over B's waveform. Markers placed on that waveform map to the wrong audio. A debounced `build_split_plan` call for an older marker set can also resolve after a newer one, so the segment list and conflict list show a plan that no longer matches the markers. When the user presses Cancel during silence detection, there is no job id to send, so the FFmpeg process keeps running for minutes.
- **Evidence:**
  - `phase-06-app-shell-and-commands.md:34-35`: commands include `cancel_job`. No id source is specified.
  - `phase-06-app-shell-and-commands.md:36`: "`execute_split` streams progress over a Tauri `Channel`". Only this command gets one.
  - `phase-06-app-shell-and-commands.md:38-39`: "maps job ids to cancellation tokens". Neither the lifetime nor the creator is given.
  - `phase-02-agentic-layer-and-specs.md:72`: "cancellation on every long task".
  - `phase-07-mp3-splitter-ui.md:31`: "A second file replaces the first after confirmation".
  - `phase-07-mp3-splitter-ui.md:40`: "Detection can be cancelled."
  - `phase-07-mp3-splitter-ui.md:79`: "against a debounced `build_split_plan`".
- **Suggested fix:** Specify that the frontend generates a UUID job id and passes it with every long command (`compute_peaks`, `detect_silence`, `execute_split`). The backend registers it before spawning and rejects duplicates. Opening a new file cancels all of the old file's jobs. The reducer tags every request with `(fileGeneration, requestSeq)` and drops responses that do not match the current values. Add reducer tests for out-of-order responses.

## Finding 5: The conflict snapshot goes stale before execution, the reference command overwrites silently, and in-plan collisions are case-sensitive
- **Severity:** High
- **Location:** Phase 5, "Requirements" (naming, conflicts); Phase 7, "Requirements" (Run) and step 5
- **Flaw:** Conflicts are computed when the plan is built. The plan is rebuilt on a debounce and executed later, but its conflict list is not re-checked at execution time. The research command copied into the design passes `-y`, so FFmpeg overwrites any file that appears in between. The "never collide within a plan" check does not say it is case-insensitive, yet the default filesystems on Windows (NTFS) and macOS (APFS) are case-insensitive. Editable names (phase 7) make collisions such as `Intro.mp3` and `intro.mp3` easy.
- **Failure scenario:** The plan is built with no conflicts. The user then runs a second split into the same folder, or a sync client writes `track 01.mp3`. The user presses Split and FFmpeg `-y` overwrites the file with no prompt, which breaks the requirement "Existing files are never overwritten silently". Or the user edits segment 3 to `Chorus.mp3` and segment 7 to `chorus.mp3`. The plan validator accepts both, and on Windows and macOS segment 7 overwrites segment 3. The run reports 7 files written while 6 exist.
- **Evidence:**
  - `phase-05-media-core-engine.md:41`: "Output names are sanitised ... and never collide within a plan". Case sensitivity is not stated.
  - `phase-05-media-core-engine.md:45-46`: "the plan reports conflicts and the caller chooses overwrite or abort before execution".
  - `research-01:165`: "`ffmpeg -hide_banner -nostats -progress pipe:1 -y \`".
  - `phase-07-mp3-splitter-ui.md:44-45`: "Names are editable."
  - `phase-07-mp3-splitter-ui.md:48`: "conflicts from the plan are shown with a choice to overwrite or go back".
- **Suggested fix:** Pass `-n`, or omit `-y` and rely on stdin to refuse prompts. Better, write to a temp name in the target folder and rename after a final existence check, with the overwrite decision passed per path into `execute_split`. Re-check conflicts at the start of execution. Compare names case-folded (and Unicode-normalised for macOS) in the plan validator, with a table test.

## Finding 6: The Windows BtbN fallback silently breaks the pinned-state contracts: fetch format, version pin, artefact retention, licence files and fixtures
- **Severity:** High
- **Location:** Phase 4, "Risk Assessment" (cross-builds); Phase 9, "Requirements" (licence)
- **Flaw:** The fallback is presented as a one-target swap, but it invalidates state the plan pins elsewhere:
  - Fetch and checksum format. `checksums.sha256` holds "one line per published binary", and the fetch script downloads a bare `dtk-ffmpeg-<triple>` from the plan's own release. BtbN ships a zip containing `ffmpeg.exe` and its own checksums.
  - Version pin. The smoke test requires the pinned version, but BtbN offers only `n9.1`, `n8.1.4` and master.
  - Retention. BtbN keeps daily builds for 14 days, so a pinned daily URL stops working within two weeks.
  - Licence. Phase 9 bundles only `FFMPEG-LGPL-2.1.txt` and attaches only the plan's own source tarball and flags, but BtbN is LGPLv3 and includes external libraries with their own source duties.
  - Fixtures. The stderr fixtures and parsers are captured from the minimal build, and a full BtbN build's stderr may differ.
- **Failure scenario:** The Windows cross-build is still failing after the one-day timebox, so the team switches to BtbN. `fetch-ffmpeg.mjs` cannot verify or extract the zip, the smoke test rejects the version string, and two weeks later CI fetches return 404. If the team pushes through, the shipped Windows installer contains an LGPLv3 binary with undisclosed external libraries but carries LGPL 2.1 text and a source tarball that does not match. That is the compliance failure the plan was designed to avoid, and it breaks success criterion 4.
- **Evidence:**
  - `phase-04-ffmpeg-sidecar-provisioning.md:96-98`: "switch that target to the BtbN `lgpl` build verified against its `checksums.sha256`, and record the LGPLv3 licence text and the extra source duties in phase 9".
  - `phase-04-ffmpeg-sidecar-provisioning.md:34`: "`-version` shows the pinned version".
  - `phase-04-ffmpeg-sidecar-provisioning.md:45-46`: the fetch script writes `dtk-ffmpeg-<triple>`, and `checksums.sha256` holds "one line per published binary".
  - `research-01:27`: "keeps the last build of each month for two years and the last 14 daily builds".
  - `research-01:7`: BtbN builds "bundle many external LGPL libraries".
  - `phase-09-signing-and-release.md:38-41,49`: "LGPL 2.1 licence text". Only `FFMPEG-LGPL-2.1.txt` is created.
  - `phase-05-media-core-engine.md:71-72`: "Capture stderr from the pinned FFmpeg".
- **Suggested fix:** If the fallback stays, define it fully in phase 4:
  - pin a monthly BtbN build;
  - re-host the extracted, renamed `ffmpeg.exe` in the plan's own `ffmpeg-<version>-<rev>` release, so fetch and checksums stay uniform;
  - make the smoke-test version check per target;
  - add phase 9 items for `COPYING.LGPLv3`, the BtbN external-library source archives and a per-target notices file;
  - re-run the stderr fixture tests against the Windows binary.

  Otherwise, drop the fallback and cross-build Windows from Linux with the same minimal flags, as BtbN does.

## Finding 7: Cancel-on-exit and cancel cleanup assume async work completes; it does not, so FFmpeg processes are orphaned and partial files are left behind
- **Severity:** Medium
- **Location:** Phase 6, "Requirements" (JobRegistry); Phase 5, "Requirements" (Cancel)
- **Flaw:** JobRegistry entries have a per-job lifetime, but the cleanup they guard is a multi-step async sequence: write `q`, wait for a timeout, kill, delete the partial file. "All running jobs are cancelled when the app exits" assumes the Tauri exit path waits for that sequence. It does not: the tokio runtime is torn down, and a `tokio::process::Child` is not killed on drop unless `kill_on_drop(true)` is set, which the plan never requires. On Windows, deleting the partial file straight after `TerminateProcess` without awaiting `wait()` can fail with a sharing violation, because the handle is still open.
- **Failure scenario:** A user closes the window halfway through a 20-segment split of a two-hour file. The app exits at once, and the detached `dtk-ffmpeg` keeps running in the background and finishes or leaves `track 11.mp3` half-written. Phase 8's cancel E2E test passes, because it cancels through the UI and never exits the app. On Windows, a UI cancel that hits the kill timeout tries to delete the file before the handle closes, and the partial file stays. That contradicts "Cancelling mid-run leaves no partial file".
- **Evidence:**
  - `phase-06-app-shell-and-commands.md:38-39`: "Entries are removed when a job ends for any reason, and all running jobs are cancelled when the app exits."
  - `phase-05-media-core-engine.md:28-29`: "spawned with `tokio::process`, with `CREATE_NO_WINDOW` on Windows, piped stdin". Neither `kill_on_drop` nor `wait` is mentioned.
  - `phase-05-media-core-engine.md:48-49`: "Cancel writes `q` to stdin, kills the process after a timeout, deletes the partial file".
  - `phase-05-media-core-engine.md:109`: "Cancelling mid-run leaves no partial file". The cancel test runs only through the API, never on app exit.
- **Suggested fix:** Require `kill_on_drop(true)` on every spawn. On `RunEvent::ExitRequested`, call `prevent_exit`, cancel all jobs and await their cleanup with a bounded timeout, then exit. Always `await child.wait()` before deleting the partial file. Add an integration test for the drop path and one E2E test that closes the window mid-split and asserts no partial file and no running `dtk-ffmpeg` process.

## Finding 8: Provisioning state is incomplete: `<rev>` has no home, and the smoke test asserts output that `-version` does not print
- **Severity:** Medium
- **Location:** Phase 4, "Files to Create / Modify", "Requirements" and "Implementation Steps" step 6
- **Flaw:** The release tag `ffmpeg-<version>-<rev>` is the key that ties the fetch script, `checksums.sha256`, phase 9's source attachment step and the "bump `<rev>`" recovery path together. Yet `ffmpeg-version.env` stores only the version, source URL and source SHA256. The rev therefore has no committed home, and the fetch script must either hard-code it or guess it. Separately, the smoke test requires `-version` to show "an LGPL licence line". `ffmpeg -version` prints the version, the toolchain and the `configuration:` string. The licence is printed by `-L`.
- **Failure scenario:** A phase 5 test finds that a component is missing, so a developer adds it to `configure-flags.txt`, bumps the rev in the workflow and publishes `ffmpeg-9.1-2`. The fetch script still points at `-1`, or at a hard-coded URL, while `checksums.sha256` is updated for `-2`. Every fresh checkout and CI job now fails checksum verification, or keeps fetching the old binary without the component. Phase 9 attaches `-1`'s flags file to a release that ships `-2`. Independently, the smoke test as written fails on a correct LGPL build, or someone loosens it until it no longer checks the licence.
- **Evidence:**
  - `phase-04-ffmpeg-sidecar-provisioning.md:41`: "`ffmpeg-version.env` (version, source URL, source SHA256)". No rev.
  - `phase-04-ffmpeg-sidecar-provisioning.md:47`: "a `ffmpeg-<version>-<rev>` release".
  - `phase-04-ffmpeg-sidecar-provisioning.md:65-66`: the fetch script "downloads from the pinned release". The pin location is not specified.
  - `phase-04-ffmpeg-sidecar-provisioning.md:101`: "bump `<rev>`, rebuild; no replan".
  - `phase-09-signing-and-release.md:61-62`: copies artefacts "from the `ffmpeg-<version>-<rev>` release".
  - `phase-04-ffmpeg-sidecar-provisioning.md:34-35`: "`-version` shows the pinned version and an LGPL licence line".
- **Suggested fix:** Add `FFMPEG_REV` to `ffmpeg-version.env`. Make it the single source that the build workflow (tag name), the fetch script (URL) and the release workflow (copy step) all read, and record the rev in the header of `checksums.sha256`. Have CI fail if the rev and the checksums disagree. In the smoke test, check `-version` for the pinned version and the absence of `--enable-gpl`, `--enable-nonfree` and `--enable-version3` in `configuration:`, and check `-L` for "GNU Lesser General Public License ... version 2.1".

## Finding 9: The committed generated bindings fight the formatter, linter and line endings, so the freshness gate fails on clean code
- **Severity:** Medium
- **Location:** Phase 6, "Requirements" (bindings) and step 3; Phase 1, "Files to Create / Modify" and step 7
- **Flaw:** `src/lib/ipc/bindings.ts` is generated, committed state with a per-build lifetime. It is written by a debug build or a regeneration test, and checked by `git diff --exit-code`. The plan also runs Prettier `format:check` and ESLint over `src/`, and creates no `.prettierignore`, ESLint ignore or `.gitattributes`. tauri-specta's output style will not match `.prettierrc.json`. On Windows runners with `core.autocrlf=true`, a regenerated LF file shows as a diff against the checked-out CRLF copy.
- **Failure scenario:** A developer generates the bindings, and `pnpm format:check` fails. They run Prettier, which rewrites the file. The CI regeneration test then emits the raw format, `git diff --exit-code` fails, and the two required checks cannot both pass. On the Windows unit leg the freshness check fails on line endings alone. The likely workaround is to drop the freshness check or format-ignore the whole `src/lib/ipc/`, which weakens the boundary the plan relies on.
- **Evidence:**
  - `phase-06-app-shell-and-commands.md:41-42`: "The generated bindings file is committed, and CI fails if it is out of date."
  - `phase-06-app-shell-and-commands.md:91-92`: "add a test that regenerates them, so `git diff --exit-code src/lib/ipc/bindings.ts` can gate CI".
  - `phase-01-start.md:47`: creates `eslint.config.js`, `.prettierrc.json`, `.editorconfig`, `.gitignore`. There is no `.prettierignore` or `.gitattributes`.
  - `phase-01-start.md:64,84`: `format:check` and `pnpm lint` are part of verification.
- **Suggested fix:** In phase 6, add `src/lib/ipc/bindings.ts` to `.prettierignore` and to ESLint's ignores, or run Prettier as part of generation and before the diff. Add `.gitattributes` with `* text=auto eol=lf`. Run the freshness check on the Linux lint job only.

## Verification Results

Scope Auditor lifetime classification of new state:

| State | Lifetime | Created at | Read at | Result |
|---|---|---|---|---|
| `bundle.externalBin` and `src-tauri/binaries/dtk-ffmpeg-<triple>` | per build (fetched, gitignored) | phase-04:45,48-49 | phase-06:29,88; phase-08:73; phase-09:60; implicitly every cargo build in phase-01:65-67,85 | FAILED: not provisioned for the lint and unit jobs (F1) |
| `MEDIA_CORE_FFMPEG` | per test process | never defined | phase-05:22,27,94 | FAILED: no creator in CI or docs (F1) |
| FFmpeg engine path (managed state) | per process | phase-06:29-31 | phase-06:33-35 | Verified: resolved once, no PATH fallback in release; consistent with research-01:112,118-120 |
| `JobRegistry` | per process; entries per job | phase-06:38 | phase-06:34-35,39; phase-07:40,49 | FAILED: id creator and lifetime undefined, non-split jobs not covered, exit cleanup not awaited (F4, F7) |
| Split plan and conflict list | per plan build (debounced) | phase-05:45; phase-07:79 | phase-07:48 (at execution) | FAILED: stale at execution, `-y` overwrite (F5) |
| Peaks, silence and plan responses | per request | phase-06:34-35 | phase-07:31-33,39,79 | FAILED: no request identity (F4) |
| `ffmpeg-version.env`, `<rev>`, `checksums.sha256` | per FFmpeg revision | phase-04:41,46,64 | phase-04:65-66,101; phase-09:61-62 | FAILED: rev has no home (F8) |
| Runner image and OS baseline | per workflow | phase-04:61 (unpinned); phase-09:108-110 (22.04) | sidecar and app runtime | FAILED: duplicated, can diverge (F2) |
| macOS deployment target | per build | tauri.conf (default) and phase-04:57-58 | sidecar link | FAILED: duplicated copy (F2) |
| `src/lib/ipc/bindings.ts` (generated, committed) | per build | phase-06:91-92 | phase-06:116; phase-01:64,84 | FAILED: conflicts with formatter and line endings (F9) |
| `tauri.e2e.conf.json` and `e2e` feature | per E2E build | phase-08:32-35,65-67 | phase-08:98-99 | Verified with caveat: release-exclusion check exists; the capability overlay is marked UNVERIFIED with a fallback |
| Asset protocol scope | per process, grows per opened file | phase-06:46-49 | phase-07:33 | Unverified: runtime API is flagged UNVERIFIED with a stop-and-ask gate; acceptable |
| OpenSpec changes, archived in phase 8 | per change | phase-02:54 | phase-08:78-79 | Verified: archived once, after E2E |
| Signing secrets | per CI run | phase-09:42-43 | phase-09:65-69 | Verified: CI secrets only, masked-log check at phase-09:90 |

- Items checked: 14
- Verified: 3 (engine path, OpenSpec archive lifecycle, signing secrets)
- Verified with caveat: 1 (E2E overlay and feature)
- Unverified: 1 (runtime asset-scope API, already gated by the plan)
- Failed: 9 (externalBin provisioning, `MEDIA_CORE_FFMPEG`, JobRegistry, conflict snapshot, async response identity, rev pin, runner baseline, macOS deployment-target copy, generated bindings)

Failures: F1 (externalBin and `MEDIA_CORE_FFMPEG` not in CI), F2 (runner baseline and deployment target duplicated), F4 (JobRegistry id lifetime and stale responses), F5 (stale conflict snapshot), F7 (exit cleanup), F8 (`<rev>` and smoke-test claims), F9 (generated bindings). F3 and F6 are integration and scale assumptions rather than state-lifetime failures.

Notes on evidence limits: these points come from my knowledge of FFmpeg and Tauri, not from the plan's sources. No binaries were run, per the read-only constraint.
- `tauri-build` failing on a missing `externalBin` (research-01:107 only partly confirms this).
- mp3 demuxer seeking by TOC or byte estimate.
- `ffmpeg -version` not printing a licence line.
- tokio `kill_on_drop` defaulting to false.

Each should be confirmed with one CI run before or during the phase it affects.
