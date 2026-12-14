# Red Team: Security Adversary review

Plan: `plans/261213-1327-desktop-toolkit-mp3-splitter/` (plan.md, phases 1-9, research 01-02).
Date: 2026-12-13. Lens: attacker mindset (injection, data exposure, privilege, supply chain, secrets, unsafe defaults).
Locked user decisions (Tauri 2, LGPL FFmpeg sidecar, stream copy, OpenSpec, signed public distribution, etc.) are not challenged.

## Finding 1: Signing secrets are exposed to an ungated, tag-triggered job that installs and runs the whole dev dependency tree through mutable action tags

- **Severity:** Critical
- **Location:** Phase 9, sections "Requirements" and "Implementation Steps" (steps 2, 6, 7)
- **Flaw:** The release job that holds the Apple Developer ID `.p12`, App Store Connect API key and the Windows signing credential also runs `pnpm install`, `ffmpeg:fetch` and "the test suites" before bundling. The plan names actions only by mutable tags (`tauri-apps/tauri-action@v1`, and research lists `swatinem/rust-cache@v2`, `dtolnay/rust-toolchain@stable`), has no GitHub Environment with required reviewers, no OIDC federation for Azure, and no rule that the release job restores no caches. The only human gate is promoting a draft, which happens after code has already been signed.
- **Failure scenario:** A compromised transitive npm dev dependency (wdio, openspec, shadcn, vitest plugins all install postinstall-capable packages) or a moved `@v1` tag executes in the release job, reads `APPLE_CERTIFICATE`/`APPLE_CERTIFICATE_PASSWORD` and `AZURE_CLIENT_SECRET` from the environment, and exfiltrates them. Separately, anyone with push rights can push a `v*` tag from an unreviewed commit and receive a signed, notarized build of arbitrary code in the draft release. Masked-log checks (phase-09:90) do not detect exfiltration over the network. A poisoned `rust-cache` entry written by a default-branch run is restored into the tag build.
- **Evidence:**
  - `phase-09-signing-and-release.md:59-60` "Write `release.yml` on `tauri-apps/tauri-action@v1` ... Each job runs `ffmpeg:fetch` for its target, the test suites, then the bundle step."
  - `phase-09-signing-and-release.md:28-29` "One workflow, triggered by a version tag ... Nothing is published without a human promoting the draft."
  - `phase-09-signing-and-release.md:42-43` "Secrets are read only from CI secrets. No certificate, key or password is committed or printed in logs." (the only secrets rule)
  - `research/researcher-01-ffmpeg-sidecar-distribution.md:231` actions referenced by tag; `:252` Artifact Signing hookup uses a long-lived `AZURE_CLIENT_SECRET`.
- **Suggested fix:** Split release into an unsigned build job (tests, `pnpm install`, caches allowed) and a signing job bound to a protected GitHub Environment with required reviewers and tag-pattern rules, which receives only built artefacts, runs no `pnpm install`, restores no cache, and uses OIDC (`azure/login` federated credential) instead of a client secret. Pin every third-party action by full commit SHA. Use `pnpm install --frozen-lockfile --ignore-scripts` wherever install is unavoidable.

## Finding 2: The command layer trusts webview-supplied filesystem paths, output names and the overwrite decision

- **Severity:** High
- **Location:** Phase 6, section "Requirements" (commands); Phase 7, section "Requirements" (segment list, output); Phase 5, section "Requirements" (naming)
- **Flaw:** `execute_split` and `build_split_plan` receive the output folder, per-segment names (user-editable) and the overwrite choice from the frontend. "Validate input" is never defined. Sanitising is specified only for names produced from the template, not for names the user edits, and nothing states that names must be a single path component. Rust `PathBuf::join` replaces the base when the right side is absolute, and `..` is not stripped by a "Windows reserved names" sanitiser. ID3 tag values (attacker-controlled when the MP3 comes from the internet) feed `{title}`, `{artist}`, `{album}`. `.principles/security.md` covers only "never through a shell", which is not the relevant threat here.
- **Failure scenario:** A downloaded MP3 has `TIT2 = "../../.config/autostart/x"` or the user pastes `C:\Windows\...` into a segment name; `folder.join(name)` resolves outside the chosen folder and FFmpeg writes there. Any script that reaches the webview (a dependency compromise in the frontend bundle, or a future tool that renders HTML) can call `execute_split` directly with an arbitrary folder and `overwrite: true`, turning the app into an arbitrary-file-overwrite primitive with the user's privileges, because the backend never checks that the folder came from the dialog.
- **Evidence:**
  - `phase-06-app-shell-and-commands.md:33-35` "Commands ... are thin: validate input, call `media-core`, map the result."
  - `phase-07-mp3-splitter-ui.md:44-45` "Segment list ... output name per segment ... Names are editable."
  - `phase-05-media-core-engine.md:39-41` tokens include `{title}`, `{artist}`, `{album}`; "Output names are sanitised for Windows, macOS and Linux" (no separator/`..`/absolute-path rule).
  - `phase-05-media-core-engine.md:45-46` "the caller chooses overwrite or abort before execution."
  - `phase-02-agentic-layer-and-specs.md:77-78` `security.md`: "paths from the user are never passed through a shell".
- **Suggested fix:** Keep the validated plan in backend state and have `execute_split` take a plan id, not paths. Require every output name to be one path component (reject separators, `..`, absolute paths, drive prefixes, leading `-`), re-sanitise in Rust regardless of origin, canonicalise and assert the final path's parent equals the canonical output folder. Record dialog-selected folders in backend state and reject others. Add these as table-driven tests and a `security.md` rule.

## Finding 3: Overwrite, cancel cleanup and the default output folder can destroy the user's source or unrelated files

- **Severity:** High
- **Location:** Phase 5, sections "Requirements" (execution, conflicts, cancel); Phase 7, section "Requirements" (Output)
- **Flaw:** Conflicts are computed when the plan is built, but execution follows the researched command line, which passes `-y` unconditionally. Output is written directly to the final path, not to a temp file renamed on success. Cancel "deletes the partial file" without distinguishing a file the run created from a pre-existing file it was overwriting. The default output folder is the source folder, and "never collide within a plan" says nothing about colliding with the source file itself.
- **Failure scenario:** Template `{name}` with deduplication yields `song.mp3` for segment 1 in the source folder; the user accepts "overwrite" for the reported conflict; FFmpeg truncates the input while it reads it, destroying the original. In another case the user chooses overwrite, then cancels mid-segment: the original file at that path is already truncated and is then deleted. Between plan and execution (debounced, possibly minutes), a new file or a symlink appears at a target path; `-y` silently overwrites it or writes through the symlink.
- **Evidence:**
  - `research/researcher-01-ffmpeg-sidecar-distribution.md:165` `ffmpeg -hide_banner -nostats -progress pipe:1 -y \`
  - `phase-05-media-core-engine.md:42-44` execution flags copied from that command; `:45-46` conflicts reported at plan time; `:48-49` "Cancel ... deletes the partial file".
  - `phase-05-media-core-engine.md:41` "never collide within a plan" (source not mentioned).
  - `phase-07-mp3-splitter-ui.md:46` "folder picker (default is the source file's folder)".
- **Suggested fix:** Always reject an output path that canonicalises to the input. Write each segment to a temp file in the target folder with `-n`, then rename atomically (replace only if overwrite was chosen for that exact path, re-checked at rename time, without following symlinks). Cancel deletes only the temp file. Add integration tests for source collision, cancel during overwrite, and a file created after planning.

## Finding 4: Untrusted media is parsed by a native C binary with no patch path, no input-format pinning and unneeded parsers enabled

- **Severity:** High
- **Location:** Phase 4, section "Requirements"; Phase 5, section "Requirements" (probe, execution); plan.md "Not in scope"
- **Flaw:** Users open MP3s from the internet; every probe, peaks, silence and split call runs FFmpeg's demuxer and decoder over attacker-controlled bytes, unsandboxed, with the user's privileges. The plan pins FFmpeg forever and only bumps it reactively when a component is missing. There is no FFmpeg security-advisory watch, no SLA for shipping a fixed sidecar, and auto-update is out of scope, so installed copies stay vulnerable. Invocations do not force `-f mp3`, so input-format probing selects among every compiled demuxer, and the flag set enables the `image2` demuxer plus `mjpeg`/`png` parsers that MP3 splitting does not need (cover art is an attached picture inside the mp3 demuxer and is stream-copied).
- **Failure scenario:** An FFmpeg CVE in the mp3 demuxer or `mp3float` decoder is published; a crafted file distributed as "album.mp3" yields code execution when the user simply opens it (probe and peaks run automatically on open). The fixed FFmpeg exists, but this plan has no trigger to rebuild `dtk-ffmpeg`, cut a release, or tell users to update.
- **Evidence:**
  - `research/researcher-01-ffmpeg-sidecar-distribution.md:44-45` `--enable-demuxer=mp3,image2 ... --enable-parser=mpegaudio,mjpeg,png`
  - `phase-04-ffmpeg-sidecar-provisioning.md:29-30` "Configure flags are the audio-only set from research section A1"
  - `phase-04-ffmpeg-sidecar-provisioning.md:99-101` the only rebuild trigger is "A stripped component turns out to be required"
  - `phase-05-media-core-engine.md:127-129` pin bumps treated only as a parser-maintenance event
  - `plan.md:71` "auto-update ... Not in scope"
- **Suggested fix:** Pass `-f mp3` before every `-i` and drop `image2` (and the `mjpeg`/`png` parsers) unless a test proves they are needed. Add a documented security-update procedure in `docs/release.md`: subscribe to FFmpeg security releases, rebuild and release within a stated window, and surface the app version and an update notice in About. Bound FFmpeg runtime and output size per job.

## Finding 5: FFmpeg source and toolchain provenance rests on trust-on-first-download and same-origin checksums

- **Severity:** High
- **Location:** Phase 4, sections "Implementation Steps" (1, 2, 4, 5) and "Risk Assessment" (Windows fallback)
- **Flaw:** The plan says to record the tarball SHA256 "from ffmpeg.org"; neither research report shows ffmpeg.org publishing SHA256 sums (it publishes PGP `.asc` signatures), so the hash is whatever the first download produced. The MSYS2/MinGW and Homebrew toolchains used to compile the binary that gets signed are not pinned. `checksums.sha256` is generated by the same workflow that produces the binaries, so it only proves "unchanged since CI uploaded it", not "built from the verified source". The BtbN fallback is "verified against its `checksums.sha256`", which sits in the same release as the binary and is maintained by one person.
- **Failure scenario:** A mirror or MITM serves a backdoored tarball on first fetch; its hash is committed and then "verified" forever. A compromised MSYS2 package injects code into `dtk-ffmpeg.exe`, which phase 9 then Authenticode-signs with the publisher's identity. For the BtbN path, an attacker who can replace a release asset can replace its checksum line too.
- **Evidence:**
  - `phase-04-ffmpeg-sidecar-provisioning.md:54-55` "record its tarball SHA256 from ffmpeg.org."
  - `phase-04-ffmpeg-sidecar-provisioning.md:61-64` "Windows through MSYS2 MinGW ... Run the workflow, then commit the resulting `checksums.sha256`."
  - `phase-04-ffmpeg-sidecar-provisioning.md:96-97` "switch that target to the BtbN `lgpl` build verified against its `checksums.sha256`"
  - `research/researcher-01-ffmpeg-sidecar-distribution.md:284` "it is a single maintainer."
- **Suggested fix:** Verify the tarball's PGP signature against FFmpeg's published release key (fingerprint committed) before recording the hash. Pin toolchain images and package versions (container digest or MSYS2 snapshot). Generate GitHub build-provenance attestations (`actions/attest-build-provenance`) for each `dtk-ffmpeg` and verify them in `fetch-ffmpeg.mjs` alongside the SHA256. For BtbN, record the hash from an independent download and commit it in-repo rather than trusting the release's own checksum file.

## Finding 6: The "test code never ships" guarantee is verified only on Rust deps and one config key

- **Severity:** Medium
- **Location:** Phase 8, sections "Requirements", "Verification" and "Risk Assessment" (config overlay fallback); Phase 9, step 2
- **Flaw:** The E2E build adds `@wdio/tauri-plugin` (which intercepts every `invoke` via `window.__wdio_mocks__`), `withGlobalTauri`, and `wdio:*` capabilities. Verification checks only `cargo tree` and `tauri.conf.json`. Nothing checks the shipped JS bundle for the wdio plugin, that `VITE_E2E` is unset in the release job (which now also runs "the test suites"), or which capability files the release build actually loads. The fallback puts an E2E capability "in its own file"; Tauri loads every file in `src-tauri/capabilities/` unless the main config lists capabilities explicitly, and the plan does not require that list.
- **Failure scenario:** The release job runs E2E first with `VITE_E2E=1` exported at job level; `tauri build` reuses the env, and the public installer ships `@wdio/tauri-plugin` with a global `__TAURI__` and a mock hook that can rewrite responses to any command. Or the E2E capability file in `capabilities/` is picked up by the release config, granting test permissions in production.
- **Evidence:**
  - `phase-08-e2e-and-ci.md:32-36` feature, overlay and `VITE_E2E=1`, with config merging `[UNVERIFIED]`.
  - `phase-08-e2e-and-ci.md:98-99` Verification checks only `cargo tree` and that `withGlobalTauri` is unset.
  - `phase-08-e2e-and-ci.md:120-122` "put the E2E capability in its own file and select the capability list per config"
  - `phase-09-signing-and-release.md:60` release job runs "the test suites, then the bundle step".
  - `research/researcher-02-testing-frontend-openspec.md:43-45` E2E capabilities and the `invoke`-intercepting mock.
- **Suggested fix:** Set `app.security.capabilities` explicitly in `tauri.conf.json` to the production list; keep E2E capabilities outside the auto-loaded directory. In the release job, run only unit tests, never `build:e2e`, and add a post-build assertion that the bundled frontend contains no `__wdio_mocks__`/`@wdio` strings and that the built binary exposes no `wdio` symbols.

## Finding 7: On Linux the asset-scope restriction is not enforced for media, and the deb publishes a general FFmpeg on every user's PATH

- **Severity:** Medium
- **Location:** Phase 6, section "Requirements" (asset protocol) and "Verification"; Phase 9, section "Requirements" (Linux)
- **Flaw:** The plan's file-access control for the webview is "the scope admits only the file the user opened". Research states that Tauri 2.13's Linux GStreamer plugin reads the requested file directly and ignores `assetProtocol.scope`. The plan neither mentions this nor tests the scope on Linux, so its least-privilege claim is false on one of three targets. In addition, the deb places `dtk-ffmpeg` in `/usr/bin`, exposing a second FFmpeg to all users and scripts that the app's update cadence (Finding 4) leaves unpatched.
- **Failure scenario:** Script running in the webview builds `convertFileSrc('/home/u/private/recording.m4a')` or any MP3 outside the opened file and plays or analyses it through a media element on Linux; the phase 6 verification ("no wildcard file-system scope") passes while access is effectively unrestricted for media types.
- **Evidence:**
  - `phase-06-app-shell-and-commands.md:46-49` "the scope admits only the file the user opened."
  - `phase-06-app-shell-and-commands.md:117` Verification limited to the capabilities file contents.
  - `research/researcher-02-testing-frontend-openspec.md:208` "The plugin 'reads the requested file directly, so media playback is not restricted by `assetProtocol > scope`'."
  - `phase-09-signing-and-release.md:89` "`dpkg -c` on the deb shows `/usr/bin/dtk-ffmpeg`"
- **Suggested fix:** Record the Linux scope bypass in `.principles/security.md` and the spec, keep the webview free of any path-taking surface beyond the opened file, and add a Linux E2E or manual check of what is reachable. Evaluate serving audio through a custom protocol handler in Rust that only serves the job's file id. Document `/usr/bin/dtk-ffmpeg` in `docs/release.md` as a shipped component under the security-update procedure.

## Verification Results

Method: every path, command, flag, version and behavioural claim in plan.md and phases 1-9 checked against the two research reports (and, for the local toolchain claim, `rustc --version`, `node --version`, `pnpm --version`).

- Claims checked: 54
- VERIFIED: 45 (for example Tauri 2.13 and MSRV 1.92 `researcher-02:230`; local rustc 1.99.1 / Node 24.22.1 / pnpm 12.29.0 confirmed by command; configure flags `researcher-01:39-48`; target triples `researcher-01:99-104`; `rustc --print host-tuple` `researcher-01:98`; `external_bin_dir()` `researcher-01:112`; split command flags `researcher-01:165-170`; `q` cancel `researcher-01:202`; `-f ffmetadata` `researcher-01:213`; silencedetect defaults and EOF rule `researcher-01:189,195`; `tauri-specta =2.0.0-rc.30` `researcher-02:157-160`; CSP `media-src` `researcher-02:201`; `@wdio/tauri-service@1.5.1` with WDIO v9 `researcher-02:7`; `xvfb-run -a` `researcher-02:85`; `browser.tauri.mock('plugin:dialog|open')` `researcher-02:100-104`; `openspec init --scope project --tools claude` `researcher-02:309`; `openspec validate --all --strict --no-interactive` `researcher-02:268`; Artifact Signing eligibility `researcher-01:252`; 460-day certificates `researcher-01:253`; universal-build sidecar bugs `researcher-01:140`; sidecar inherits entitlements `researcher-01:138`; `bundleMediaFramework` `researcher-02:207`)
- FAILED: 3
- UNVERIFIED (stated as fact, not marked, and only ambiguously supported): 6

Failures:

1. FAILED (not found) `phase-04-ffmpeg-sidecar-provisioning.md:54-55` "record its tarball SHA256 from ffmpeg.org": neither report says ffmpeg.org publishes SHA256 sums.
2. FAILED (not found) `phase-05-media-core-engine.md:36-37` "576 for MPEG-2 and 2.5": the research gives only 1152 samples (`researcher-01:9,174`).
3. FAILED (not found) `phase-08-e2e-and-ci.md:121-122` "select the capability list per config, which Tauri's `app.security.capabilities` supports": not in either report.

Unverified:

1. UNVERIFIED `phase-04-ffmpeg-sidecar-provisioning.md:23-24` deb `/usr/bin/ffmpeg` clash stated as fact; research marks it `[UNVERIFIED]` (`researcher-01:148`).
2. UNVERIFIED `phase-04-ffmpeg-sidecar-provisioning.md:58-59` cross-compiling `x86_64-apple-darwin` on arm64; research marks the flags `[UNVERIFIED]` (`researcher-01:52`).
3. UNVERIFIED `phase-06-app-shell-and-commands.md:36` progress over a Tauri `Channel`: not covered by research.
4. UNVERIFIED `phase-08-e2e-and-ci.md:67` `tauri build --debug --features e2e`: the `--features` flag on the Tauri CLI is not covered by research.
5. UNVERIFIED `phase-09-signing-and-release.md:66-69,87-88` `spctl --assess --type execute`, `stapler validate`, `signtool verify /pa`: not covered by research.
6. UNVERIFIED `phase-09-signing-and-release.md:36,44` rpm smoke test assumes sidecar placement mirrors deb; research marks this `[UNVERIFIED]` (`researcher-01:150`).
