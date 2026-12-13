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
- `unit (windows)`, `unit (macos)`, `unit (linux)`: Rust tests and Vitest with coverage.
  Coverage is uploaded as an artifact; there is no threshold.

Shared setup lives in `.github/actions/setup-toolchains/`. Third-party actions are pinned to
commit SHAs, with the release tag in a comment.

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
tests read the path from `MEDIA_CORE_FFMPEG`:

```bash
MEDIA_CORE_FFMPEG=/path/to/ffmpeg cargo test -p media-core
```

Without the variable the integration tests are skipped locally; when `CI` is set they fail
instead, so a missing binary can never pass silently. Any recent full FFmpeg build works for
development (on Windows, `winget install Gyan.FFmpeg`). The app itself only ever uses its bundled
FFmpeg.

Test fixtures live in `crates/media-core/tests/fixtures/`. The MP3 files are generated once by
[`scripts/fixtures/generate-mp3-fixtures.sh`](../scripts/fixtures/generate-mp3-fixtures.sh)
(it needs an FFmpeg with the `libmp3lame` encoder) and committed. `ffmpeg-output/` holds captured
FFmpeg output that the parsers are tested against; re-capture it whenever the pinned FFmpeg
version changes. Hour-long inputs are built inside the tests and never committed.

## The FFmpeg sidecar

The app bundles its own FFmpeg, named `dtk-ffmpeg`, built from source with only the components
the app uses, under the LGPL 2.1 or later. Everything about it lives in `scripts/ffmpeg/`:

| File                     | Purpose                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `ffmpeg-version.conf`    | Pinned FFmpeg version, source URL and SHA256, signing-key fingerprint, build revision, and the repository hosting the binaries |
| `ffmpeg-release-key.asc` | FFmpeg's release signing key, used to verify the source tarball                                                                |
| `configure-flags.txt`    | The `./configure` flags (also published with each release)                                                                     |
| `build-ffmpeg.sh`        | Builds one target: verifies the source, configures, builds, records `build-info`                                               |
| `smoke-test-ffmpeg.sh`   | Checks version, LGPL licence, required components and linked libraries                                                         |
| `fetch-ffmpeg.mjs`       | Installs the sidecar for one target, verified against `checksums.sha256`                                                       |
| `checksums.sha256`       | SHA256 of every published binary                                                                                               |

`.github/workflows/ffmpeg-build.yml` builds all six targets, smoke-tests each on a separate runner
(including `cargo test -p media-core` against it), and publishes them with the source tarball,
flags and build script to the GitHub release `ffmpeg-<version>-<revision>`. It refuses to replace
an existing release: to rebuild, raise `FFMPEG_REVISION`.

Before the first release exists, or offline, you can develop against any local FFmpeg:

```bash
node scripts/ffmpeg/fetch-ffmpeg.mjs --from-file /path/to/ffmpeg
```

This copies the file unverified and is refused in CI; such a binary (often a GPL build) must never
be shipped.

### First-time repository setup

1. Set `FFMPEG_RELEASE_REPOSITORY` in `scripts/ffmpeg/ffmpeg-version.conf` to the repository's
   `owner/name`.
2. Run the "FFmpeg sidecar" workflow (Actions tab, or push a tag `ffmpeg-<version>-<revision>`).
3. Copy the release's `checksums.sha256` into `scripts/ffmpeg/` and commit it. Until then, CI jobs
   that fetch the sidecar fail.

### Upgrading FFmpeg

Download the new tarball and its `.asc`, verify the signature against `ffmpeg-release-key.asc`,
update version, URL and SHA256 in `ffmpeg-version.conf`, reset `FFMPEG_REVISION` to 1, re-capture
the parser fixtures in `crates/media-core/tests/fixtures/ffmpeg-output/`, and run the workflow.
