# Research 02: Testing, Frontend Specifics, OpenSpec

Date: 2026-12-13. Sources are primary (package READMEs, repo docs at tagged versions, source code, registry metadata, release notes). Registry versions were read with `npm view` / crates.io API on 2026-12-13. Anything not confirmed is marked `[UNVERIFIED]`.

## Executive summary

1. **E2E: pin `@wdio/tauri-service@1.5.1` with WebdriverIO v9, not v10.** Its peer dependency is `webdriverio ^9.0.0`, while `@wdio/cli` latest is 10.2.0. WebdriverIO v10 support exists only in `2.0.0-next.2` (peer `^9.33.0 || ^10.2.0`). The docs on the repo's `main` branch describe the 2.x prerelease (crates `"2"`), so follow the docs tagged `wdio-tauri-service@v1.5.1` (crates `"1"`).
2. **E2E: use the default `embedded` provider on all three OSes, and test a debug build.** It needs two Rust plugins (`tauri-plugin-wdio`, `tauri-plugin-wdio-webdriver`), the JS import `@wdio/tauri-plugin`, and `withGlobalTauri: true`. The WebDriver plugin is gated on `debug_assertions`, so build with `tauri build --debug`.
3. **macOS E2E works but is the least stable leg.** The macOS 26.4 runner image broke it in July 2026 (issue closed 2026-08-02), and one hardening issue (#1075) is still open. Allow macOS E2E to fail at first.
4. **Native dialogs and OS drag-drop can't be driven by WebDriver.** Mock `plugin:dialog|open` / `plugin:dialog|save` with `browser.tauri.mock()`, and route drop and dialog results through one app-level "open path" function that tests can call.
5. **Typed IPC: `tauri-specta` is still release-candidate quality** (`2.0.0-rc.30`, 2026-12-09). It now requires Tauri ≥ 2.13 for command discovery. It is usable, but pin the exact version (`=`).
6. **Audio: use wavesurfer `load(url, peaks, duration)` with an `asset://` URL.** With precomputed peaks, wavesurfer never fetches or decodes the file. The asset protocol serves HTTP 206 ranges. On Linux, Tauri 2.13 (2026-12-07) added a GStreamer plugin that plays `asset://` media, and MP3 decoding needs `gst-plugins-good` (mpg123).
7. **OpenSpec 2.x installs skills only, never writes root `AGENTS.md`/`CLAUDE.md`, and only owns `openspec/` plus skill folders.** Since 2.1.0, `init` installs skills globally by default, so a public repo should use `openspec init --scope project --tools claude`.

---

## A. End-to-end testing

### A1. `@wdio/tauri-service` setup for Tauri 2

**Versions (npm/crates.io, 2026-12-13)**
- `@wdio/tauri-service` latest is `1.5.1` (2026-10-24); the `next` tag is `2.0.0-next.2` (2026-12-10).
- `@wdio/tauri-plugin` is `1.5.1`.
- The crates `tauri-plugin-wdio` and `tauri-plugin-wdio-webdriver` are at `1.5.1` (stable) and `2.0.0-next.1`.
- Peer dependencies of 1.5.1: `webdriverio ^9.0.0`.
- `@wdio/tauri-plugin@1.5.1` has a pinned *dependency* on `@tauri-apps/api 2.12.1` and `@tauri-apps/plugin-log 2.10.1`. The 2.x docs instead say the plugin "uses your app's `@tauri-apps/api` (2.10 or later)". With 1.5.1 and an app on `@tauri-apps/api` 2.13.0, expect two copies in the lockfile.

**Required pieces (docs at tag v1.5.1)**
1. Rust dependencies, with the WebDriver server debug-only (plugin-setup.md at v1.5.1):
   ```toml
   [dependencies]
   tauri-plugin-wdio = "1"

   [target.'cfg(debug_assertions)'.dependencies]
   tauri-plugin-wdio-webdriver = "1"
   ```
   ```rust
   let builder = tauri::Builder::default().plugin(tauri_plugin_wdio::init());
   #[cfg(debug_assertions)]
   let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
   ```
   The 1.5.1 docs say `tauri-plugin-wdio` is "test-only" and show gating it with `#[cfg(debug_assertions)]` or a `wdio` cargo feature. The `main` docs note that the server "starts its WebDriver server only when the app is launched with `TAURI_WEBDRIVER_PORT` set", and the service sets that variable. The default embedded port is `4445`.
2. Capabilities: `"core:default"`, `"core:window:default"`, `"wdio:default"`, `"wdio-webdriver:default"`.
3. `src-tauri/tauri.conf.json`: `"app": { "withGlobalTauri": true }`.
4. Frontend entry point: `import '@wdio/tauri-plugin';`. Mocking works by intercepting `invoke` on the JS side (`window.__wdio_mocks__`), so it needs no extra permissions.

**Locating the binary.** Set `tauri:options.application` (capability level) or `appBinaryPath` (service level); the capability value wins. The path is either absolute or relative to the wdio config. On macOS it can be a `.app` bundle. The binary is `src-tauri/target/<profile>/<cargo-name>`, with `.exe` on Windows.

**Debug or release.** Use a **debug build made by the Tauri CLI**: `pnpm tauri build --debug`.
- The 1.5.1 quick-start examples point at `target/release`, but the same docs gate the embedded server on `debug_assertions`, so a release binary never starts it. The `main` docs fixed this: "Test a debug build … a release build can't start a session with the default `embedded` provider."
- Use the CLI, not bare `cargo build`. The CLI adds the `tauri/custom-protocol` feature on build (`crates/tauri-cli/src/interface/rust.rs`), which embeds the frontend. A plain `cargo build` debug binary loads `devUrl` instead.

**Minimal config** (adapted from the v1.5.1 and `main` quick-start; only the path is project-specific):
```ts
// wdio.conf.ts  (WebdriverIO v9 with @wdio/tauri-service 1.5.1)
export const config = {
  runner: 'local',
  specs: ['./e2e/specs/**/*.spec.ts'],
  maxInstances: 1,
  services: ['@wdio/tauri-service'],          // driverProvider defaults to 'embedded'
  capabilities: [{
    browserName: 'tauri',
    'tauri:options': { application: './src-tauri/target/debug/<app-name>' }, // .exe on Windows
  }],
  logLevel: 'info',
  waitforTimeout: 10000,
  connectionRetryTimeout: 90000,
  connectionRetryCount: 3,
  framework: 'mocha',
  mochaOpts: { ui: 'bdd', timeout: 60000 },
};
```
The embedded provider's startup timeout defaults to `60000` ms. The docs explain that "the embedded WebDriver server takes longer to come up, especially on Windows CI".

Sources:
- https://github.com/webdriverio/desktop-mobile/tree/wdio-tauri-service%40v1.5.1/packages/tauri-service/docs (quick-start.md, plugin-setup.md, configuration.md)
- https://github.com/webdriverio/desktop-mobile/blob/main/packages/tauri-service/docs/quick-start.md
- npm and crates.io registry metadata.

### A2. Per-OS CI requirements and known issues

| OS | Embedded provider needs | Known issues (open unless noted) |
|---|---|---|
| Windows | Nothing extra. msedgedriver is used **only** by the `external` provider, and the service downloads a matching version itself (`autoDownloadEdgeDriver: true`, cached in `%TEMP%\msedgedriver\<major>\`). | #612: keys synthesized on WebView2 arrive with `isTrusted:false`, so Escape does not close a modal `<dialog>`. Fix PR #620 is open. #1109: `tauri.execute` times out on a window that was closed and reopened under the same label. |
| Linux | Tauri build deps plus a display. Example CI apt line from the docs: `libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev xvfb`. `webkit2gtk-driver` is only for `external`/`crabnebula`. **On WebdriverIO v9, wrap the run: `xvfb-run -a pnpm test:e2e`.** v10 starts Xvfb or Weston itself. | #1025: Execute Async Script ignores the current frame (fix PR #1240 is open). It doesn't matter for an app without iframes. |
| macOS | Embedded provider only; `external` is not available on macOS. | #540 (closed 2026-08-02): the macOS 26.4 runner image froze embedded evals because WebKit suspended the WebContent process of the occluded CI app. The fix direction was disabling App Nap and keeping the window on screen. #1075 (open, 2026-11-10): DirectEval may re-run a non-idempotent script up to 3 times after the "Completion handler … no longer reachable" error. PR #796 (merged 2026-10-25) moved macOS async scripts to a polling path. #892: element screenshots return the whole page. |

**macOS maturity.** The embedded WebDriver crate first appeared on 2026-08-02 (`1.3.0-next.0`), so it is about four months old. It is the only free macOS option. Expect intermittent failures that depend on the runner image. Mark the macOS E2E job `continue-on-error` until it has a stable record.

Sources:
- https://github.com/webdriverio/desktop-mobile/issues/540
- https://github.com/webdriverio/desktop-mobile/issues/1075
- https://github.com/webdriverio/desktop-mobile/issues/612
- https://github.com/webdriverio/desktop-mobile/issues/1025
- https://github.com/webdriverio/desktop-mobile/blob/main/packages/tauri-service/docs/edge-webdriver-windows.md
- quick-start.md "Linux Without a Display".

### A3. File dialogs and drag-and-drop in E2E

- **Dialogs: mock the plugin command.** `@tauri-apps/plugin-dialog` (2.9.0) calls `invoke('plugin:dialog|open', { options })` and `invoke('plugin:dialog|save', { options })` (guest-js/index.ts). `browser.tauri.mock()` intercepts every `invoke` in the window, including plugin commands; the docs' own example is `'plugin:event|*'`. So the pattern is:
  ```ts
  const open = await browser.tauri.mock('plugin:dialog|open');
  await open.mockReturnValue('/abs/path/to/fixtures/sample.mp3');
  ```
  Then click the app's "Open" button and let the real Rust commands process the real fixture file. Reset mocks in `beforeEach` with `browser.tauri.restoreAllMocks('plugin:dialog|*')`.
- **Drag-and-drop.** OS file drops reach the frontend as Tauri events (`tauri://drag-drop` and related events, `{ paths, position }`) via `getCurrentWebview().onDragDropEvent`. `dragDropEnabled` defaults to `true` (config.rs). WebDriver cannot produce an OS drag.
  - Recommended: have the drop handler and the dialog handler call one function such as `openAudioPath(path)`, and cover the drop wiring with a Vitest test using `mockIPC(..., { shouldMockEvents: true })`.
  - Possible but untested: emit the event from a test with `browser.tauri.execute(({ event }) => event.emit('tauri://drag-drop', { paths:[...], position:{x:0,y:0} }))`. `[UNVERIFIED]` whether a JS `emit` reaches a webview-targeted listener for this reserved event.
- **Test-only injection path.** No official guidance was found beyond mocking. A `window.__E2E_OPEN__` hook is unnecessary when `mock()` covers dialogs.

Sources:
- https://github.com/webdriverio/desktop-mobile/blob/main/packages/tauri-service/docs/api-reference.md (mock and targets)
- https://github.com/tauri-apps/plugins-workspace/blob/v2/plugins/dialog/guest-js/index.ts
- https://github.com/tauri-apps/tauri/blob/dev/packages/api/src/webview.ts

---

## B. Unit and integration testing

### B4. Mocking Tauri IPC in Vitest

The current API in `@tauri-apps/api/mocks` (2.13.0) is `mockIPC(cb, options?)`, `mockWindows(current, ...others)`, `mockConvertFileSrc(osName)` and `clearMocks()` (mocks.ts).
- **Events.** `mockIPC(() => {}, { shouldMockEvents: true })` makes `listen`/`emit` work locally (since 2.7.0). `emitTo` and `emit_filter` "are **not** supported yet".
- **Windows.** `mockWindows` only fakes window labels. To fake window properties, also handle calls like `plugin:window|get_all_windows` in `mockIPC`.
- **Caveats.**
  - Call `clearMocks()` in `afterEach`.
  - `mockIPC` generates callback IDs with `window.crypto.getRandomValues`. The official example adds a WebCrypto polyfill for jsdom ("jsdom doesn't come with a WebCrypto implementation") using `randomFillSync`. `[UNVERIFIED]` whether current jsdom/happy-dom on Node 22+ still need it; Node exposes `globalThis.crypto`, so try without the polyfill first.
  - Spying works with `vi.spyOn(window.__TAURI_INTERNALS__, 'invoke')`.
  - The docs show jsdom; no happy-dom-specific guidance was found.
- **Versions.** Vitest is `5.1.2` and accepts `vite ^6.4.0 || ^7.0.0 || ^8.0.0`. The create-tauri-app template uses Vite `^8.0.16`, so they are compatible.

Sources:
- https://v2.tauri.app/develop/tests/mocking/ (source: tauri-docs `develop/Tests/mocking.mdx`)
- https://github.com/tauri-apps/tauri/blob/dev/packages/api/src/mocks.ts

### B5. Coverage

- **Rust.** `cargo-llvm-cov` `0.9.4`; install with `taiki-e/install-action@cargo-llvm-cov`.
  - Linux and macOS work.
  - Windows: `x86_64-pc-windows-msvc` is confirmed. `aarch64-pc-windows-msvc` and `x86_64-pc-windows-gnu` are "known to not work with default setup" (README as of 2025-12-30; this note is older than 2026). GitHub's default `windows-latest` is x64, so it is fine.
  - Output formats are `--lcov`, `--cobertura` and `--codecov`. The `--fail-under-*` flags are opt-in, so omitting them keeps coverage non-blocking.
  - Command from the README: `cargo llvm-cov --all-features --workspace --lcov --output-path lcov.info`.
- **Frontend.** Use `@vitest/coverage-v8` `5.1.2`. v8 is the default and "recommended option". Since Vitest 3.2, AST-based remapping gives accuracy "as good as with Istanbul". Istanbul is only needed for non-V8 runtimes.
- **Non-blocking CI report.** Two options; use one or both:
  1. **PR comment and job summary.** `davelosert/vitest-coverage-report-action` (v2.13.2, 2026-11-03) needs the `json-summary` reporter (`reporter: ['text','json-summary','json']`) and `pull-requests: write`. It fails nothing unless you configure thresholds. Fork PRs need the extra setup described in the README.
  2. **Codecov for both languages.** `codecov/codecov-action` (v7.1.1). `fail_ci_if_error` defaults to `false`. Upload `lcov.info` (Rust) and `coverage/lcov.info` (Vitest) with flags. Make the status checks informational in `codecov.yml`; that key is from general Codecov knowledge and not verified on this pass `[UNVERIFIED]`.
  - Also upload the HTML/lcov output as workflow artifacts. Do not set `coverage.thresholds` in Vitest and do not pass `--fail-under-*`.

Sources:
- https://github.com/taiki-e/cargo-llvm-cov#platform-support
- https://vitest.dev/guide/coverage (vitest `docs/guide/coverage.md`)
- https://github.com/davelosert/vitest-coverage-report-action
- https://github.com/codecov/codecov-action

### B6. Typed IPC

- **`tauri-specta` `2.0.0-rc.30`** (2026-12-09) uses `specta` `2.0.0-rc.29` and `specta-typescript` `0.0.16`. The highest *stable* release is 1.0.2, which is for Tauri v1. **v2 is still a release candidate**, with roughly 30 RCs since 2024. Several RCs landed in Oct–Dec 2026, so the API still moves.
- The README states that command discovery via `collect_commands!` "needs Tauri 2.13 or newer" (tauri-apps/tauri#15326), so it is compatible with 2.13. The recommended pin is:
  ```toml
  tauri-specta = { version = "=2.0.0-rc.30", features = ["derive", "typescript"] }
  ```
  Bindings are exported in debug builds with `builder.export(Typescript::default(), "../src/bindings.ts")`. It also types events.
- **Alternative.** `taurpc` 0.8.2 is stable-numbered, but its last update was 2026-07-03 and it has about 2.7k recent downloads, against about 1.2M for tauri-specta. Prefer tauri-specta with an exact pin.
- **Fallback.** Hand-written TypeScript wrappers around `invoke` keep the dependency surface at zero. That is reasonable while there are only a handful of commands.

Sources:
- https://github.com/specta-rs/tauri-specta (README)
- https://crates.io/crates/tauri-specta
- https://crates.io/crates/taurpc

---

## C. Frontend specifics

### C7. wavesurfer.js 8.x (latest 8.1.2, 2026-12-09)

- **Precomputed peaks plus a media URL.** Pass options `url`, `peaks: Array<Float32Array|number[]>` and `duration`, or call `wavesurfer.load(url, peaks, duration)`.
  - In `loadAudio`, the file is fetched and decoded only when `!blob && !channelData`. With peaks it calls `player.setSrc(url)` on the default `MediaElement` backend, so the browser streams the file rather than decoding all of it.
  - The README FAQ says large files "may fail to decode due to memory constraints. We recommend using pre-decoded peaks". `exportPeaks({ channels, maxLength = 8000, precision })` exists to cache peaks.
  - The FAQ also warns that a VBR MP3 can drift from its waveform and recommends CBR or the WebAudio shim. **This matters for splitting VBR MP3s: compute the duration and peaks in Rust from the decoded stream.**
- **Regions plugin API.**
  - Create regions with `regions.addRegion({ id?, start, end?, drag?, resize?, resizeStart?, resizeEnd?, color?, content?, minLength?, maxLength?, channelIdx?, contentEditable? })`.
  - **A marker is a region with `start === end`** (rendered as a 2px left border), which fits a split point. `drag: true` makes it draggable.
  - Plugin events: `region-created`, `region-update` (while dragging), `region-updated` (done), `region-removed`, `region-clicked`, `region-double-clicked`, `region-in`, `region-out`.
  - Per-region events: `update`, `update-end`.
  - Other methods: `getRegions()`, `clearRegions()`, `enableDragSelection(opts, threshold?)`, `region.setOptions()`, `region.remove()`, `region.play(stopAtEnd?)`.
  - The plugin virtualizes region DOM and doesn't detach a region mid-drag, so many markers are fine.
- **Zoom and scroll.**
  - `zoom(minPxPerSec)` sets the zoom; `setScroll`, `setScrollTime` and `getScroll` control position.
  - The renderer splits the waveform into multiple canvases, draws only those near the viewport (`getLazyRenderRange`), and clears them once too many are drawn.
  - No documented hard limit for long files was found. **[UNVERIFIED]** Browsers cap element and scroll widths (on the order of tens of millions of px). A 3-hour file at 1000 px/s is about 10.8M px, so clamp the maximum zoom by duration. Keep the peaks resolution moderate (for example 50–200 peaks/s per channel) and recompute denser peaks for deep zoom if needed.

Sources:
- https://github.com/katspaugh/wavesurfer.js (README FAQ; `src/wavesurfer.ts`, `src/plugins/regions.ts`, `src/renderer.ts`, CHANGELOG 8.0.0)
- https://wavesurfer.xyz/examples/?predecoded.js

### C8. Local audio in the Tauri 2 webview

- **URL.** `convertFileSrc(path)` produces `http://asset.localhost/<enc>` (`https` when `useHttpsScheme` is set) on Windows and Android, and `asset://localhost/<enc>` on macOS and Linux (`crates/tauri/scripts/core.js`).
- **Config.** Set `app.security.assetProtocol = { "enable": true, "scope": [...] }` and enable the `protocol-asset` cargo feature on `tauri` (which pulls in `http-range`).
  - The official example's CSP is `"default-src 'self'; img-src 'self' asset: http://asset.localhost"`. For audio, add **`media-src 'self' asset: http://asset.localhost`**. Add `connect-src` with the same origins only if JS `fetch`es asset URLs, which wavesurfer won't do when peaks are supplied.
  - For a user-chosen file, the scope must cover it. Either use a broad scope or widen it at runtime with the fs-scope APIs `[UNVERIFIED API name for runtime scope extension in 2.13]`.
- **Range and seek.** The asset handler answers `Range` requests with `206`, `Accept-Ranges: bytes` and `Content-Range`, capping each chunk at `MAX_LEN = 1000 * 1024` bytes (`crates/tauri/src/protocol/asset.rs`).
  - That is the mechanism WebView2 and WKWebView use to seek in media, so seeking in large MP3s should work. **[UNVERIFIED]** No 2026 per-engine test report was found.
  - Do **not** serve audio as bundled frontend assets. Open issue #7908 (2023) reports `currentTime` resetting to 0 in release builds for embedded assets.
- **Linux (WebKitGTK).**
  - Tauri 2.13 (blog dated 2026-12-07) says: "Audio and video elements can now play `asset://` URLs on Linux". The deb, rpm and pacman bundles ship a GStreamer plugin in `/usr/lib/<productName>/gstreamer-1.0`. AppImage includes it only with `bundle > linux > appimage > bundleMediaFramework`, and `tauri dev` downloads it to the tools directory.
  - The plugin "reads the requested file directly, so media playback is not restricted by `assetProtocol > scope`".
  - MP3 decoding needs GStreamer's `mpg123` plugin from **GStreamer Good Plug-ins**, plus `gst-plugins-base` (Debian/Ubuntu: `gstreamer1.0-plugins-good`). The AppImage docs warn that `ugly` plugins have licensing issues; mpg123 is in `good`, so that doesn't apply here.
  - **Open question:** whether a bare `tauri build --debug` binary, as used by E2E on a Linux runner, finds the downloaded plugin.

Sources:
- https://github.com/tauri-apps/tauri/blob/dev/packages/api/src/core.ts (convertFileSrc doc)
- https://github.com/tauri-apps/tauri/blob/dev/crates/tauri/src/protocol/asset.rs
- https://github.com/tauri-apps/tauri-docs/blob/v2/src/content/docs/blog/tauri-2.13.mdx
- https://v2.tauri.app/distribute/appimage/
- https://gstreamer.freedesktop.org/documentation/mpg123/index.html
- https://github.com/tauri-apps/tauri/issues/7908

### C9. Scaffolding state (confirmed versions)

- **create-tauri-app `4.7.5`.** Run `pnpm create tauri-app <name> --template react-ts`.
  - The template's `package.json` pins React `^19.1.0`, `@vitejs/plugin-react ^6.0.2`, TypeScript `~6.0.3`, Vite `^8.0.16`, `@tauri-apps/api ^2`, `@tauri-apps/plugin-opener ^2`. The dev server uses fixed port `1420` (`strictPort`).
  - **No Tailwind is included.** The template ships `tsconfig.json` and `tsconfig.node.json` but **no `tsconfig.app.json`**, which shadcn's Vite guide expects. Put the `@/*` alias in `tsconfig.json`.
- **Tailwind CSS `4.3.5`** with **`@tailwindcss/vite` `4.3.5`** (peer `vite ^5.2.0 || ^6 || ^7 || ^8`). Install `tailwindcss @tailwindcss/vite`, add `@import "tailwindcss";` to `src/index.css`, and add `tailwindcss()` to Vite's `plugins`.
- **shadcn CLI `4.24.1`.**
  - For an existing Vite project: `npx shadcn@latest init`, after setting the `@` alias in `tsconfig` and adding `vite.config.ts` `resolve.alias` plus `@types/node`.
  - For a new project: `npx shadcn@latest init -t vite` or `--preset <code> --template vite`.
  - Use `pnpm dlx shadcn@latest init` with pnpm.
- **Tauri.** CLI `2.13.1`, API `2.13.0`. **The MSRV rose to Rust 1.92 in 2.13**, and `tauri-plugin-wdio-webdriver` 2.0.0-next.1 also declares 1.92.

Sources:
- https://github.com/tauri-apps/create-tauri-app (README; `templates/template-react-ts/package.json.lte`, `vite.config.ts.lte`)
- https://ui.shadcn.com/docs/installation/vite
- npm registry.

---

## D. OpenSpec (`@fission-ai/openspec` 2.4.1, 2026-12-12)

### D10. Init, layout, format, lifecycle, Claude Code

- **Install.** `npm i -g @fission-ai/openspec@latest` needs Node ≥ 22.20.0. There are also standalone installers and Homebrew. Telemetry is on by default and is disabled in CI and by `OPENSPEC_TELEMETRY=0`.
- **`openspec init` creates** (openspec.dev/docs/setup):
  ```
  openspec/
  ├── config.yaml     # schema: spec-driven, context, rules, operations, lifecycle
  ├── specs/          # source of truth, one folder per capability: specs/<capability>/spec.md
  └── changes/
      └── archive/    # archived changes: YYYY-MM-DD-<name>/
  ```
  Each change lives in `openspec/changes/<kebab-name>/` and contains `proposal.md`, `design.md`, `tasks.md`, `specs/<capability>/spec.md` (delta specs) and optionally `.openspec.yaml` (`schema:`, `skip_specs`, `retire_capabilities`, `x-*` keys).
- **Spec format.** `# <Title>`, `## Purpose`, `## Requirements`, `### Requirement: <name>` followed by a statement using SHALL or MUST, then `#### Scenario: <name>` with `- GIVEN/WHEN/THEN/AND` bullets. The README uses `**WHEN**`/`**THEN**`.
  - Delta specs use `## ADDED Requirements`, `## MODIFIED Requirements` (full replacement text) and `## REMOVED Requirements`. A delta that creates a new capability should start with `## Purpose`.
  - Strict validation warns when a MODIFIED requirement exceeds 500 characters.
- **Lifecycle** (default "core" profile skills, invoked in Claude Code as `/openspec-<name>`):

  | Step | Skill | CLI equivalent |
  |---|---|---|
  | Explore | `/openspec-explore` | none |
  | Propose | `/openspec-propose <name>` | `openspec new change <name>`, then `openspec instructions` / `openspec status` |
  | Apply | `/openspec-apply-change` | `openspec instructions apply --json` |
  | Update or sync | `/openspec-update-change`, `/openspec-sync-specs` | none |
  | Archive | `/openspec-archive-change` | `openspec archive <name> --yes` |
  | Router | `/openspec` | none |

  Browse with `openspec list [--specs] [--json]`, `openspec show <item>` and `openspec view`.
- **Validation.** `openspec validate --all --strict --no-interactive` for CI, with `--json` for machine output. `openspec validate --archived` fails if an archived change has unchecked tasks. A change with no spec deltas fails unless it declares `skip_specs: true`.
- **Claude Code integration.** Skills are written once to `.agents/skills/openspec-*/SKILL.md`, and Claude Code gets a link to each in `.claude/skills/`. Windows project installs use plain copies; otherwise use `git config core.symlinks true` plus Developer Mode. The skills live in `.agents/skills/` regardless.
- **Changes from 1.x to 2.x:**
  - 2.0.0 (2026-11-11): skills only; `/opsx:*` command files are no longer written and `update` removes them. One shared skill copy instead of one per tool. `delivery` was retired. Amazon Q was retired.
  - 2.1.0: **`init --tools claude` now installs globally**; use `--scope project` to keep skills in the repo. Since 2.4.1 the choice is saved in `config.yaml`.
  - 2.2.0: the `/openspec` router skill.
  - 2.3.0: `lifecycle:` hooks (`change.create.before`, `change.apply.before`, `change.apply.completed`, `change.archive.before`, `change.archive.completed`, `custom.*`). Deterministic merging in `openspec archive` is now "in maintenance mode".
  - 2.4.0: presets and dedicated store checkouts for worktrees.
- **Documentation drift.** The repo's `docs/cli.md` still describes `/opsx:*` command files. Treat the CHANGELOG and openspec.dev as authoritative for 2.x.

Sources:
- https://github.com/Fission-AI/OpenSpec (README, CHANGELOG.md, docs/cli.md, docs/concepts.md, docs/writing-specs.md, docs/customization.md, docs/supported-tools.md)
- https://openspec.dev/docs/setup

### D11. Coexisting with `plans/`; AGENTS.md / CLAUDE.md

- **Directory ownership.** OpenSpec writes only `openspec/`, `.agents/skills/openspec-*` and the per-tool skill links. supported-tools.md says it "writes, refreshes, and removes only the `openspec-*` skill directories", so a separate `plans/` directory is never touched. No configurable root that would merge it with `plans/` was found, and none is needed.
- **Supported ways to connect the two:**
  - `config.yaml` `context:`, `rules:` and `operations.apply.guidance` inject instructions, for example "execution plans live in `plans/`; OpenSpec `tasks.md` stays the behavioral checklist".
  - 2.3.0 `lifecycle:` actions can attach an agent instruction to `change.apply.before` and similar hooks, for example "create or refresh the matching plan under `plans/`".
  - Neither mechanism is a file-format integration; both are agent instructions.
- **AGENTS.md / CLAUDE.md.** OpenSpec 2.x does **not** create or overwrite a root `AGENTS.md` or `CLAUDE.md`. The `agents` target notes "No `AGENTS.md` is created or edited", and `CLAUDE.md`/`AGENTS.md` generation was removed in 1.0. The only thing it does is *strip legacy OpenSpec marker blocks* from those files during `init` or `update` ("your content stays"). Interactive runs ask first; `--force`, `--tools` or non-interactive runs strip without asking. This is a no-op for a greenfield repo.

Sources:
- https://github.com/Fission-AI/OpenSpec/blob/main/docs/supported-tools.md
- https://github.com/Fission-AI/OpenSpec/blob/main/docs/migration-guide.md
- CHANGELOG 2.0.0–2.4.1
- https://openspec.dev/docs/setup

---

## Recommendation (ranked)

1. **E2E.** Use `@wdio/tauri-service@1.5.1`, `@wdio/cli@^9` / `webdriverio@^9.33`, and crates `tauri-plugin-wdio = "1"` plus debug-only `tauri-plugin-wdio-webdriver = "1"`.
   - Run against a `tauri build --debug` binary with the embedded provider on all three OSes, using `xvfb-run -a` on Linux.
   - Make macOS non-blocking at first.
   - Move to 2.x and WebdriverIO v10 once `2.0.0` is tagged `latest`.
2. **Dialogs and drop.** Mock `plugin:dialog|*` in E2E and send both entry points through one `openAudioPath` function.
3. **Unit tests.** Vitest 5 with jsdom, `mockIPC` and `clearMocks`. Coverage with v8 plus cargo-llvm-cov lcov, reported through the PR-comment action and/or informational Codecov. No thresholds.
4. **Typed IPC.** `tauri-specta =2.0.0-rc.30`, with the exact pin and an accepted RC risk. If that risk is unacceptable, use hand-typed `invoke` wrappers.
5. **Audio.** Rust computes the peaks and an exact duration. The frontend calls `load(convertFileSrc(path), peaks, duration)`. Use `media-src asset: http://asset.localhost`, and on Linux declare a `gstreamer1.0-plugins-good` dependency.
6. **OpenSpec.** `openspec init --scope project --tools claude`; commit `openspec/` and `.agents/skills/` (plus `.claude/skills/` links or copies). Use `config.yaml` `context`/`lifecycle` to point agents at `plans/` for execution detail.

## Limitations

- No live CI runs were made. The per-engine range-seek behaviour and the macOS stability picture come from source code and issue threads, not from tests run here.
- The `@wdio/tauri-service` 1.5.1 docs contradict themselves on debug versus release builds. The conclusion above follows the code gating (`cfg(debug_assertions)`) and the newer `main` docs.
- happy-dom compatibility with `mockIPC` was not tested.

## Open risks

1. Using WebdriverIO v10 or `@wdio/cli` latest with the stable `@wdio/tauri-service@1.5.1` violates its peer range (`^9`). Pin v9 explicitly.
2. `@wdio/tauri-plugin@1.5.1` bundles `@tauri-apps/api 2.12.1`, so the app ends up with two API copies next to 2.13.0. This is probably harmless because both share `window.__TAURI_INTERNALS__` `[UNVERIFIED]`, but watch for mock-interception oddities.
3. The `@wdio/tauri-service` 2.0 major is imminent (`next.2`, 2026-12-10). Plan a migration: crate versions `"2"`, the plugin uses the app's `@tauri-apps/api`, and v10 handles the Linux display itself.
4. macOS embedded E2E depends on runner-image WebKit behaviour (#540) and has an open double-execution risk (#1075).
5. `tauri-specta` is still an RC with frequent releases, so breaking changes between RCs are likely.
6. Linux audio: the bare debug binary used in E2E may not find Tauri 2.13's GStreamer plugin, and runners need `gstreamer1.0-plugins-good`. AppImage needs `bundleMediaFramework: true`.
7. VBR MP3 drift between waveform and playback (wavesurfer FAQ). Durations and split points should come from Rust frame-accurate parsing.
8. OpenSpec global-by-default skills (2.1.0+). Without `--scope project`, contributors and CI get no skills from the repo.
9. OpenSpec's repo docs lag behind 2.x (`/opsx` references), and `openspec archive` merging is in maintenance mode. Rely on the archive *skill*, not only the CLI merge.
