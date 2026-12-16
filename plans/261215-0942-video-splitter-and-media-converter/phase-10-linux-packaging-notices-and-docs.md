---
phase: 10
title: "Phase 10: Notices, docs and release hand-off"
status: completed
priority: P2
effort: "1.5d"
dependencies: [3, 9]
---

# Phase 10: Notices, docs and release hand-off

<!-- Updated: Red Team 2026-12-15 - packaging moved to the first plan's phase 9 (single owner), licences in the existing folder, video source link, AppImage allowlist, dependency security policy -->

## Overview

Ship the licence notices for the video sidecar's libraries and document the second engine and its
media rules. Hand the Linux packaging requirements to the first plan's phase 9, which owns
`bundle.*` and the release workflow.

## Context

- Research: [researcher-02](./research/researcher-02-video-preview-webview.md) Q7 and
  [researcher-01](./research/researcher-01-ffmpeg-video-sidecar.md) Q2–Q3.
- **Licence files.** The texts live in `src-tauri/resources/licenses/` (for example
  `lgpl-2.1.txt`). `src/app/third-party.ts:3-13` imports them, together with `ffmpeg-version.conf`,
  and the About dialog (`src/app/about-dialog.tsx:12,53-72`) shows one FFmpeg paragraph and one
  source link.
- **Packaging belongs to the first plan.** Its phase 9 already owns `bundle.linux`,
  `bundle.resources`, `appimage.bundleMediaFramework` and the package smoke test for deb, rpm and
  AppImage (`phase-09-signing-and-release.md:61-62, 84, 97`). To keep a single owner, this phase
  only writes the video requirements into that phase.

## Requirements

- **Licence notices.**
  - Add the licence and patent texts of libvpx, SVT-AV1, dav1d, libopus and LAME under
    `src-tauri/resources/licenses/`.
  - Extend `third-party.ts` to list each library with its licence. Build the video sidecar's source
    link from `FFMPEG_VIDEO_REVISION`, pointing at the `ffmpeg-video-9.1-N` release, so each sidecar
    links to its own source.
  - The About dialog shows both sidecars, with a test checking each entry and both source URLs.
- **Requirements handed to the first plan's phase 9.** Record these there, with a marker:
  - deb: `depends` `libva2`, `libva-drm2`, `gstreamer1.0-plugins-good`; `recommends`
    `gstreamer1.0-libav`, `gstreamer1.0-gl`.
  - rpm: `depends` `libva`, `gstreamer1-plugins-good`; `recommends` `gstreamer1-plugin-libav`.
  - AppImage:
    - Turn on `bundleMediaFramework`. This also fixes MP3 playback in today's AppImage.
    - The package smoke test uses an **allowlist**: the plugin set from `dpkg -L` of the GStreamer
      base, good and gl packages, plus `libgsttauriasset.so`. Anything else fails the build, and so
      does any `libva*`.
    - On a host without libva, the video tools show the phase 6 reason.
  - Both sidecars are signed and notarised. The bundler signs every `externalBin`.
  - The GStreamer base and good licences go into the AppImage notices.
- **Docs.**
  - `docs/development.md`: the video sidecar, the fixtures, `MEDIA_CORE_FFMPEG_VIDEO`, and the Linux
    `GST_PLUGIN_PATH` step for local E2E.
  - `docs/architecture.md`:
    - the two engines;
    - the asset protocol and the scope note for the Linux plugin;
    - the single time reference;
    - the forced demuxer, with the build as the allowlist;
    - the patent posture (not legal advice).
  - `docs/development.md`, section "The FFmpeg sidecar" (there is no `docs/release.md` yet; the
    first plan's phase 9 creates it): a **dependency security policy**. It names which advisories to watch (FFmpeg security page,
    libvpx, dav1d, SVT-AV1, opus and LAME releases, GitHub advisories). A security fix in a bundled
    library means a new `ffmpeg-video` revision and an app release within 14 days.
  - `README.md`: the tool list. `AGENTS.md`: command rows, if any changed.
- **Sizes.** Record the installer size before and after for each OS from CI artefacts or local builds.

## Files to Create / Modify

- Create: licence texts in `src-tauri/resources/licenses/`
- Modify:
  - `src/app/third-party.ts`, `src/app/about-dialog.tsx` and their tests
  - `docs/development.md`, `docs/architecture.md`
  - `README.md`, `AGENTS.md`
  - `plans/261213-1327-desktop-toolkit-mp3-splitter/phase-09-signing-and-release.md`

## Implementation Steps

1. Add the licence texts and the third-party entries, with tests.
2. Write the packaging requirements into the first plan's phase 9.
3. Update the docs. Verify each claim against the source and the workflows.
4. Record the sizes.

## Todo

- [x] Licence texts in the existing folder; About lists both sidecars with their own source links
- [x] Packaging requirements written into the first plan's phase 9
- [x] Docs, including the dependency security policy
- [x] Sizes recorded (Windows measured; macOS and Linux installers come with the first plan's release phase)

## Verification

- `pnpm test` covers the About list and both source URLs.
- Each docs claim is checked against code or a workflow line.

## Success Criteria

- Every bundled library's notice ships, and each sidecar links to its exact source.
- The first plan's release phase carries every video packaging requirement.
- The docs match the code.

## Risk Assessment

- **The first plan's phase 9 cannot keep libva out of the AppImage.** That phase owns the response:
  remove libva from the AppDir before the image is packed, or mark the AppImage's video tools as
  needing the system libva and tell the user.

## Implementation notes (2026-12-16)

- **Licence texts** for libvpx (with patents), SVT-AV1 (with the AOM patent licence), dav1d, Opus
  and LAME (LGPL 2.0) come from the `ffmpeg-video-9.1-2` release and live in
  `src-tauri/resources/licenses/`. The About dialog embeds them, as it already did the LGPL 2.1
  text.
- **Source links:** each engine links to its GitHub release page, which holds the exact sources.
  The opener capability now allows only `https://github.com/<repo>/releases/tag/*`; the
  `ffmpeg.org` entry was dropped because nothing opens it any more.
- **Docs:** `docs/development.md` covers both sidecars, release and upgrade steps, the video
  fixtures, and the security policy (14 days from a fix in FFmpeg or a library to a new sidecar
  revision and app release). `docs/architecture.md` gained "Video splitting and conversion". The
  README lists the three tools. The Linux `GST_PLUGIN_PATH` step for local E2E is phase 9's,
  in the E2E section.
- **Installer sizes (Windows x64):** NSIS grew from 2.62 MiB to 8.44 MiB, and MSI from 3.49 MiB to
  11.25 MiB, with both sidecars bundled. This machine has no macOS or Linux, and CI builds no
  installers, so those sizes come with the first plan's release phase. The video sidecar itself is
  18.5–19.6 MB on x64 and 10.9–12.2 MB on arm64.
