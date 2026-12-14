---
phase: 4
title: "Phase 4: FFmpeg sidecar provisioning"
status: in-progress
priority: P1
effort: "4d"
dependencies: [1]
---

# Phase 4: FFmpeg sidecar provisioning

## Overview

Produce a pinned, minimal, LGPL 2.1+ FFmpeg executable for all six release targets, make it
fetchable with checksum verification, register it as the Tauri sidecar `dtk-ffmpeg`, and
make every CI job that compiles the app fetch it.

<!-- Updated: Validation Session 1 - build all targets in CI, six targets, GitHub public hosting -->
<!-- Updated: Red Team 2026-12-13 - CI fetch wiring, provenance, portability checks, immutable releases, no prebuilt fallback -->

## Context

- Research: [researcher-01](./research/researcher-01-ffmpeg-sidecar-distribution.md), sections A, B4, B6.
- The user chose one minimal build recipe for every target over third-party prebuilt
  binaries, and a public GitHub repository, so binaries are hosted on GitHub Releases and
  downloaded without a token.
- The sidecar must not be named `ffmpeg`: the deb package installs sidecars into `/usr/bin`,
  where that name would likely clash with the distribution's own package. [UNVERIFIED]
  inferred from the install path; phase 9 checks it with `dpkg -c`.
- `tauri-build` copies each `externalBin` at compile time, so once the sidecar is registered
  every `cargo` command on the app crate needs the binary present.

## Requirements

- Targets: `x86_64-pc-windows-msvc`, `aarch64-pc-windows-msvc`, `aarch64-apple-darwin`,
  `x86_64-apple-darwin`, `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`.
- `scripts/ffmpeg/ffmpeg-version.conf` is the single source for the FFmpeg version, the source
  URL, the source SHA256 and the build revision. The release tag `ffmpeg-<version>-<rev>`,
  the fetch script and the release workflow all read it.
- The source tarball is verified against FFmpeg's published release signature, using a key
  fingerprint committed in the repository, before its SHA256 is recorded. FFmpeg's download
  page documents the release key and an `.asc` file per tarball. Verify with `gpg`; stricter
  OpenPGP verifiers are reported to reject the key's SHA-1 self-signatures.
- Configure flags are the audio-only set from research section A1 plus the `framecrc` and `nut`
  muxers and the `nut` demuxer, which phase 5's engine uses, kept in one file that is also
  shipped for licence compliance. No `--enable-gpl`, `--enable-nonfree` or
  `--enable-version3`. The `image2` demuxer is left out unless phase 5's cover-art test
  proves it is needed.
- Binaries are fully static with respect to their toolchain: no MinGW runtime DLLs on
  Windows, and on Linux a glibc requirement no newer than the oldest runner image used to
  build the app. The macOS deployment target is read from `bundle.macOS.minimumSystemVersion`
  in `tauri.conf.json`, not copied.
- Each build records its toolchain versions in a `build-info.txt` published with the binary.
- Every binary passes a smoke test on a clean runner that is not the build environment:
  `-version` shows the pinned version and a configuration line without GPL or version3
  flags, `-L` shows the LGPL licence, `-muxers`, `-demuxers` and `-filters` list `mp3`, `nut`,
  `framecrc`, `segment`, `ffmetadata`, `s16le` and `silencedetect`, a dependency listing shows only
  operating-system libraries, and `cargo test -p media-core` passes against the binary.
- A published FFmpeg release is immutable. The workflow fails if the tag's release already
  exists; a rebuild always uses a new revision.
- Developers and CI obtain the binary through one fetch script that verifies a SHA256.
- Binaries are never committed to the repository.
- Third-party actions in the workflow are pinned to commit SHAs.

## Files to Create / Modify

- Create: `scripts/ffmpeg/ffmpeg-version.conf`, `scripts/ffmpeg/ffmpeg-release-key.asc`
- Create: `scripts/ffmpeg/configure-flags.txt`
- Create: `scripts/ffmpeg/build-ffmpeg.sh` (takes a target triple; runs on Linux, macOS and MSYS2)
- Create: `scripts/ffmpeg/smoke-test-ffmpeg.sh`
- Create: `scripts/ffmpeg/fetch-ffmpeg.mjs` (downloads one target's binary, verifies SHA256, writes `src-tauri/binaries/dtk-ffmpeg-<triple>[.exe]`)
- Create: `scripts/ffmpeg/checksums.sha256` (committed; one line per published binary)
- Create: `.github/workflows/ffmpeg-build.yml` (manual, or on tags matching `ffmpeg-*`)
- Modify: `src-tauri/tauri.conf.json` (`bundle.externalBin: ["binaries/dtk-ffmpeg"]`)
- Modify: `.gitignore` (`src-tauri/binaries/`)
- Modify: `package.json` (script `ffmpeg:fetch`)
- Modify: `.github/workflows/ci.yml` (run `ffmpeg:fetch` before any `cargo` step in the `lint` and `unit` jobs)
- Modify: `docs/development.md` (fetching the sidecar; how to bump the FFmpeg version)

## Implementation Steps

1. Pin the current stable FFmpeg release in `ffmpeg-version.conf` with revision 1, commit the
   release key, and write the signature and SHA256 verification.
2. Write `build-ffmpeg.sh`: download, verify, configure with `configure-flags.txt`, build
   statically, strip, emit `dtk-ffmpeg-<triple>[.exe]` and `build-info.txt`.
   - Linux x64 and arm64: build on the oldest supported runner image or in a container with
     an equally old glibc.
   - macOS arm64 natively; macOS x64 cross-compiled on the arm64 runner. [UNVERIFIED] exact
     cross flags; confirm against FFmpeg's `configure --help`.
   - Windows x64 with MSYS2 MinGW; Windows arm64 with an llvm-mingw cross toolchain.
     [UNVERIFIED] toolchain choice for arm64; this is the least certain target.
3. Write `smoke-test-ffmpeg.sh`, including the dependency listing per platform.
4. Write `ffmpeg-build.yml`: one build job per target, then one smoke job per target on a
   clean runner that downloads the artefact, then a publish job that creates the release
   with binaries, checksums, the exact source tarball, `configure-flags.txt`, the build
   script and each `build-info.txt`. The publish job refuses to run if the release exists.
5. Run the workflow, then commit the resulting `checksums.sha256`.
6. Write `fetch-ffmpeg.mjs`. It resolves the host triple with `rustc --print host-tuple`,
   accepts `--target <triple>`, skips the download when a file with a matching checksum is
   already present, and fails loudly on mismatch.
7. In one commit: add `externalBin`, the ignore rule, the `ffmpeg:fetch` script and the CI
   fetch steps. Registering the sidecar and wiring CI must land together, or CI breaks.
8. Confirm `pnpm tauri build --debug` on the host places `dtk-ffmpeg[.exe]` next to the app executable.

## Todo

- [x] Version, revision, source checksum and release key committed; signature verified in the build script (verified by hand with the same gpg check)
- [x] Build script produces a static binary for each of the six targets (release `ffmpeg-9.1-5`)
- [x] Clean-runner smoke test passes for each target, including the dependency listing and `cargo test -p media-core` against the binary
- [x] Release `ffmpeg-<version>-<rev>` holds binaries, checksums, source tarball, flags file, build script and build info (`ffmpeg-9.1-5`; checksums committed)
- [ ] Workflow refuses to overwrite an existing release (the check is in the publish job; not yet exercised)
- [x] Fetch script verifies checksums and rejects a tampered file (tested by corrupting one byte)
- [ ] `externalBin` registered and CI fetch steps added in the same commit; `lint` and `unit` jobs green (checksums committed; green waits for the first CI run on the pull request)
- [x] Binary size per target recorded in this phase file (see notes)

## Verification

- `bash scripts/ffmpeg/smoke-test-ffmpeg.sh src-tauri/binaries/dtk-ffmpeg-<triple>` exits 0.
- `node scripts/ffmpeg/fetch-ffmpeg.mjs` on a clean checkout produces the binary, and exits
  non-zero when a checksum line is altered.
- Re-running `ffmpeg-build.yml` for an existing tag fails at the publish job.
- `git status` shows no binary under `src-tauri/binaries/`.
- The `lint` and `unit` jobs in `ci.yml` pass on the commit that registers the sidecar.

## Success Criteria

Each of the six targets has a published, checksummed, smoke-tested `dtk-ffmpeg` binary built
from a signature-verified source tarball, a clean checkout can fetch it with one command,
and CI stays green after the sidecar is registered.

## Risk Assessment

- **A target cannot be built.** Windows arm64 and macOS x64 are the most likely. Signal: a
  target's build or clean-runner smoke test still fails after two working days. Response:
  stop and ask the user whether to drop that target from the first release or keep working;
  no third-party prebuilt is substituted, because that would change the licence terms and
  the fixtures' FFmpeg version.
- **A stripped component turns out to be required** (for example cover-art handling). Signal: a
  phase 5 integration test fails with an "unknown" muxer, demuxer, parser or filter error.
  Response: add the component to `configure-flags.txt`, raise the revision, rebuild.
- **The hosted repository does not exist yet.** The workflow and the fetch script need it.
  Signal: no GitHub remote when this phase starts. Response: ask the user to create the
  public repository; until then, phase 5 can proceed against a locally installed FFmpeg
  through `MEDIA_CORE_FFMPEG`, and step 7 of this phase waits.
- **Native arm64 runners are unavailable or unreliable.** GitHub lists `windows-11-arm` and
  `ubuntu-22.04-arm` for public repositories. Signal: the smoke job cannot get such a runner.
  Response: smoke-test those two binaries under emulation and record that limit in
  `docs/development.md`.

## Implementation notes (2026-12-13)

- FFmpeg 9.1 pinned. Its tarball signature was verified in an isolated keyring: `VALIDSIG` by the
  release key FCF9 86EA 15E6 E293 A564 4F10 B432 2F04 D676 58D8 (signed 2026-11-20). The download
  page also lists an EdDSA key; it signs git tags, not tarballs.
- The pin file is `ffmpeg-version.conf`: a dotenv-style name is treated as a secrets file by
  tooling and scanners, and this file holds none.
- Components added for phase 5's engine: `framecrc`, `nut` and `segment` muxers, `nut` demuxer.
- The smoke test fails when its library-inspection tool is missing, instead of passing vacuously.
- All workflows pass actionlint 1.7.12. `macos-15-intel` (smoke for `x86_64-apple-darwin`) is
  [UNVERIFIED] as a runner label.
- Registering the sidecar made the app crate require it at build time (confirmed: the build fails
  without it), so the `lint` and `unit` jobs fetch it through the shared setup action.

## First release notes

Release `ffmpeg-9.1-5` is the first that passed every build and smoke job. Revisions 1 to 4 were
tagged but never published; each failed run found a real problem:

1. macOS `/bin/bash` 3.2 has no `mapfile` and no `sha256sum`; MSYS2 cannot `mkdir -m 700`.
2. MSYS2's CLANGARM64 environment has no gcc (configure needs `--cc=clang`); its `uname` is
   `CLANGARM64_NT`, and GNU objdump may not read arm64 executables (the smoke test now prefers
   `llvm-objdump`).
3. configure ignores unknown component names silently: the raw PCM muxer is `pcm_s16le` to
   configure and `s16le` at run time. The build script now rejects unknown names.
4. Cover art needs the JPEG and PNG decoders (the mp3 muxer needs the picture's size), so zlib
   is linked: statically on Windows, the system library on Linux and macOS. The process check
   in the safety test never matched `dtk-ffmpeg` on Windows.

Binary sizes (stripped): x86_64-unknown-linux-gnu 1,538,576 B; aarch64-unknown-linux-gnu
1,485,224 B; x86_64-apple-darwin 1,443,496 B; aarch64-apple-darwin 1,327,704 B;
x86_64-pc-windows-msvc 1,514,496 B; aarch64-pc-windows-msvc 1,289,216 B.

With the released Windows x64 binary, the whole Rust workspace and all 14 end-to-end tests pass
locally; the two-hour file opens in 0.7 s, draws its waveform in 4.2 s and splits into 20 parts in
2.5 s (debug app build).
