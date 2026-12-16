---
phase: 9
title: "Phase 9: Signing and release"
status: todo
priority: P1
effort: "3.5d"
dependencies: [4, 8]
---

# Phase 9: Signing and release

## Overview

Add a release workflow that builds, signs, notarizes and publishes installers for six
targets on Windows, macOS and Linux, each carrying the FFmpeg licence material, and
document the release route.

<!-- Updated: Red Team 2026-12-13 - approval-gated signing, step-scoped secrets, pinned actions, tag patterns, test-code leak check, maintenance procedures -->
<!-- Updated: Validation Session 1 - six targets, deb + rpm + AppImage, publisher undecided, product name final, GitHub public -->

## Context

- Research: [researcher-01](./research/researcher-01-ffmpeg-sidecar-distribution.md), sections A2, B6 and D.
- The product name is "Desktop Toolkits". The user supplies the reverse-domain bundle
  identifier before the first tagged release; it cannot change afterwards without breaking
  existing installs.
- The bundle identifier is `com.innovation-labs.desktop-toolkits` (user, 2026-12-15).
- The user publishes the app as an individual (2026-12-15). Azure Artifact Signing accepts
  individuals only in the US or Canada, so unless the user lives there the Windows route is
  an individual-validated certificate held in a cloud HSM; the user's country is still to confirm.
- Steps 1 to 6 need no credentials. Steps 7 to 9 start when the credentials exist.
- Tauri signs during bundling, so signing cannot be moved to a job that only handles
  finished artefacts. The controls below limit what runs beside the credentials instead.

## Requirements

### Workflow shape

- `release.yml` triggers only on tags matching `v*`. `ffmpeg-build.yml` triggers only on
  `ffmpeg-*` tags, so neither tag starts the other workflow.
- A `verify` job with no secrets runs lint, unit tests and E2E. The bundling jobs need it.
- Bundling jobs run in a GitHub Environment named `release` that requires a reviewer's
  approval before the job starts, so a human approves before anything is signed.
- Signing secrets are stored on that environment, not on the repository, and are passed as
  environment variables only to the bundling step, never job-wide. Bundling jobs run no tests.
- Third-party actions are pinned to commit SHAs, and dependencies install from the lockfile.
- The workflow creates a draft release. A human promotes it.
- Before bundling, the job asserts that `VITE_E2E` is unset; after bundling it searches the
  built frontend for `wdio` and fails if found.

### Packages

- Targets are the six from phase 4. Windows arm64 and Linux arm64 build on GitHub's
  `windows-11-arm` and `ubuntu-22.04-arm` runners.
- macOS ships separate arm64 and x64 builds (universal builds with sidecars have open bugs),
  signed with a Developer ID certificate, hardened runtime on, and notarized through an
  App Store Connect API key. The app declares no restricted entitlements, because the
  sidecar is signed with the app's entitlements.
- Windows ships an NSIS installer with the app and the sidecar both signed through
  `bundle.windows.signCommand`.
- Linux ships deb, rpm and AppImage. The deb and rpm declare GStreamer's "good" plugin set
  as a dependency so MP3 playback works, and the AppImage sets `bundleMediaFramework`.
- A post-build smoke test runs the bundled sidecar from inside each package format.

<!-- Updated: video tools plan 261215-0942, phase 10 - requirements for the second sidecar -->

### Video tools (plan `261215-0942-video-splitter-and-media-converter`)

The video splitter and media converter add a second sidecar, `dtk-ffmpeg-video` (release
`ffmpeg-video-9.1-2`, already listed in `externalBin`). This phase owns their packaging:

- **Signing:** the bundler signs every `externalBin`. Check both sidecars are signed and notarized.
- **deb:** `depends` on `libva2`, `libva-drm2` and `gstreamer1.0-plugins-good`; `recommends`
  `gstreamer1.0-libav` and `gstreamer1.0-gl`. The video sidecar needs libva at start-up.
  Recommending libav is not distribution; it lets H.264, AAC and HEVC play where the distro
  allows.
- **rpm:** `depends` on `libva` and `gstreamer1-plugins-good`; `recommends`
  `gstreamer1-plugin-libav`. Fedora's libav build has no H.264 or HEVC; the help text points to
  RPM Fusion.
- **AppImage:**
  - `bundleMediaFramework` stays on. Without it, an AppImage cannot play the MP3 splitter's audio
    either.
  - The package smoke test checks the AppDir's GStreamer plugins against an **allowlist**: the
    files `dpkg -L` lists for the base, good and gl packages, plus `libgsttauriasset.so`. Anything
    else fails the release, and so does any `libva*`. linuxdeploy copies every plugin on the build
    machine, unfiltered, and gst-libav, ugly and bad bring GPL code or patent-encumbered decoders.
  - libva stays out: a bundled libva breaks drivers newer than itself.
  - On a host without libva, the video tools show "needs libva" and the MP3 splitter works.
  - If Tauri gives no way to keep libva out, remove it from the AppDir before packing. If that is
    not possible either, tell the user and mark the AppImage's video tools as needing the system's
    libva.
- **Notices:** the GStreamer base and good licences join the AppImage's notices. The video
  libraries' texts already ship in `src-tauri/resources/licenses/` and show in the About dialog.
- **Sizes to expect:** the video sidecar is 18.5–19.6 MB on x64 and 10.9–12.2 MB on arm64.

### Licence and maintenance

- Every installer contains the LGPL 2.1 licence text and an FFmpeg notice, and the About
  screen credits FFmpeg and links to the source.
- Every release has attached: the exact FFmpeg source tarball, `configure-flags.txt` and the
  build script, copied from the `ffmpeg-<version>-<rev>` release named in `ffmpeg-version.conf`.
- `docs/release.md` covers: the release steps; the secrets inventory by name only; both
  Windows signing routes; the licence checklist; how to withdraw a bad draft or release;
  and the FFmpeg security procedure (watch FFmpeg's security advisories, bump the pin and
  revision, rebuild, release, and tell users in the release notes, since the app has no
  auto-update).
- No certificate, key or password is committed or printed in logs.

## Files to Create / Modify

- Create: `.github/workflows/release.yml`
- Create: `src-tauri/resources/licenses/FFMPEG-LGPL-2.1.txt`, `src-tauri/resources/licenses/THIRD-PARTY-NOTICES.md`
- Create: `scripts/release/smoke-test-package.sh` (installs or mounts a built package and runs `dtk-ffmpeg -version`)
- Create: `docs/release.md`
- Modify: `src-tauri/tauri.conf.json` (`identifier`, `bundle.resources`, `bundle.windows.signCommand`, `bundle.macOS` signing fields, `bundle.targets`, `bundle.linux` package dependencies and `appimage.bundleMediaFramework`, publisher and copyright)
- Modify: `src/app/about-dialog.tsx` (FFmpeg credit, licence text, source link)
- Modify: `README.md` (download and licence section)

## Implementation Steps

1. Add licence resources and wire them into `bundle.resources`. The About dialog already
   shows the credit and licence text (phase 6); point its source link at this release's tarball.
2. Ask the user for the bundle identifier and set it. Do not tag a release without it.
3. Write `release.yml` on `tauri-apps/tauri-action`, pinned by SHA, with the `verify` job,
   the six-target bundling matrix in the `release` environment, and the leak checks.
4. Add a step that copies the FFmpeg source tarball, flags file and build script from the
   FFmpeg release onto the app's draft release.
5. Write `smoke-test-package.sh` and run it for NSIS, DMG, deb, rpm and AppImage.
6. Dry-run the workflow unsigned on a pre-release tag and confirm all artefacts and smoke tests.
7. macOS: the user adds the Developer ID and App Store Connect API secrets to the `release`
   environment. Enable signing and notarization, and verify with `spctl --assess` and
   `stapler validate` in the job. [UNVERIFIED] exact command forms; take them from Apple's
   and Tauri's signing docs.
8. Windows: once the user names the publisher, add the matching signing route (Artifact
   Signing if eligible, otherwise an OV certificate in a cloud HSM) and verify the installer
   and the installed `dtk-ffmpeg.exe` with `signtool verify /pa`. [UNVERIFIED] exact command form.
9. Tag a release candidate, install it on a clean machine of each OS, run one manual split,
   and check audio playback on Linux.
10. Write `docs/release.md` and the README section, then verify each command in them.
11. Give the user the repository settings only the owner can apply: the `release`
    environment's required reviewers, and a tag protection rule for `v*` and `ffmpeg-*`.

## Todo

- [ ] Licence text and notices bundled and shown in the About dialog
- [x] Bundle identifier supplied by the user and set (`com.innovation-labs.desktop-toolkits`, 2026-12-15)
- [ ] Release workflow: secretless `verify` job, approval-gated bundling, step-scoped secrets, pinned actions
- [ ] Leak checks for test code pass on a release build
- [ ] FFmpeg source tarball, flags file and build script attached to the release
- [ ] Package smoke test passes for NSIS, DMG, deb, rpm and AppImage
- [ ] Unsigned dry run produces all six targets' artefacts
- [ ] macOS builds signed, notarized and stapled
- [ ] Windows installer and sidecar signed (blocked until the publisher is decided)
- [ ] Release candidate installed and exercised on a clean machine per OS
- [ ] `docs/release.md` and README written and checked against the workflow
- [ ] Environment reviewers and tag protection handed to the user

## Verification

- The release workflow waits for approval before any bundling job starts, and the draft
  release lists every artefact for six targets.
- `spctl --assess --type execute` accepts the macOS app; `stapler validate` passes on each DMG.
- `signtool verify /pa` passes for the installer and for `dtk-ffmpeg.exe` after install.
- `dpkg -c` on the deb shows `/usr/bin/dtk-ffmpeg` and no `/usr/bin/ffmpeg`; the rpm is
  checked the same way with `rpm -qlp`. [UNVERIFIED] that rpm places the sidecar like the deb.
- Pushing a `v*` tag does not start `ffmpeg-build.yml`.
- Searching the workflow logs for secret names shows only masked values.

## Success Criteria

A version tag, once approved, yields a draft release with a signed Windows installer,
notarized macOS builds and Linux packages for all six targets, each containing a working
sidecar and the FFmpeg licence material.

## Risk Assessment

- **The Windows publisher is undecided.** Signal: no decision when step 8 is reached.
  Response: finish everything else, ship unsigned pre-releases marked as such, keep this
  phase open, and do not announce a public release until Windows signing works.
- **Other signing credentials are not available.** Signal: secrets absent at step 7.
  Response: the same; steps 1 to 6 still complete.
- **Build-time code runs beside the signing credentials.** Tauri signs while bundling, so
  the frontend build and Cargo build scripts run in the step that holds the secrets.
  Mitigations are the approval gate, the lockfile, pinned actions and step-scoped secrets.
  Residual risk: a compromised dependency already in the lockfile. Response if this is not
  acceptable to the user: replan signing as a separate re-signing job, which is more work.
- **AppImage path rewriting breaks the static sidecar.** Signal: the AppImage smoke test
  fails. Response: try the bundler's documented workarounds for one working day; if it still
  fails, stop and ask the user whether to release with deb and rpm only.
- **Runner image choice sets the oldest supported Linux.** `ubuntu-22.04` gives the widest
  reach but is reported to retire in April 2027. Response: start on 22.04 and record the
  minimum glibc in `docs/release.md`; moving to 24.04 is a one-line change.
- **Licence reading is not legal advice.** The compliance steps follow FFmpeg's published
  checklist. The user should have the first public release reviewed if the app is sold.
