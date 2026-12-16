# Development

How to set up, build and test Desktop Toolkits locally.

## Prerequisites

| Tool                                   | Version                                     | Notes                                                                                                  |
| -------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Rust (via [rustup](https://rustup.rs)) | pinned in `rust-toolchain.toml`             | rustup installs the pinned toolchain and components on first use. Tauri 2.13 needs Rust 1.92 or newer. |
| Node.js                                | 22.20 or newer                              | CI uses Node 24.                                                                                       |
| pnpm                                   | pinned in `package.json` (`packageManager`) | Enable with `corepack enable`.                                                                         |

Platform packages, from the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/):

- **Windows:** Microsoft C++ Build Tools and the WebView2 runtime (preinstalled on Windows 11).
- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Linux (Debian/Ubuntu):**

  ```bash
  sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
    libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
  ```

## First run

```bash
pnpm install
pnpm ffmpeg:fetch
pnpm tauri dev
```

`pnpm ffmpeg:fetch` downloads the bundled FFmpeg (the sidecar) for your platform into
`src-tauri/binaries/` and verifies its SHA256; the app crate does not build without it. See
[The FFmpeg sidecar](#the-ffmpeg-sidecar). `pnpm tauri dev` starts the Vite dev server on port 1420 and opens the app window. The port is
fixed; if it is taken, stop the process holding it rather than changing the port.

## Commands

| Command                                | What it does                                                 |
| -------------------------------------- | ------------------------------------------------------------ |
| `pnpm tauri dev`                       | Run the app with hot reload                                  |
| `pnpm tauri build --debug --no-bundle` | Build a debug app binary into `target/debug/`                |
| `pnpm lint`                            | ESLint                                                       |
| `pnpm format` / `pnpm format:check`    | Prettier write / check                                       |
| `pnpm typecheck`                       | TypeScript, app and config files                             |
| `pnpm test`                            | Vitest unit and component tests                              |
| `pnpm test:coverage`                   | Vitest with a coverage report in `coverage/` (no thresholds) |
| `pnpm rust:fmt`                        | `cargo fmt --all --check`                                    |
| `pnpm rust:lint`                       | Clippy on the whole workspace, warnings denied               |
| `pnpm rust:test`                       | `cargo test --workspace`                                     |
| `pnpm spec:validate`                   | Validate OpenSpec changes and specs strictly                 |
| `pnpm design:contrast`                 | Check WCAG contrast of the colour tokens in both themes      |
| `pnpm build:e2e`                       | Build the debug app with the embedded WebDriver server       |
| `pnpm test:e2e`                        | Run the end-to-end specs against that build                  |

Clippy denies `unwrap()` and `expect()` outside tests (`Cargo.toml` `[workspace.lints]`,
`clippy.toml`).

## Layout

| Path                       | Contents                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------ |
| `src/`                     | React frontend (TypeScript, Tailwind CSS 4, shadcn/ui)                               |
| `src/components/ui/`       | shadcn/ui components, added with `pnpm dlx shadcn@latest add <name>`                 |
| `src/test/setup.ts`        | Vitest setup: jest-dom matchers, Tauri IPC mock reset                                |
| `src-tauri/`               | Tauri app crate (`desktop-toolkits`)                                                 |
| `crates/media-core/`       | Media library (no Tauri dependency): probe, peaks, silence, split plan and execution |
| `e2e/`                     | End-to-end specs and helpers (WebdriverIO); config in `wdio.conf.ts`                 |
| `Cargo.toml`               | Rust workspace root; build output goes to `target/`                                  |
| `.github/workflows/ci.yml` | CI                                                                                   |
| `plans/`                   | Execution plans                                                                      |
| `openspec/`                | Behaviour specs and change proposals (OpenSpec)                                      |
| `.principles/`             | Coding principles; see `AGENTS.md`                                                   |

The `@/` import alias points at `src/` and is configured in both `tsconfig.json` and
`vite.config.ts`.

## CI

`.github/workflows/ci.yml` runs on pull requests and on pushes to `main`:

- `lint` (Linux): Prettier, ESLint, TypeScript, OpenSpec validation, colour contrast, rustfmt, Clippy.
- `unit (windows)`, `unit (macos)`, `unit (linux)`: Rust tests under `cargo llvm-cov` and Vitest
  with coverage. Both are summarised in a table in the job summary
  ([`scripts/ci/coverage-summary.mjs`](../scripts/ci/coverage-summary.mjs)) and uploaded as an
  artifact. There is no threshold.
- `unit (windows-arm64)`, `unit (linux-arm64)`: the same tests without Rust coverage, which
  `cargo-llvm-cov` does not support on Windows arm64.
- `e2e (windows)`, `e2e (linux)`, `e2e (macos)`: build with `pnpm build:e2e` and run
  `pnpm test:e2e` (under `xvfb-run` on Linux). A failing run uploads `e2e/logs/`.

Required checks for branch protection: `lint`, `unit (windows)`, `unit (macos)`, `unit (linux)`,
`e2e (windows)`, `e2e (linux)`. The arm64 unit jobs and `e2e (macos)` run with
`continue-on-error` and only report.

Shared setup lives in `.github/actions/setup-toolchains/`. Third-party actions are pinned to
commit SHAs, with the release tag in a comment.

## End-to-end tests

The specs in `e2e/specs/` drive the real app with the real bundled FFmpeg, through the WebDriver
server that `tauri-plugin-wdio-webdriver` embeds in the app. Native file and folder dialogs
cannot be driven, so the specs mock `plugin:dialog|open` (files) and the app's own
`pick_output_folder` command (output folders); everything after the dialog is real.
Inputs are copied from `crates/media-core/tests/fixtures/` into a fresh temporary folder per test,
and outputs are checked from Node. The two-hour input is built by the spec, never committed.

```bash
pnpm build:e2e   # after any frontend or Rust change: the frontend is embedded in the binary
pnpm test:e2e
pnpm exec wdio run wdio.conf.ts --spec e2e/specs/splitter-manual.spec.ts   # one spec
```

The test build differs from a release build in three ways, all kept out of release builds:

- the Cargo feature `e2e` adds the two WebDriver crates (`cargo tree -p desktop-toolkits -e normal`
  lists no `wdio` crate);
- `src-tauri/tauri.e2e.conf.json`, passed with `--config`, enables `withGlobalTauri`, adds the
  WebDriver permissions as an inline capability, and builds the frontend with
  `vite build --mode e2e`;
- in that mode `src/main.tsx` loads `@wdio/tauri-plugin` and records content security policy
  violations in `window.cspViolations`, which the specs assert are empty. The test build uses the
  release CSP, so this catches anything the CSP would block in a shipped app.

Notes:

- The service and crates are the 2.0 prereleases (`@wdio/tauri-service@2.0.0-next.2`, crates
  `=2.0.0-next.1`), pinned exactly: the stable 1.5.1 crates require GTK crates that downgrade
  Tauri below 2.13. Move to 2.0 stable when it ships.
- The embedded driver sends clicks to the element it finds, which for the waveform is the
  shadow host, so `clickWaveformAt` in `e2e/helpers/app.ts` dispatches the click on wavesurfer's
  own element instead.
- In WebdriverIO, a bare `*=text` selector matches links only; use `withText` from the helpers.
- The console shows `JSON error: invalid type: null, expected u32` during test runs. Tauri logs
  this when the test plugin posts an IPC message without a callback id; it is harmless and does
  not occur in normal builds.
- The video specs assert media state, never pixels: `e2e/helpers/video.ts` reads the preview's
  `<video>` element, the frames it presents (`requestVideoFrameCallback`) and the frame table from
  the app's own `frame_table` command, and `e2e/helpers/media.ts` probes written files with the
  bundled video sidecar (`MEDIA_CORE_FFMPEG_VIDEO`, or the one in `src-tauri/binaries/`).
- On Linux, `asset://` video plays only through Tauri's GStreamer plugin, which this unbundled
  build does not find by itself. Put `libgsttauriasset.so` in a folder and set `GST_PLUGIN_PATH`
  to it before `pnpm test:e2e`; the Linux job in `.github/workflows/ci.yml` shows the pinned
  download. Without `gstreamer1.0-libav`, H.264 and AAC fall back to still frames, which the specs
  expect in CI.
- Failure screenshots and the WebdriverIO log go to `e2e/logs/` (ignored by Git).
- `pnpm-workspace.yaml` lets `esbuild` run its install script and denies it to `edgedriver` and
  `geckodriver`, browser drivers WebdriverIO pulls in but the embedded server never uses.

## Content security policy

The release CSP (`app.security.csp` in `src-tauri/tauri.conf.json`) allows no inline styles.
Tauri gives each page load a style nonce and stamps it on `<style id="style-nonce">` in
`index.html`; [`src/lib/style-nonce.ts`](../src/lib/style-nonce.ts) reads it and hands it to the
libraries that inject `<style>` elements (wavesurfer through its `cspNonce` option, Radix's scroll
lock through `__webpack_nonce__`). The dev CSP allows inline styles, so a missing nonce shows up
only in the end-to-end tests or a release build.

## Versions at scaffold time

Scaffolded on 2026-12-13 with `create-tauri-app` 4.7.5 (`react-ts` template): Tauri 2.13.1,
React 19, TypeScript 6.0, Vite 8, Tailwind CSS 4.3, shadcn CLI 4.24 (Radix base), Vitest 5.1,
ESLint 10.

## OpenSpec

OpenSpec is a pinned dev dependency, so `pnpm exec openspec <command>` works without a global
install. It sends anonymous telemetry outside CI; set `OPENSPEC_TELEMETRY=0` to turn it off.
The workflow skills it generated live in `.agents/skills/` and `.claude/skills/`.

## Media tests and FFmpeg

`crates/media-core` drives an FFmpeg executable whose path its caller supplies. Its integration
tests, and the app crate's command tests, read the audio engine's path from `MEDIA_CORE_FFMPEG`
and the video engine's from `MEDIA_CORE_FFMPEG_VIDEO`:

```bash
node scripts/ffmpeg/fetch-ffmpeg.mjs   # both sidecars into src-tauri/binaries/, verified
MEDIA_CORE_FFMPEG=src-tauri/binaries/dtk-ffmpeg-<triple> \
MEDIA_CORE_FFMPEG_VIDEO=src-tauri/binaries/dtk-ffmpeg-video-<triple> cargo test --workspace
```

Without a variable the tests that need it are skipped locally; when `CI` is set they fail
instead, so a missing binary can never pass silently. Test against the bundled sidecars: a full
development FFmpeg has components the sidecars lack, so tests can pass with it and fail in CI.
The app itself only ever uses its bundled FFmpeg.

Test fixtures live in `crates/media-core/tests/fixtures/`:

- **MP3 files** are generated once by
  [`scripts/fixtures/generate-mp3-fixtures.sh`](../scripts/fixtures/generate-mp3-fixtures.sh), which
  needs an FFmpeg with `libmp3lame`.
- **Video files** in `video/` are generated once by
  [`scripts/fixtures/generate-video-fixtures.sh`](../scripts/fixtures/generate-video-fixtures.sh).
  It needs a development FFmpeg with `libx264` and an HEVC encoder: they cover codecs the CI
  runners cannot encode, such as H.264 with B-frames, HEVC, MPEG-4 in AVI, AC-3 and MPEG-2. Only
  the files are committed; nothing from that FFmpeg ships.
- **Media for the end-to-end specs** in `video/` (`vp9-opus.webm`, `audio-first.webm`,
  `tagged-cover.flac`) is generated once by
  [`scripts/fixtures/generate-e2e-media-fixtures.sh`](../scripts/fixtures/generate-e2e-media-fixtures.sh)
  with the app's own video sidecar.
- **Other media** is generated inside the tests with the sidecar's own encoders.
- **`ffmpeg-output/`** holds captured FFmpeg output that the parsers are tested against. Capture it
  again whenever the pinned FFmpeg version changes.
- **Hour-long inputs** are built inside the tests and never committed.

## The FFmpeg sidecars

The app bundles two builds of FFmpeg, each built from source with only the components its tools
use, under the LGPL 2.1 or later:

| Sidecar            | Used by                         | Release tag                         |
| ------------------ | ------------------------------- | ----------------------------------- |
| `dtk-ffmpeg`       | MP3 splitter                    | `ffmpeg-<version>-<revision>`       |
| `dtk-ffmpeg-video` | Video splitter, media converter | `ffmpeg-video-<version>-<revision>` |

They are separate because the video build links the system's `libva` on Linux for hardware
encoding. Without that library the video sidecar cannot start, and the MP3 splitter must keep
working. The video sidecar also contains libvpx, SVT-AV1, dav1d, Opus and LAME, built from pinned
sources. Everything about both lives in `scripts/ffmpeg/`:

| File                        | Purpose                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `ffmpeg-version.conf`       | Pinned FFmpeg version, source URL and SHA256, signing-key fingerprint, each sidecar's revision, and the hosting repository |
| `ffmpeg-release-key.asc`    | FFmpeg's release signing key, used to verify the source tarball                                                            |
| `configure-flags.txt`       | The audio sidecar's `./configure` flags                                                                                    |
| `configure-flags-video.txt` | The video sidecar's flags; `build-ffmpeg.sh` adds each system's own encoders                                               |
| `ffmpeg-deps.conf`          | The video sidecar's libraries: version, URL, SHA256, and where each hash came from                                         |
| `build-deps.sh`             | Builds those libraries as static libraries, or downloads and verifies their sources (`--fetch-only`)                       |
| `build-ffmpeg.sh`           | Builds one sidecar for one target: verifies the source, configures, builds, records `build-info`                           |
| `smoke-test-ffmpeg.sh`      | Checks version, licence, components and linked libraries; for video, also encodes and cuts in every container              |
| `fetch-ffmpeg.mjs`          | Installs both sidecars for one target, verified against their checksums                                                    |
| `checksums.sha256`          | SHA256 of every published audio binary                                                                                     |
| `checksums-video.sha256`    | SHA256 of every published video binary                                                                                     |

`.github/workflows/ffmpeg-build.yml` builds one sidecar for all six targets, chosen by the tag
prefix (or the `variant` input of a manual run). It smoke-tests each on a separate runner,
including `cargo test -p media-core` against it and the other sidecar's published release.

- **Publishing:** only a pushed tag publishes. Manual runs build and test only.
- **The libraries:** they are cached between manual runs, but a release always builds them from
  verified sources.
- **What a release carries:** the binaries, the checksums, the flags, the build scripts, and the
  sources of FFmpeg and, for the video sidecar, every library with its licence and patent files.
- **No replacement:** the workflow refuses to replace an existing release. To rebuild, raise the
  sidecar's revision.

To develop offline against any local FFmpeg:

```bash
node scripts/ffmpeg/fetch-ffmpeg.mjs --sidecar video --from-file /path/to/ffmpeg
```

This copies the file unverified and is refused in CI. Such a binary is often a GPL build and must
never be shipped.

### Releasing a sidecar

1. Run the workflow manually with the sidecar's `variant` and fix failures until it is green.
2. Raise the sidecar's revision in `ffmpeg-version.conf` if that tag was used before, commit, and
   push the tag `ffmpeg-<version>-<revision>` or `ffmpeg-video-<version>-<revision>`.
3. Copy the release's `checksums.sha256` to `scripts/ffmpeg/checksums.sha256` (audio) or
   `checksums-video.sha256` (video), and commit it. CI fetches both sidecars, so CI fails until the
   checksums match a published release.

### Upgrading FFmpeg

Download the new tarball and its `.asc` and verify the signature against
`ffmpeg-release-key.asc`. Then:

1. Update the version, URL and SHA256 in `ffmpeg-version.conf`, and reset both revisions to 1.
2. Capture the parser fixtures in `crates/media-core/tests/fixtures/ffmpeg-output/` again.
3. Release both sidecars.

### Security updates

Both sidecars are memory-unsafe C code that reads untrusted files: FFmpeg's demuxers and
decoders, plus dav1d, libvpx, SVT-AV1, Opus and LAME in the video sidecar. Watch these sources for
security fixes:

- FFmpeg's security page (<https://ffmpeg.org/security.html>) and release announcements;
- the releases of libvpx, dav1d, SVT-AV1, Opus and LAME;
- GitHub security advisories for those projects.

A security fix in any of them means a new sidecar revision with the fixed version, and an app
release, within 14 days. Bump a library by updating its version, URL, SHA256 and hash source in
`ffmpeg-deps.conf`, then release the video sidecar. The app's own defences are in
`.principles/security.md`:

- the probed demuxer is forced on every later call;
- each build contains only the components the tools use;
- no output may be the source file.
