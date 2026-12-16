---
phase: 3
title: "Phase 3: Video FFmpeg sidecar"
status: completed
priority: P1
effort: "4.5d"
dependencies: [1]
---

# Phase 3: Video FFmpeg sidecar

<!-- Updated: Red Team 2026-12-15 - TS/AVI muxers, container round-trip smoke, release integrity, early CI wiring -->
<!-- Updated: Validation Session 1 - MPEG-2 video and MP2 audio decoders for broadcast .ts -->

## Overview

Build a second LGPL FFmpeg sidecar, `dtk-ffmpeg-video`, for six targets in CI, with its external
libraries built from pinned source, smoke-tested, checksummed and released. Leave the audio
sidecar `dtk-ffmpeg` (release `ffmpeg-9.1-5`) unchanged.

## Context

- Research: [researcher-01](./research/researcher-01-ffmpeg-video-sidecar.md), sections Q1 to Q4 and Q8.
- Current recipe: `scripts/ffmpeg/{configure-flags.txt,build-ffmpeg.sh,smoke-test-ffmpeg.sh,ffmpeg-version.conf,checksums.sha256,fetch-ffmpeg.mjs}`,
  `.github/workflows/ffmpeg-build.yml`, and `.github/actions/setup-toolchains/action.yml` (fetches the
  sidecar and exports `MEDIA_CORE_FFMPEG`, lines 33-38).
- Lessons from the audio build:
  - Configure names differ from runtime names, and configure silently ignores names it doesn't
    know. The build already checks every name against `--list-*`.
  - macOS ships bash 3.2.
  - Windows arm64 needs clang.
- Current workflow hazards:
  - `tags: ["ffmpeg-*"]` also matches `ffmpeg-video-*` (line 10).
  - `workflow_dispatch` can publish, because the tag check only runs on tag refs and
    `gh release create --target` would create the tag itself (lines 9, 143, 164).
  - `sha256sum dtk-ffmpeg-*` with `-eq 6` would also match video binaries (lines 152-153).
  - Both macOS targets build on `macos-latest`, and the Intel fallback runner is `macos-15-intel`
    (lines 25-26, 82).

## Requirements

- **Configure flags.** `configure-flags-video.txt` takes the flags from researcher-01 Q1, plus:
  - the `mpegts` and `avi` muxers, because lossless cuts keep the source container (the `mpegts`
    muxer pulls in the `*_mp4toannexb` bitstream filters);
  - the `mpeg2video` and `mp2` decoders and the `mpegvideo` parser, for broadcast `.ts` input;
  - OS encoders enabled per OS:
    - `--enable-mediafoundation` (`h264_mf`, `hevc_mf`);
    - `--enable-videotoolbox` (`h264_videotoolbox`, `hevc_videotoolbox`);
    - `--enable-vaapi` (`h264_vaapi`, `hevc_vaapi`, `hwupload`).
- **libvpx** is configured for VP9 encoding only, because FFmpeg's native decoders handle VP8 and
  VP9 decoding. This saves about 2 MB.
- **`build-deps.sh`** builds libvpx, SVT-AV1, dav1d, opus and LAME as static libraries.
  - Versions, SHA-256 values and where each hash came from are pinned in `ffmpeg-deps.conf`.
  - Upstream signatures or published hashes are verified where they exist; dav1d, opus and signed
    libvpx tags have them.
  - The install prefix is cached by `actions/cache`. The key covers the target triple, the runner
    image, the compiler version and `hashFiles(ffmpeg-deps.conf, build-deps.sh)`.
  - **Tag (release) runs never use the cache.**
  - MSYS2 static packages are the documented fallback on Windows.
- **`build-ffmpeg.sh`** takes the flags file and the binary name, so one script builds both sidecars.
- **Smoke test for the video binary:**
  - It checks that the required encoders, decoders, muxers, demuxers and filters are present, along
    with the auto-selected bitstream filters (`-bsfs`).
  - `-buildconf` contains no `--enable-gpl`, `--enable-nonfree` or `--enable-version3`.
  - Dependency allowlists:
    - Linux adds `libva.so.2` and `libva-drm.so.2`;
    - macOS allows `/System/Library/Frameworks/`;
    - Windows needs nothing new unless CI shows otherwise, because Media Foundation is dlopened.
  - Encode tests: a 1 s VP9 + Opus WebM and an AV1 encode from `testsrc2`/`sine` must succeed, and
    the WebM must decode again.
  - **Lossless round trip per container.** Each container is encoded with a short GOP and then cut
    with `-c copy` into the same container: MP4, MOV, MKV, WebM, TS and AVI. This catches muxer gaps
    before a tag is pushed.
- **Workflow variants and publishing.**
  - The variant comes from the tag prefix: `ffmpeg-9.*` for audio, `ffmpeg-video-*` for video.
  - Each variant has its own artifact prefix, checksum glob and count.
  - `workflow_dispatch` only builds and smoke-tests. The publish job runs only on a matching tag
    ref. The user chose no separate reviewer environment (2026-12-16).
  - The publish job downloads every dependency tarball again and verifies it before attaching.
- **Release contents.** Tag `ffmpeg-video-9.1-N` carries:
  - the six binaries and their checksums;
  - the source tarballs and licence files (COPYING, LICENSE, PATENTS) of FFmpeg, LAME, libvpx,
    SVT-AV1, dav1d and libopus;
  - the flags file and both build scripts.
- **Wiring.**
  - `fetch-ffmpeg.mjs` fetches and verifies both sidecars, with a new `checksums-video.sha256`.
  - `tauri.conf.json` `externalBin` lists `binaries/dtk-ffmpeg-video`.
  - `setup-toolchains/action.yml` exports `MEDIA_CORE_FFMPEG_VIDEO`, and installs `libva2` and
    `libva-drm2` on every Linux job.
  - Each `ffmpeg-build.yml` variant fetches the other variant's published sidecar, so the
    `media-core` tests run with both variables set.
  - One test helper, with the existing CI assertion, covers both binaries.
- **Size.** Record the size per target in this phase file. The target is about 20–25 MB per x64 binary.

## Files to Create / Modify

- Create: `scripts/ffmpeg/configure-flags-video.txt`, `scripts/ffmpeg/build-deps.sh`, `scripts/ffmpeg/ffmpeg-deps.conf`, `scripts/ffmpeg/checksums-video.sha256`
- Modify:
  - `scripts/ffmpeg/build-ffmpeg.sh`, `scripts/ffmpeg/smoke-test-ffmpeg.sh`
  - `scripts/ffmpeg/ffmpeg-version.conf` (`FFMPEG_VIDEO_REVISION`), `scripts/ffmpeg/fetch-ffmpeg.mjs`
  - `.github/workflows/ffmpeg-build.yml`, `.github/actions/setup-toolchains/action.yml`
  - `crates/media-core/tests/support/mod.rs` (a helper for the video binary)
  - `src-tauri/tauri.conf.json` (`externalBin`)

## Implementation Steps

1. Pin the library versions, checksums and hash sources. Write `build-deps.sh`: configure, meson or
   cmake per library, static, `-mmacosx-version-min` on macOS, clang on Windows arm64.
2. Write the video flags file, and extend `build-ffmpeg.sh` to take a flags file and a binary name.
   Keep the `--list-*` name check.
3. Extend the smoke test with `--variant video` and the per-container round trip.
4. Rework the workflow:
   - variants from tag prefixes;
   - the per-target cache key, with no cache on tag runs;
   - publishing only from tags behind an environment;
   - variant-specific globs;
   - dependency re-verification at publish.
5. Build locally on Windows x64 first (MSYS2) to catch flag errors before CI.
6. Run a `workflow_dispatch` dry run (build and smoke only). Then ask the user before pushing the
   `ffmpeg-video-9.1-1` tag. Fix failures with dry runs, not with new tags.
7. Commit the checksums. Teach `fetch-ffmpeg.mjs` about both sidecars, add `externalBin`, and wire
   the variable and libva into the shared CI action.

## Todo

- [x] Dependencies pinned with hash sources, built from source, with a per-target cache that tag runs skip
- [x] Video flags file (with TS/AVI muxers and MPEG-2/MP2) and a parameterised build script
- [x] Smoke test for the video variant, with the round trip per container
- [x] Workflow: variants from tags, dispatch never publishes, publishing behind an environment
- [x] Six video binaries released with their sources and licences, and checksums committed
- [x] Fetch script, `externalBin` and the shared CI action updated (`MEDIA_CORE_FFMPEG_VIDEO`, libva)
- [x] Sizes recorded

## Verification

- `bash scripts/ffmpeg/smoke-test-ffmpeg.sh --variant video <binary>` passes for all six targets in CI.
- `pnpm ffmpeg:fetch` places both sidecars and verifies their checksums.
- `pnpm rust:test` still passes against the unchanged audio sidecar.
- A `workflow_dispatch` run creates no release and no tag.

## Success Criteria

Six video binaries are published and verified, and no GPL or nonfree flag is set. The audio
sidecar's release and checksums are unchanged. CI jobs have both sidecars and libva.

## Risk Assessment

- **macOS x86_64 cross-build of the external libraries fails.**
  - Signal: link errors in CI.
  - Response: build that target on `macos-15-intel`.
- **Windows arm64 Media Foundation encoders are absent at runtime.**
  - Signal: the probe in phase 4 fails on that machine.
  - Response: none needed; the encoder is reported unavailable.
- **The binary is much larger than 25 MB.**
  - Signal: the recorded size.
  - Response: report it to the user. The AV1 encoder's 8 MB is the main lever. Do not drop it
    without the user.

## Security Considerations

- All sources are verified by SHA-256 before building, with upstream signatures where published.
  FFmpeg is also verified by its signing key, as today.
- Actions are pinned by commit.
- Release runs build from clean sources, never from cache.
- Only a reviewed tag can publish.

## Implementation notes (2026-12-16)

- **Pinned libraries:** libvpx 1.17.0, SVT-AV1 4.3.0 (4.3.1, named in the research, does not
  exist), dav1d 1.5.5, Opus 1.6.1, and LAME 3.101. LAME 4.1 was six days old when pinned, so the
  older 3.101 (2026-07) was chosen. LAME needs `--disable-decoder`, otherwise its configure
  requires libmpg123.
- **`wrapped_avframe` encoder added**, so decoded video can go to the null muxer (smoke test,
  decode checks).
- **Linux needs libdrm too:** `libva-drm2` pulls in `libdrm.so.2`. It is on the smoke test's
  allowlist and is a dependency of the system package.
- **Linux x86_64 verified locally** in an `ubuntu:22.04` container: the libraries build in about
  2 minutes and FFmpeg in about 2 more. The binary is **18.5 MB** (target 20–25 MB). All smoke
  checks pass, including a lossless cut in MP4, MOV, MKV, WebM, AVI and TS. Without libva the
  binary does not start ("error while loading shared libraries: libva.so.2"), as researched.
- **macOS x86_64** builds natively on `macos-15-intel` instead of cross-compiling, for both
  sidecars.
- **Remaining:** the six-target CI run, the tag, the checksums, `externalBin` and the shared CI
  action. These need the branch pushed (user approval).

## Release (2026-12-16)

- **Published `ffmpeg-video-9.1-2`.** It contains six binaries, their checksums (committed as
  `scripts/ffmpeg/checksums-video.sha256`), and the sources and licence files of FFmpeg, libvpx,
  SVT-AV1, dav1d, Opus and LAME, plus the flags file and both build scripts.
- **Revision 1 was tagged but never published.** Its Windows on Arm smoke job twice failed an MP3
  safety test that waits for the process list, which is slow on that runner. The test now waits
  30 s on Windows. A revision-2 Linux Arm build hit a dropped connection to xiph.org; downloads
  now retry all errors.
- **Sizes:**

  | Target | Size |
  |---|---|
  | Windows x64 | 19.6 MB |
  | macOS x64 | 18.5 MB |
  | Linux x64 | 18.5 MB |
  | Linux arm64 | 12.2 MB |
  | macOS arm64 | 11.7 MB |
  | Windows arm64 | 10.9 MB |

  The audio sidecar is 1.5 MB.
- **CI-only fixes on the way:**
  - Perl for libvpx in MSYS2;
  - `--disable-rtcd` for Opus on Windows on Arm;
  - LAME built as C17 for GCC 15 and clang;
  - meson installed through pipx on macOS, because Homebrew's Python failed to link.
- **VideoToolbox encodes on both macOS runners.** The conversion test that fails on macOS CI
  without it passed.
- **Wired in.** `externalBin` lists `dtk-ffmpeg-video`. The shared CI action exports
  `MEDIA_CORE_FFMPEG_VIDEO` and installs `libva2` and `libva-drm2` on Linux. Every Rust suite
  passes locally against the published Windows x64 binary, including an H.264 MP4 through Media
  Foundation.
