# Research 01: FFmpeg sidecar, MP3 splitting, and release pipeline (Tauri 2)

Date: 2026-12-13. Sources were fetched on that date unless a source date is stated. Items marked `[UNVERIFIED]` could not be confirmed from a primary source.

## Bottom line

1. **Build FFmpeg yourself in CI for all six targets, using a minimal audio-only LGPL `./configure`.** No trustworthy LGPL prebuilt exists for macOS (arm64 or x64). BtbN covers Windows and Linux, but those archives are 48 to 171 MiB, are LGPL**v3** (built with `--enable-version3`), and bundle many external LGPL libraries. Every one of those libraries adds a source-distribution duty under FFmpeg's checklist. A single minimal build recipe gives one compliance story, one size profile, and one behaviour on every OS. BtbN remains the fallback for Windows and Linux if the cross-build work slips.
2. **Run FFmpeg from the Tauri-free `media-core` crate with `std::process` or `tokio::process`, not through `tauri-plugin-shell`.** The shell plugin's Rust `sidecar()` API does not check capabilities. Capabilities only gate calls from the webview, so a Rust-only design needs no shell plugin and no capability JSON. The Tauri layer resolves the directory with `tauri::utils::platform::external_bin_dir()` and passes a `PathBuf` into `media-core`.
3. **Split each segment with its own invocation, `-ss`/`-to` as input options plus `-c copy`.** Write to a seekable file so that the mp3 muxer rewrites the Xing/Info frame. Snap cut points to MP3 frame boundaries in Rust (1152 samples, about 26.12 ms at 44.1 kHz) so the UI shows where the cut will actually land.
4. **Windows signing is the biggest external risk.** Azure Artifact Signing only accepts individuals in the US or Canada, and organisations only in a listed set of countries. Thailand, for example, is not on that list. If the publisher is outside it, plan on an OV certificate held in a cloud HSM, wired in through `signCommand`.

---

## A. FFmpeg binaries

### A1. Prebuilt LGPL static sources

| Platform | Source | Licence variant | Checksums / signatures | Verdict |
|---|---|---|---|---|
| Windows x64 | BtbN/FFmpeg-Builds, `*-win64-lgpl.zip` | LGPLv3 (`--enable-version3`, `LICENSE_FILE="COPYING.LGPLv3"`) | `checksums.sha256` on each release | Usable |
| Windows arm64 | BtbN, `*-winarm64-lgpl.zip` | LGPLv3 | `checksums.sha256` | Usable |
| Linux x64 | BtbN, `*-linux64-lgpl.tar.xz` | LGPLv3 | `checksums.sha256` | Usable |
| Linux arm64 | BtbN, `*-linuxarm64-lgpl.tar.xz` | LGPLv3 | `checksums.sha256` | Usable |
| macOS arm64 | none found | n/a | n/a | **No trustworthy LGPL prebuilt** |
| macOS x64 | none found | n/a | n/a | **No trustworthy LGPL prebuilt** |

BtbN details. The project supports win64, winarm64, linux64 and linuxarm64, in gpl, lgpl and nonfree variants plus `-shared` builds. It does not support macOS. It keeps the last build of each month for two years and the last 14 daily builds. Release `autobuild-2026-12-13-12-49` offers master (`N-129944`), `n9.1` and `n8.1.4` LGPL assets. Sources: https://github.com/BtbN/FFmpeg-Builds, https://github.com/BtbN/FFmpeg-Builds/releases/latest, https://github.com/BtbN/FFmpeg-Builds/blob/master/variants/defaults-lgpl.sh (`FF_CONFIGURE="--enable-version3 --disable-debug"`).

macOS candidates that were checked and rejected:
- evermeet.cx publishes Intel-only builds. They are GPLv3 (`--enable-gpl --enable-version3`, with x264 and x265) and have GPG `.sig` files. The author states that no Apple Silicon builds are planned. https://evermeet.cx/ffmpeg/
- martin-riedl.de publishes macOS arm64 and amd64 builds with SHA256 files, signed and notarized. They include x264 and x265, which makes them GPL. Intel snapshots stopped in January 2026. https://ffmpeg.martin-riedl.de/
- conda-forge has `osx-arm64` packages with an `lgpl` build string, but these are dynamically linked package-manager installs, not a standalone binary. vanloctech/ffmpeg-macos includes x264 and x265, so it is GPL. These come from search results only.
- osxexperts.net did not resolve (DNS failure).

mp3 demuxer and muxer, and `silencedetect`. All three are native FFmpeg components, so any build that does not disable them includes them. BtbN's LGPL variant keeps the native defaults. `silencedetect` is documented at https://ffmpeg.org/ffmpeg-filters.html#silencedetect and the mp3 muxer at https://ffmpeg.org/ffmpeg-formats.html#mp3. The fact that BtbN's binaries contain these components was inferred from the configure defaults and not checked by running `-muxers`/`-filters`, because downloading binaries was out of scope. `[UNVERIFIED]`

**Fallback: a minimal audio-only build from source.** These are the CI recipe flags. Each flag was checked against FFmpeg's `configure --help` (https://github.com/FFmpeg/FFmpeg/blob/master/configure). The component list itself is `[UNVERIFIED]` until CI runs `ffmpeg -hide_banner -muxers/-filters` and a smoke test.

```
./configure --disable-everything --disable-autodetect --disable-network --disable-doc \
  --disable-ffplay --disable-ffprobe --disable-avdevice --disable-swscale \
  --enable-static --disable-shared --enable-small \
  --enable-protocol=file,pipe \
  --enable-demuxer=mp3,image2 --enable-muxer=mp3,null,s16le,ffmetadata \
  --enable-parser=mpegaudio,mjpeg,png \
  --enable-decoder=mp3float,mp3 --enable-encoder=pcm_s16le \
  --enable-filter=silencedetect,aresample,aformat,format,anull,null,abuffer,abuffersink,atrim,trim
```

- Do **not** pass `--enable-gpl`, `--enable-nonfree` or `--enable-version3`. Without `--enable-version3` the licence stays LGPL 2.1 or later. (configure line 100: `--enable-version3 upgrade (L)GPL to version 3`.)
- The FFmpeg CLI itself inserts `abuffer`, `abuffersink`, `aformat`, `aresample`, `atrim`, `format` and `trim`, which `grep` of `fftools/ffmpeg_filter.c` confirms. That is why they appear in the filter list above.
- macOS builds need `-mmacosx-version-min` set to match Tauri's `bundle.macOS.minimumSystemVersion`, which defaults to `10.13` according to the schema. The x86_64 build can be cross-compiled on an arm64 runner (`--arch=x86_64 --enable-cross-compile`, with clang `-arch x86_64`). `[UNVERIFIED]` exact flags.
- Windows x64 and arm64 can be built with MSYS2/MinGW or cross-built from Linux (BtbN uses mingw and llvm-mingw toolchains in Docker). This is the most effort-heavy part of the recipe.

### A2. LGPL compliance when shipping an unmodified `ffmpeg` executable

FFmpeg's checklist (https://ffmpeg.org/legal.html, paraphrased because quoting is limited) requires the following:
- Build without `--enable-gpl` or `--enable-nonfree`.
- Distribute the FFmpeg source that exactly matches the binary, whether or not it was modified. Package it as a tarball or zip, host it on the same server as the binary, and include a text file describing how FFmpeg was configured and compiled.
- Put an attribution and a source link on every download page.
- Credit FFmpeg's LGPL use in the About box and in the EULA. If the EULA claims ownership of code, state that FFmpeg is not owned by you. Do not forbid reverse engineering.
- Spell the name correctly ("FFmpeg").
- Repeat all of the above for every LGPL external library compiled in, and include no GPL libraries.

The page recommends dynamic linking because it is aimed at apps that *link* the FFmpeg libraries. A separate, unmodified executable that the app calls as a subprocess is not linked into the app. That leaves the app's own licence unconstrained, but the source, licence-text and notice duties still apply to the FFmpeg binary that is distributed. This reading is inferred from the LGPL and not quoted from FFmpeg. `[UNVERIFIED legal interpretation; not legal advice]`

Practical bundle:
- Ship `COPYING.LGPLv2.1` (or `COPYING.LGPLv3` for BtbN) in the app's resources.
- Add an FFmpeg credit and licence notice to the About screen.
- Attach `ffmpeg-<version>-src.tar.xz`, `configure-flags.txt` and the build script to each GitHub release, next to the installers.

A minimal build with zero external libraries reduces this to a single FFmpeg source tarball.

### A3. Sizes

- The BtbN LGPL static archives, which hold ffmpeg, ffprobe and ffplay plus docs, are: win64 171.5 MiB, winarm64 121.2 MiB, linux64 56.4 MiB (`.tar.xz`), linuxarm64 48.5 MiB. The `-shared` archives are 41.8 to 79.4 MiB. Source: the release asset list linked above. The size of a single extracted `ffmpeg` executable was not found. `[UNVERIFIED]`
- No source states the size of a minimal audio-only build. An estimate of roughly 2 to 6 MB per static executable with `--enable-small` is `[UNVERIFIED]`. Measure it in CI.

---

## B. Tauri 2 sidecar mechanics

Versions as of 2026-12-12/13, from the GitHub releases API:
- `tauri-v2.13.1`, `tauri-cli-v2.13.1`, `tauri-bundler-v2.11.1`, `tauri-build-v2.8.1`, all released 2026-12-12.
- `shell-v2.6.0`, released 2026-10-28.
- `tauri-action` `action-v1.0.0`, released 2026-06-29.

The v3 alpha tags (`tauri-v3.0.0-alpha.7`) exist, but they are out of scope.

### B4. `externalBin`, naming, and path resolution

Configuration (https://v2.tauri.app/develop/sidecar/, and the schema in `crates/tauri-cli/config.schema.json` @ `tauri-v2.13.1`):

```json
{ "bundle": { "externalBin": ["binaries/ffmpeg"] } }
```

The schema states that Tauri looks for `"binary-name{-target-triple}{.system-extension}"`, for example `my-binary-x86_64-pc-windows-msvc.exe`, `my-binary-x86_64-apple-darwin` and `my-binary-x86_64-unknown-linux-gnu`. Get the host triple with `rustc --print host-tuple` (Rust 1.84 or later). The six files therefore need these suffixes:
- `-x86_64-pc-windows-msvc.exe`
- `-aarch64-pc-windows-msvc.exe`
- `-x86_64-unknown-linux-gnu`
- `-aarch64-unknown-linux-gnu`
- `-aarch64-apple-darwin`
- `-x86_64-apple-darwin`

Where the binary lives at runtime, from source code:
- **`tauri dev` / `cargo build`:** `tauri-build`'s build script copies each external binary into the Cargo target directory (`target/<profile>/`) with `-<triple>` stripped. It errors if the sidecar has the same name as the Cargo package. Source: `crates/tauri-build/src/lib.rs` `copy_binaries` @ `tauri-build-v2.8.1`.
- **Bundled app:** sidecars sit next to the main executable with the triple stripped.
  - macOS: `Foo.app/Contents/MacOS/` (`bundle/macos/app.rs`, `bin_dir = bundle_directory.join("MacOS")`).
  - deb: `usr/bin/` (`bundle/linux/debian.rs`).
  - NSIS and MSI: the install directory. NSIS strips the triple in `generate_binaries_data`.
- **Resolver:** `tauri_utils::platform::external_bin_dir()` returns the directory of `current_exe()`. When the executable is in `target/<profile>/deps` (that is, a Cargo test), it returns `target/<profile>` instead. Source: `crates/tauri-utils/src/platform.rs` @ `tauri-utils-v2.11.1`. The shell plugin's `relative_command_path` does the same thing and appends `.exe` on Windows. Source: `plugins/shell/src/process/mod.rs`, v2 branch.

Shell plugin route (for reference): `app.shell().sidecar("ffmpeg")?.args([...]).spawn()`. It takes the file name only, not the `binaries/` path.

**Recommended design for a Tauri-free `media-core`:**
- `media-core` exposes `FfmpegLocator { path: PathBuf }` and never guesses the location itself.
- The Tauri crate builds the path as `external_bin_dir()?.join(if cfg!(windows) {"ffmpeg.exe"} else {"ffmpeg"})`. This works in `tauri dev`, in Cargo tests of the app crate, and in every bundle format.
- `media-core` unit and integration tests read an environment variable, for example `MEDIA_CORE_FFMPEG`. Point it at `src-tauri/binaries/ffmpeg-<triple>[.exe]`, or set it from the CI step that builds or downloads FFmpeg. Skip tests with a clear message when it is unset.
- Optionally fall back to `ffmpeg` on `PATH` in dev builds only. Never do this in release builds, so a system FFmpeg cannot be silently substituted.

### B5. Capabilities and permissions

The shell plugin's permissions are `shell:allow-execute`, `shell:allow-spawn`, `shell:allow-kill`, `shell:allow-stdin-write` and `shell:allow-open`. The default set grants only `allow-open`. Source: https://v2.tauri.app/plugin/shell/. The sidecar example from https://v2.tauri.app/develop/sidecar/:

```json
{ "identifier": "shell:allow-execute",
  "allow": [{ "name": "binaries/ffmpeg", "sidecar": true, "args": true }] }
```

**These permissions only apply to calls from JavaScript.** Scope checks live in the plugin's `commands.rs` (`scope.prepare_sidecar(...)`). The Rust `Shell::sidecar()` in `lib.rs` does not consult the scope. With the recommended design, where Rust spawns FFmpeg and the frontend calls your own `#[tauri::command]`s, no shell plugin and no shell capability are needed. Only your own commands need to be allowed.

### B6. Pitfalls

**macOS signing and notarization**
- The bundler copies sidecars to `Contents/MacOS` and signs them before the app bundle (the source comment says "per apple, signing must be done inside out").
- Hardened runtime defaults to `true` for executables (schema `hardenedRuntime` default `True`).
- Sidecars are signed with the app's `entitlements`. PR #16212, which added `sidecarEntitlements`, was closed on 2026-10-05 without being merged (the API reports `merged_at: null`), and the field is absent from the 2.13.1 schema. Avoid restricted entitlements in the app, or the sidecar is killed at launch with AMFI `-413` even though notarization passes. Source: https://github.com/tauri-apps/tauri/issues/16211.
- A static FFmpeg needs no JIT entitlement. `[UNVERIFIED]`
- Universal (`universal-apple-darwin`) builds with sidecars have open issues: https://github.com/tauri-apps/tauri/issues/9422 (open) and #8152 (workaround: symlink per-arch names to a lipo'd binary). Ship separate arm64 and x64 DMGs.

**Windows signing**
- `sign_binaries_if_needed` in `crates/tauri-bundler/src/bundle.rs` signs every `externalBin` unless it is already signed (log message: "sidecar ... already signed. Skipping..."). This happens when `bundle.windows` can sign, meaning a thumbprint or `signCommand` is set.
- By default this works only on Windows hosts. Otherwise use `signCommand`, for example with `osslsigncode`.
- The sidecar file is signed in place at its configured path. `[UNVERIFIED]` Check this in CI, so that signed artefacts are not committed back to the repository.

**Linux packaging**
- The deb puts the sidecar at `/usr/bin/<name>`. A sidecar named `ffmpeg` would collide with the distro `ffmpeg` package's `/usr/bin/ffmpeg` (dpkg file conflict). This is inferred from the install path. `[UNVERIFIED]` Name the sidecar uniquely, for example `binaries/<app>-ffmpeg`.
- The AppImage step rewrites the rpath of binaries in `usr/bin` with patchelf, which has broken some sidecars. See https://github.com/tauri-apps/tauri/issues/11898 (open) and #5189 (open). Smoke-test the static FFmpeg inside the AppImage.
- rpm placement is assumed to mirror deb. `[UNVERIFIED]`

**Console window flashing**
- The shell plugin sets `creation_flags(CREATE_NO_WINDOW)` on Windows (`process/mod.rs`).
- A `media-core` that spawns FFmpeg directly must do the same. Use `std::os::windows::process::CommandExt::creation_flags(0x0800_0000)` for std, or the equivalent `tokio::process::Command::creation_flags`. References: https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags and https://doc.rust-lang.org/std/os/windows/process/trait.CommandExt.html.

---

## C. FFmpeg usage

### C7. Lossless splitting

Recommended: one process per segment, so each output gets its own metadata.

```
ffmpeg -hide_banner -nostats -progress pipe:1 -y \
  -ss <start> -to <end> -i in.mp3 \
  -map 0:a:0 -map 0:v? -c copy \
  -map_metadata 0 -id3v2_version 3 \
  -metadata title="<title>" -metadata track="<n>/<total>" \
  out_<n>.mp3
```

- **Seeking semantics.** As an input option, `-ss` "seeks ... to the closest seek point before position". With stream copy, "this extra segment ... will be preserved". `-to` (input or output) means "Stop writing the output or reading the input at position". Source: https://ffmpeg.org/ffmpeg.html.
- **Accuracy.** Every MP3 frame is a seek point, so cuts land on frame boundaries with up to one frame of error: 1152 samples, which is 26.12 ms at 44.1 kHz and 24 ms at 48 kHz. Snap cut times to `k*1152/sample_rate` in Rust before invoking, so the result is deterministic and matches the UI.
- **`segment` muxer.** `-f segment -segment_times t1,t2 -reset_timestamps 1` splits in one pass. However, its docs warn "splitting may not be accurate, unless you force the reference stream key-frames", and it applies one metadata set to all outputs. That metadata claim is `[UNVERIFIED]`. Use it only if per-segment titles are not required. Source: https://ffmpeg.org/ffmpeg-formats.html#segment.
- **Bit reservoir.** MP3 frames can borrow main data from up to 511 bytes of earlier frames. After a cut, the first frame of a segment may be undecodable, and decoders typically output silence or a click for about one frame. Sources: Hydrogenaudio and skew.org (https://offset.skew.org/wiki/User:Mjb/MP3, https://hydrogenaud.io/index.php/topic,42194.0.html); these are community sources, not official. Truly reservoir-aware cutting (as in pcutmp3 or mp3splt) is not available in FFmpeg stream copy. Accept the about-26 ms artefact and document it.
- **Xing/Info header.** The mp3 muxer writes a Xing frame only "if the output is seekable" (`write_xing`, on by default). In the trailer, `mp3_update_xing` rewrites it with the real frame count and changes the tag to "Info" for CBR. Source: `libavformat/mp3enc.c` (lines 165, 464-475, 569). Always write to a file path, not `pipe:`, so that duration displays correctly.
- **Tags.** By default, global metadata is copied from the first input. Any `-map_metadata` overrides that default (https://ffmpeg.org/ffmpeg.html). `-id3v2_version 3` or `4` selects the ID3 version, and `write_id3v1` is off by default.
- **Cover art.** Embedded cover art is an APIC picture that FFmpeg exposes as a single-packet video stream. Map it with `-map 0:v?`. The muxer requires ID3v2 to be enabled and buffers audio until the picture arrives. With no picture packet it logs "No packets were sent for some of the attached pictures" (`mp3enc.c`).
- **To test:** whether cover art survives `-ss` input seeking `[UNVERIFIED]`, and whether `track` maps to `TRCK` (`libavformat/id3v2.c` conversion table, not re-checked) `[UNVERIFIED]`.

### C8. `silencedetect`

```
ffmpeg -hide_banner -nostats -nostdin -i in.mp3 -map 0:a:0 -af silencedetect=noise=-50dB:duration=1.5 -f null -
```

- Filter defaults are `noise=-60dB` (0.001) and `duration=2` seconds. Source: https://ffmpeg.org/ffmpeg-filters.html#silencedetect.
- Suggested product defaults are -50 dB and 1.5 s, adjustable in the UI. These are a product judgement, not documented values.
- Lines are written to stderr at INFO level, prefixed by the log context `[silencedetect @ 0x...]`. Source: `libavfilter/af_silencedetect.c` lines 94 and 112:
  - `silence_start: %s\n`
  - `silence_end: %s | silence_duration: %s\n`
  - With `mono=1`, `channel: %d | ` is prepended.
- Suggested regex: `silence_start: (-?\d+(\.\d+)?)` and `silence_end: (-?\d+(\.\d+)?) \| silence_duration: (\d+(\.\d+)?)`.
- A trailing silence may produce `silence_start` with no matching `silence_end`. Treat EOF as the end.
- Keep `-loglevel info`, because the lines are lost at `-v error`.

### C9. Progress and cancellation

- `-progress pipe:1` writes `key=value` lines periodically and at the end. The last key in each block is `progress=continue` or `progress=end`. `-stats_period` sets the update interval (default 0.5 s), and `-nostats` silences the stderr stats line. Source: https://ffmpeg.org/ffmpeg.html.
- Compute percent from `out_time_us` (or `out_time_ms`) divided by the segment duration. These key names come from FFmpeg's progress output but are not listed in the docs. `[UNVERIFIED]` Confirm them in a test.
- **Graceful cancel on all OSes:** spawn with piped stdin, do not pass `-nostdin`, and write `q`. `fftools/ffmpeg.c` checks `key == 'q'` and logs "[q] command received. Exiting.". On Windows, `read_key()` supports pipes through `PeekNamedPipe`. The mp3 trailer and Xing update then run, which is cleaner than a kill.
- **Unix:** `SIGINT` or `SIGTERM` are also handled gracefully (`sigterm_handler`). After 3 or more signals FFmpeg exits hard.
- **Windows:** there is no console with `CREATE_NO_WINDOW`, so `GenerateConsoleCtrlEvent` is not practical. Use `q`, then `TerminateProcess` (`Child::kill`) after a timeout.
- Always delete the partial output on cancel.

### C10. Probing without ffprobe, and waveform peaks

- Parse `ffmpeg -hide_banner -i in.mp3` stderr. It exits non-zero because no output is given.
  - From `libavformat/dump.c`: `  Duration: HH:MM:SS.cc, start: S.UUUUUU, bitrate: N kb/s`. Duration can be `N/A`.
  - The stream line gives the sample rate, for example `Audio: mp3, 44100 Hz, stereo, fltp, 320 kb/s`. This format is `[UNVERIFIED]`; take it from fixtures.
  - Metadata lines are indented `key : value`.
- For tags, use `ffmpeg -i in.mp3 -f ffmetadata -`. This prints `;FFMETADATA1` followed by escaped `key=value` lines, a documented format (https://ffmpeg.org/ffmpeg-formats.html#Metadata). It is more robust than scraping.
- Shipping ffprobe as well doubles the sidecar count and size for limited gain. Prefer `-i` plus ffmetadata. An alternative is a Rust tag crate such as lofty, which this research did not evaluate.
- MP3 duration from `-i` is estimated from the Xing header or bitrate. It is exact only when Xing/Info is present. For exact duration, use `-map 0:a -c copy -f null -` and read the final `out_time_us`.
- **Waveform:**

  ```
  ffmpeg -nostdin -v error -i in.mp3 -map 0:a:0 -ac 1 -ar 8000 -f s16le -c:a pcm_s16le pipe:1
  ```

  Stream stdout in fixed chunks and compute min/max per bucket in Rust. At 8 kHz mono s16 this is about 16 KB/s, so roughly 115 MB is streamed for a 2-hour file, never held in memory. Emit only the peak array, for example 2 to 4k buckets per view, to the webview. Cache peaks per file hash. These commands and rates are a design recommendation assembled from documented options; there is no single source for them.

---

## D. Release pipeline

### D11. GitHub Actions

The official example (https://v2.tauri.app/distribute/pipelines/github/) uses:
- `actions/checkout@v7`, `actions/setup-node@v6`, `dtolnay/rust-toolchain@stable`, `swatinem/rust-cache@v2` and `tauri-apps/tauri-action@v1`.
- Permission `contents: write`, the `GITHUB_TOKEN` environment variable, `tagName: app-v__VERSION__` and `releaseDraft: true`.
- A matrix of `macos-latest` (`--target aarch64-apple-darwin` and `--target x86_64-apple-darwin`), `ubuntu-22.04`, `ubuntu-22.04-arm` (public repos only), and `windows-latest`.
- Linux packages: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils`.

The prerequisites page (https://v2.tauri.app/start/prerequisites/) adds `build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev`.

Adjustments for this project:
- `ubuntu-22.04` images are reported to enter deprecation on 2026-09-17 and retire on 2027-04-17. Those dates come from third-party sources, not GitHub's own changelog. `[UNVERIFIED]`
- Moving to `ubuntu-24.04`/`-arm` raises the minimum glibc of the produced binaries. Decide the oldest supported distro deliberately.
- Windows arm64 needs either `--target aarch64-pc-windows-msvc` on `windows-latest` (cross) or an arm64 Windows runner. `[UNVERIFIED]` exact runner label.
- Add a job that builds or fetches FFmpeg per target, verifies the SHA256, renames it to `binaries/<app>-ffmpeg-<triple>[.exe]`, and runs a smoke test before `tauri-action`.

### D12. Signing

**Windows** (https://v2.tauri.app/distribute/sign/windows/)

`bundle.windows` accepts `certificateThumbprint`, `digestAlgorithm`, `timestampUrl`, `tsp` (RFC 3161, default false) and `signCommand` (with a `%1` placeholder).

| Option | Who can use it | Tauri hookup | Notes |
|---|---|---|---|
| Azure Artifact Signing (formerly Trusted Signing) | Public Trust organisations in the US, CA, EU, UK, AU, NZ, JP, KR, SG, CH, NO and IL. Individuals in the US or Canada only. (https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart, updated 2026-11-20) | `"signCommand": "artifact-signing-cli -e https://wus2.codesigning.azure.net -a MyAccount -c MyProfile -d MyApp %1"` with `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_TENANT_ID` | Basic tier: 5,000 signatures per month. Premium: 100,000. Prices are not shown on the pricing page. Validation takes 1 to 30 business days. Cheapest and simplest if eligible. |
| OV certificate in a cloud HSM (Azure Key Vault, or a CA cloud signer) | Anyone, through a commercial CA | Key Vault through relic: `"signCommand": "relic sign --file %1 --key azure --config relic.conf"` (per Tauri docs). CA cloud signers through their CLI in `signCommand`. `[UNVERIFIED]` per-vendor CLI. | Works in headless CI. Certificates issued from 2026-03-01 last at most 460 days (CA/B Ballot CSC-31: https://cabforum.org/2025/11/17/ballot-csc-31-maximum-validity-reduction). |
| OV or EV on a USB hardware token | Anyone | `certificateThumbprint` with local signtool | Does not suit hosted CI runners. Tauri docs: EV "no longer gives your app an immediate reputation" with SmartScreen, and since 2024 EV and OV build reputation the same way. |

Ranking: Artifact Signing if the publisher is eligible. Otherwise an OV certificate in a cloud HSM through `signCommand`. Avoid hardware tokens because CI cannot use them.

**macOS** (https://v2.tauri.app/distribute/sign/macos/)

Signing variables:
- `APPLE_CERTIFICATE` (base64 `.p12`)
- `APPLE_CERTIFICATE_PASSWORD`
- `APPLE_SIGNING_IDENTITY`, or `bundle.macOS.signingIdentity`

Notarization, either:
- the App Store Connect API: `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_PATH`; or
- an Apple ID: `APPLE_ID`, `APPLE_PASSWORD` (app-specific), `APPLE_TEAM_ID`.

The CI example also uses `KEYCHAIN_PASSWORD`. Prefer the API key method in CI.

---

## Trade-off summary: FFmpeg sourcing

| Criterion | Own minimal build, all 6 targets (recommended) | BtbN for Win/Linux + own build for macOS | BtbN only |
|---|---|---|---|
| Coverage | All 6 | All 6 | No macOS (rules it out) |
| Size per binary | Small, a few MB `[UNVERIFIED]` | 48 to 171 MiB archives on Win/Linux | Same |
| LGPL duties | One source tarball | Two recipes, plus source for many external libs (checklist item 17) | Same |
| Behaviour parity | Identical components | Divergent | n/a |
| CI effort | Highest, especially Windows cross-builds | Medium | Lowest |
| Supply chain | Built from a pinned, verified FFmpeg tarball | Trust in BtbN, mitigated by SHA256 | Same |

Adoption risk. BtbN is long-running and active, with daily builds and two-year retention for monthly builds, but it is a single maintainer. FFmpeg releases (n8.1 and n9.1 are current) are stable for CLI flags. Its log formats (`silencedetect`, `Duration:`) are not a formal contract, so pin the FFmpeg version and cover the parsers with fixture tests.

## Limitations

- No binaries were downloaded or run, so component lists, sizes, and the AppImage, deb, cover-art and progress-key behaviours need CI smoke tests.
- Licence analysis is an informed reading, not legal advice.
- Prices for Artifact Signing and CA certificates were not available.
- The GitHub ubuntu-22.04 retirement dates come from third parties.

## Open risks

1. Windows signing eligibility. If the publishing entity is outside the Artifact Signing country list, budget for an OV certificate plus a cloud HSM, with renewal at least every 460 days.
2. Cross-compiling FFmpeg for Windows arm64 and macOS x64 in CI is the largest engineering unknown. Keep BtbN as the Windows and Linux fallback.
3. The deb `/usr/bin` name collision and AppImage patchelf rewriting could break or conflict with the sidecar. Use a unique sidecar name and smoke-test every package format.
4. macOS sidecars inherit app entitlements (`sidecarEntitlements` is not merged). Do not add restricted entitlements to the app.
5. Bit-reservoir artefacts of about one frame at cut points are inherent to stream copy. Product messaging must not promise sample-accurate or click-free cuts.
6. Scraped FFmpeg stderr formats can change between versions. Pin the FFmpeg version and keep fixture tests for `Duration:`, the stream line and `silencedetect` lines.
7. Whether cover art is preserved with input `-ss` seeking, and whether `track` maps to `TRCK`, is unverified. Test both before committing the UX.
8. The Linux runner choice (22.04 versus 24.04) sets the minimum glibc. Decide the oldest supported distro before the first release.
