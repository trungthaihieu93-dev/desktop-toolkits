# Red Team: Scope & Complexity Critic (Contract Verifier)

Plan: `plans/261213-1327-desktop-toolkit-mp3-splitter/`. Date: 2026-12-13. `--yagni` is not active,
so features the user asked for are treated as fixed. Findings cover scope added beyond the request
and contracts that one phase defines and another phase uses.

## Finding 1: The CI unit and lint jobs never get the sidecar binary or `MEDIA_CORE_FFMPEG`, so CI breaks from phase 4 onward
- **Severity:** Critical
- **Location:** Phase 4 "Files to Create / Modify"; Phase 5 "Verification"; Phase 8 "Implementation Steps" 5-6
- **Flaw:** Phase 4 registers `externalBin` and gitignores `src-tauri/binaries/`. Phase 5 makes the media-core integration tests fail, not skip, when `CI` is set and `MEDIA_CORE_FFMPEG` is missing. No phase changes the phase 1 lint job or unit-test matrix to run `ffmpeg:fetch` or to set `MEDIA_CORE_FFMPEG`. Phase 5 does not list `ci.yml` at all. Phase 8 fetches FFmpeg only in the new E2E matrix, then adds `cargo llvm-cov --workspace` to the unit matrix, which still has no binary.
- **Failure scenario:** When phase 4 merges, `cargo clippy --workspace` and `cargo test --workspace` build `src-tauri`. Its `tauri-build` step copies the externalBin `binaries/dtk-ffmpeg-<triple>`, but that file is ignored by git and never fetched. The build then errors on the missing sidecar (this is the usual tauri-build behaviour; the research describes the copy step but not the missing-file case). Even if that step passed, phase 5's integration tests fail on purpose in all three unit legs because the variable is unset. Every required check goes red, and phases 5-7 have no working CI. There is a second problem: `ffmpeg:fetch` downloads from a GitHub release made by `ffmpeg-build.yml`, and that release cannot exist until a hosted remote exists (phase 1 lists the missing remote as a risk).
- **Evidence:**
  - `phase-04-ffmpeg-sidecar-provisioning.md:48` "`bundle.externalBin: [\"binaries/dtk-ffmpeg\"]`"; `:49` "`.gitignore` (`src-tauri/binaries/`)"
  - `phase-05-media-core-engine.md:94-95` "When `CI` is set and the variable is missing, integration tests fail instead of skipping."; `:56-64` files list has no `.github/workflows/ci.yml`
  - `phase-01-start.md:67-68` lint job plus unit-test matrix; `:85` `pnpm rust:lint && cargo test --workspace`
  - `phase-06-app-shell-and-commands.md:83` changes `ci.yml` only for the "bindings freshness check"; `:88` runs `pnpm ffmpeg:fetch` only on the local machine
  - `phase-08-e2e-and-ci.md:73` "an E2E matrix that fetches FFmpeg"; `:76` "Add coverage steps to the unit matrix"
  - `research/researcher-01-ffmpeg-sidecar-distribution.md:107` "`tauri-build`'s build script copies each external binary into the Cargo target directory"
- **Suggested fix:** In phase 4, add a step that changes `ci.yml` so the lint job and every unit leg run `pnpm ffmpeg:fetch`. In phase 5, add `ci.yml` to the files list and export `MEDIA_CORE_FFMPEG=src-tauri/binaries/dtk-ffmpeg-<triple>[.exe]` in the unit legs. Make "a reachable `ffmpeg-<version>-<rev>` release" an explicit entry gate for phase 4.

## Finding 2: The `build:e2e` script never sets `VITE_E2E=1`, so `@wdio/tauri-plugin` is never loaded and dialog mocking fails
- **Severity:** High
- **Location:** Phase 8 "Requirements" and "Implementation Steps" 1
- **Flaw:** The frontend imports `@wdio/tauri-plugin` only when it is built with `VITE_E2E=1`. The `build:e2e` script, which is the only consumer, is `tauri build --debug --features e2e --config src-tauri/tauri.e2e.conf.json`. That command does not set the variable, and the overlay is not described as overriding `beforeBuildCommand`. Every splitter spec depends on `browser.tauri.mock('plugin:dialog|open')`, which works by intercepting on the JS side through that plugin.
- **Failure scenario:** CI builds the E2E binary and the frontend bundle leaves out `@wdio/tauri-plugin`. `browser.tauri.mock()` has nothing to intercept with, so clicking "Open" shows a real native dialog or hangs. Five of the six spec files time out on Windows and Linux, and those are required checks. A plain `VAR=1 cmd` prefix would also fail in a pnpm script on Windows without `cross-env` or a similar tool.
- **Evidence:**
  - `phase-08-e2e-and-ci.md:34-35` "the frontend imports `@wdio/tauri-plugin` only when built with `VITE_E2E=1`"
  - `phase-08-e2e-and-ci.md:66-67` "`build:e2e` (`tauri build --debug --features e2e --config src-tauri/tauri.e2e.conf.json`)"
  - `phase-08-e2e-and-ci.md:37-38` dialogs are selected "by mocking `plugin:dialog|open` ... with `browser.tauri.mock()`"
  - `research/researcher-02-testing-frontend-openspec.md:45` "Mocking works by intercepting `invoke` on the JS side (`window.__wdio_mocks__`)"
- **Suggested fix:** Set `build.beforeBuildCommand` in `tauri.e2e.conf.json` to a script that builds with `VITE_E2E=1`, for example `pnpm build:frontend:e2e` using `vite build --mode e2e` together with a `.env.e2e` file. A mode-based approach avoids per-OS environment syntax. Add a check that the built bundle contains the plugin marker.

## Finding 3: Per-segment name editing is new scope, and the plan-builder contract cannot carry it
- **Severity:** High
- **Location:** Phase 7 "Requirements" (segment list); Phase 5 "Requirements" (plan builder); Phase 2 "Requirements" (spec contents)
- **Flaw:** The user asked for an output naming template. Phase 7 adds "Names are editable" for each segment. That feature is not in the phase 2 spec list, and phase 3's own rule forbids building controls that no spec scenario covers. The contract also breaks. Phase 5's plan builder "assigns output names from the naming template" and guarantees names "never collide within a plan". Neither phase 5 nor phase 6 (`build_split_plan`) defines an input for name overrides.
- **Failure scenario:** Phase 7 calls a debounced `build_split_plan` every time markers change. Any name the user typed is either lost on the next rebuild or stored only in the frontend reducer. In the second case, the collision check, the sanitising and the conflict detection in phase 5 run on names that will not be used. A user renames segment 3 to the same name as segment 4, or to `CON.mp3`, and execution overwrites a file or fails. The UI also cannot be traced to any OpenSpec scenario, which fails phase 7's "each spec scenario ... covered" mapping in reverse.
- **Evidence:**
  - `phase-07-mp3-splitter-ui.md:44-45` "Segment list: ... output name per segment, using the snapped times returned by `build_split_plan`. Names are editable."
  - `phase-05-media-core-engine.md:38` "assigns output names from the naming template"; `:41` "never collide within a plan"; `:45-46` conflicts are reported by the plan
  - `phase-06-app-shell-and-commands.md:34-35` the command list has no override parameter
  - `phase-02-agentic-layer-and-specs.md:36-40` the spec covers "naming template" only
  - `phase-03-design-system.md:97-99` "a control with no matching scenario ... remove it, or ask the user ... never build it silently"
- **Suggested fix:** Ask the user whether per-segment name editing is wanted. If it is not, remove "Names are editable". If it is, add `name_overrides: Map<index, String>` to the plan-builder input in phase 5 and phase 6, add it to the phase 2 spec, and run sanitising, collision and conflict checks on the final names.

## Finding 4: Phase 9 widens "a Linux package" to deb, rpm and AppImage, each smoke-tested, including a format with known breakage
- **Severity:** Medium
- **Location:** Phase 9 "Requirements", "Implementation Steps" 4, "Risk Assessment"
- **Flaw:** The user asked for public distribution, with Windows signing and macOS notarization. The plan's own success criterion asks for "a Linux package". Phase 9 makes deb, rpm and AppImage all required, each with an install-and-run smoke test. AppImage has open upstream bugs that break sidecars, and phase 9 sets aside a working day to work around them.
- **Failure scenario:** The release stalls on AppImage patchelf rewriting (tauri#11898, #5189) or on installing an rpm on an Ubuntu runner, which needs a Fedora container or `rpm`/`alien` tooling. These are formats nobody asked for. The phase 9 todo "Package smoke test passes for NSIS, DMG, deb, rpm and AppImage" cannot be ticked, so the public release waits on a choice the user never made.
- **Evidence:**
  - `plan.md:79` "a notarized macOS build and a Linux package"
  - `phase-09-signing-and-release.md:36-37` "Linux ships deb, rpm and AppImage ... the AppImage sets `bundleMediaFramework`"
  - `phase-09-signing-and-release.md:63` "run it for NSIS, DMG, deb, rpm and AppImage"; `:78` matching todo
  - `phase-09-signing-and-release.md:105-107` "try the bundler's documented workarounds for one working day"
  - `research/researcher-01-ffmpeg-sidecar-distribution.md:149` AppImage patchelf issues open
- **Suggested fix:** Ask the user which Linux formats to ship. Until they answer, ship one format (deb) and treat rpm and AppImage as optional additions that do not gate phase 9.

## Finding 5: Dual light/dark theming with a manual override is unrequested, and it doubles design, contrast and visual verification
- **Severity:** Medium
- **Location:** Phase 3 "Requirements" and "Verification"; Phase 2 `add-app-shell` capability; Phase 6 shell; Phase 7 step 7
- **Flaw:** The user asked for UI design through `/ak-ui-ux-pro-max`. Nothing in the request mentions themes. The plan still requires light and dark token sets, following the system setting plus a manual override, a WCAG AA contrast check recorded for both themes, a theme toggle in each mockup, a `theme-provider.tsx`, a theme switch in the shell, and a visual check of the screen in both themes.
- **Failure scenario:** Every colour decision, contrast audit, mockup review round and phase 7 visual check is done twice. The added "theme" behaviour also enters the `app-shell` spec, so phase 8 has to map it to a test before the change can be archived. That is work on the critical path with no requested outcome behind it.
- **Evidence:**
  - `phase-03-design-system.md:30-31` "defines light and dark themes, and the app follows the system setting with a manual override"
  - `phase-03-design-system.md:34` "WCAG AA contrast in both themes"; `:64-65` contrast check "in both themes"; `:83` "shows both themes with a toggle"
  - `phase-02-agentic-layer-and-specs.md:35` capability includes "theme"
  - `phase-06-app-shell-and-commands.md:79` `src/app/theme-provider.tsx`; `:53` "theme switch"
  - `phase-07-mp3-splitter-ui.md:81` "check the screen against both mockups in both themes"
- **Suggested fix:** Ask the user whether dark mode is wanted in the first version. If not, ship one theme with tokens named so that a second theme can be added later without renaming, and drop the theme provider, the toggle and the dual contrast work.

## Finding 6: The ESLint boundary rule forbids the shell from importing `ToolDefinition`, which the shell has to use
- **Severity:** Medium
- **Location:** Phase 2 "Files to Create / Modify" (ESLint); Phase 6 "Files to Create / Modify" and "Extension trace"
- **Flaw:** Phase 2's rule forbids `src/app/` importing from `src/tools/*` "except the registry". Phase 6 puts the type in its own file, `src/tools/tool-definition.ts`, separate from `src/tools/registry.ts`. The shell components (`sidebar.tsx`, `tool-catalogue.tsx`, `router.tsx`) need that type to render entries. The phase 6 registry test also defines a test-only `ToolDefinition`.
- **Failure scenario:** Either `pnpm lint` fails on the first shell component that imports `ToolDefinition`, or the developer loosens the rule pattern to let it through. A loosened pattern may also stop the phase 2 verification from failing on a direct tool import, which removes the guarantee the extension trace depends on.
- **Evidence:**
  - `phase-02-agentic-layer-and-specs.md:57` "forbid `src/app/` importing from `src/tools/*` except the registry"
  - `phase-06-app-shell-and-commands.md:77` "`src/tools/registry.ts`, `src/tools/tool-definition.ts`"
  - `phase-06-app-shell-and-commands.md:50-52` "The shell renders categories, catalogue and routes from it"
  - `phase-06-app-shell-and-commands.md:64-66` "a Vitest test registers a tool defined only in the test ... the ESLint rule from phase 2 stops the shell importing a tool directly"
- **Suggested fix:** Have `registry.ts` re-export the `ToolDefinition` type, or move the type to `src/lib/` or `src/app/`. Name the exact allowed paths in the phase 2 rule.

## Finding 7: Phase 3's risk response contradicts the dependency graph for phase 6
- **Severity:** Medium
- **Location:** Phase 3 "Risk Assessment"; `plan.md` "Dependencies"; Phase 6 front matter
- **Flaw:** Phase 3 says phases 4, 5 and 6 "do not wait on this phase except for token names". `plan.md` and phase 6 make phase 3 a hard dependency of phase 6, and phase 6 must build the shell "to the approved design".
- **Failure scenario:** When design approval takes several rounds, one agent reads phase 3 and starts phase 6 early. Another agent reads `plan.md` and blocks it. If phase 6 starts first, the shell is built before the mockups are approved, which breaks the phase 6 requirement "matches the approved design" and leads to rework. The two readings produce opposite schedules from the same plan.
- **Evidence:**
  - `phase-03-design-system.md:94-96` "phases 4, 5 and 6 do not wait on this phase except for token names, which stay stable"
  - `plan.md:65` "Phase 6 needs phases 3 and 5."
  - `phase-06-app-shell-and-commands.md:7` `dependencies: [3, 5]`; `:53` "The shell matches the approved design"
- **Suggested fix:** Pick one rule. Either phase 6 can start once token names are frozen, with shell visuals gated on approval, or phase 6 waits for phase 3. Then update `plan.md:65`, the phase 6 front matter and `phase-03:94-96` to match.

## Finding 8: The `cancel_job` and `JobRegistry` contract only covers `execute_split`, but phase 7 also needs to cancel silence detection
- **Severity:** Medium
- **Location:** Phase 6 "Requirements"; Phase 5 "Requirements" (cancel); Phase 7 "Requirements" (silence mode)
- **Flaw:** Phase 5 defines cancellation only for split execution: write `q`, kill, delete the partial file. Phase 6 maps job ids to tokens, but only `execute_split` streams over a `Channel`. The plan does not say how `detect_silence` or `compute_peaks` get a job id, register in `JobRegistry`, or accept a token. Phase 7 still requires "Detection can be cancelled", and `.principles/rust.md` requires "cancellation on every long task".
- **Failure scenario:** `detect_silence` on a two-hour file is a single `invoke` that resolves only when it finishes, so the frontend has no job id to pass to `cancel_job` while it runs. Developers then invent a client-generated id for one command and a channel for another, which gives two different cancellation protocols. Or they ship a Cancel button that hides the UI while FFmpeg keeps running. The phase 6 promise to cancel jobs on exit then misses the silence run.
- **Evidence:**
  - `phase-05-media-core-engine.md:48-49` "Cancel writes `q` to stdin ... deletes the partial file, and leaves completed segments in place" (execution only)
  - `phase-06-app-shell-and-commands.md:36-39` "`execute_split` streams progress over a Tauri `Channel` ... A `JobRegistry` in managed state maps job ids to cancellation tokens"
  - `phase-07-mp3-splitter-ui.md:40` "Detection can be cancelled."
  - `phase-02-agentic-layer-and-specs.md:71-72` "cancellation on every long task"
- **Suggested fix:** Specify a single protocol: the frontend generates the job id and passes it to every long command (`compute_peaks`, `detect_silence`, `execute_split`), and media-core accepts a cancellation token for each long operation. List those three commands in phase 6 as job-registered.

## Finding 9: An RC typed-binding generator plus a committed generated file plus a CI freshness gate is extra machinery for seven commands
- **Severity:** Medium
- **Location:** Phase 6 "Context", "Requirements", "Implementation Steps" 3, "Risk Assessment"
- **Flaw:** The user did not ask for generated typed IPC. The plan adopts `tauri-specta` at `2.0.0-rc.30` (about 30 RCs, and the API is still changing). It commits generated bindings, adds a test that regenerates them, adds a CI `git diff --exit-code` gate, and plans a fallback that turns the generated file into a hand-maintained one. Its own research says hand-written wrappers are "reasonable while there are only a handful of commands". This is raised as a question, because the plan already defers the choice to the user's validation answer.
- **Failure scenario:** The freshness gate compiles `src-tauri`, which needs the sidecar file (see Finding 1). An RC bump that changes output formatting fails CI with no change in behaviour. The ESLint `invoke` boundary in `src/lib/ipc/` already contains the IPC surface, so the generator adds a release-candidate dependency and a CI job to protect seven functions.
- **Evidence:**
  - `phase-06-app-shell-and-commands.md:24-25` "`tauri-specta` is a release candidate (`2.0.0-rc.30`) ... Steps below assume `tauri-specta`"
  - `phase-06-app-shell-and-commands.md:41-42` "The generated bindings file is committed, and CI fails if it is out of date."; `:91-92`; `:116`
  - `phase-06-app-shell-and-commands.md:126-128` fallback "keep the last generated `bindings.ts` as a hand-maintained file"
  - `research/researcher-02-testing-frontend-openspec.md:157` "roughly 30 RCs ... the API still moves"; `:164` "Hand-written TypeScript wrappers ... reasonable while there are only a handful of commands"
- **Suggested fix:** Make hand-written wrappers in `src/lib/ipc/` the default in the plan text, with `tauri-specta` as the opt-in if the user chooses it. If it is chosen, run the freshness gate in a job that already fetches the sidecar.

## Finding 10: Both `ffmpeg-build.yml` and `release.yml` trigger on tags, with no tag patterns defined
- **Severity:** Medium
- **Location:** Phase 4 "Files to Create / Modify"; Phase 9 "Requirements"
- **Flaw:** Phase 4 makes the FFmpeg build workflow "manual and tag-triggered". Phase 9 makes the release workflow "triggered by a version tag". Neither phase defines a tag pattern. The user asked for a bundled sidecar, not for automatic FFmpeg rebuilds. A manual dispatch is enough for a binary pinned by `ffmpeg-version.env`.
- **Failure scenario:** Pushing an app tag such as `v0.1.0` also starts the multi-hour FFmpeg cross-build matrix. That build may publish a new `ffmpeg-<version>-<rev>` release whose checksums differ from the committed `checksums.sha256`, which makes `fetch-ffmpeg.mjs` fail for later fetches. Or two releases race for the same `contents: write` slot. Pushing an `ffmpeg-*` tag could equally start `release.yml`.
- **Evidence:**
  - `phase-04-ffmpeg-sidecar-provisioning.md:47` "`.github/workflows/ffmpeg-build.yml` (manual and tag-triggered; publishes binaries ... to a `ffmpeg-<version>-<rev>` release)"
  - `phase-09-signing-and-release.md:28` "One workflow, triggered by a version tag, builds every target from phase 4"
  - `phase-04-ffmpeg-sidecar-provisioning.md:64` "Run the workflow, then commit the resulting `checksums.sha256`"
- **Suggested fix:** Make `ffmpeg-build.yml` `workflow_dispatch` only, or restrict it to `ffmpeg-*` tags. Restrict `release.yml` to `v*` tags (or `app-v*` per the research) and record both patterns in `docs/release.md`.

## Verification Results

Contracts checked: 18. Verified: 10. Failed: 6. Unverified: 2.

| # | Contract | Producer | Consumers (count) | Result |
|---|----------|----------|-------------------|--------|
| 1 | Sidecar name `dtk-ffmpeg` / `binaries/dtk-ffmpeg-<triple>` | phase-04:15,45,48 | phase-06:30, phase-09:50,69,89 (3 phases, 4 sites) | Verified |
| 2 | Build output `target/debug/desktop-toolkits[.exe]` (workspace target) | phase-01:25,31 | phase-01:86, phase-08:68 (2) | Verified (the research's `src-tauri/target` path is deliberately replaced by the workspace) |
| 3 | `ffmpeg:fetch` script | phase-04:50 | phase-06:88, phase-08:73, phase-09:60 (3) | Verified by name. Missing consumer: the CI unit and lint jobs (Finding 1) |
| 4 | `MEDIA_CORE_FFMPEG` env var | phase-05:22,27 | phase-05:94; no CI producer (0 CI consumers) | FAILED (Finding 1) |
| 5 | `spec:validate` script | phase-02:56,81 | phase-02:92,96, phase-08:78,92 (2 phases) | Verified |
| 6 | `build:e2e` / `test:e2e` scripts | phase-08:58,67 | phase-08:73-74,97 (1) | Verified by name |
| 7 | `VITE_E2E=1` env var | phase-08:35 | `build:e2e` at phase-08:67 does not set it (0 producers) | FAILED (Finding 2) |
| 8 | `ToolDefinition` type in `src/tools/tool-definition.ts` vs. ESLint boundary | phase-06:50,77; phase-02:57 | shell files at phase-06:79, test at phase-06:64 (4) | FAILED (Finding 6) |
| 9 | IPC module `src/lib/ipc/` | phase-02:57,73 | phase-06:41,76,128, phase-07 components (3 phases) | Verified |
| 10 | `build_split_plan` output names vs. editable names | phase-05:38-41, phase-06:35 | phase-07:44-45 (1) | FAILED (Finding 3) |
| 11 | `cancel_job` / `JobRegistry` for long commands | phase-06:34-39 | phase-07:40 (silence cancel), phase-07:50 (split cancel) (2) | FAILED for detect_silence (Finding 8) |
| 12 | OpenSpec changes `add-app-shell`/`add-mp3-splitter`, capabilities `app-shell`/`mp3-splitter` | phase-02:34-36 | phase-03:21,84, phase-06:22, phase-07:21,69,107, phase-08:78,102 (4 phases) | Verified |
| 13 | Phase dependency 3 to 6 | plan.md:65, phase-06:7 | phase-03:94-96 (1) | FAILED (Finding 7) |
| 14 | Release targets matrix | phase-04:31-33 | phase-09:28,59 (1) | Verified |
| 15 | Fixture location `crates/media-core/tests/fixtures/` | phase-05:61 | phase-06:115, phase-08:54 ("fixture paths") (2) | Unverified: phase 8 never names the path it reads |
| 16 | CI job names for required checks | phase-01:67, phase-08:44-45 | phase-08:81 branch-protection list (1) | Unverified: no job names are defined anywhere |
| 17 | `.principles/` file count | phase-02:44,89 "five" | phase-02:52 lists six files (README plus five) | Verified, with a wording mismatch only (README is the index) |
| 18 | Licence file for the BtbN Windows fallback | phase-04:96-98 ("record ... in phase 9") | phase-09:49 ships only `FFMPEG-LGPL-2.1.txt` (1) | Verified for the primary path. The fallback consumer is missing in phase 9 (minor) |

Failures: #4 `MEDIA_CORE_FFMPEG` and sidecar never provided to the CI unit and lint jobs; #7 `VITE_E2E` never set by `build:e2e`;
#8 ESLint boundary blocks the `ToolDefinition` import; #10 plan builder has no name-override input;
#11 no cancellation protocol for `detect_silence`; #13 phase 3 vs. phase 6 dependency contradiction.

Minor notes, not ranked as findings:
- The long-file builder is implemented twice: once in a Rust test (phase-05:107) and once in `e2e/helpers/long-fixture.ts` (phase-08:54).
- `rust:test` (phase-01:66) has no consumer.
- Ten-run pass rates are written into the evergreen `docs/development.md` (phase-08:77). That is stateful data and belongs in a plan report.
