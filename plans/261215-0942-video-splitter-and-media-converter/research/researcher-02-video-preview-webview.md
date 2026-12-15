# Research: video preview in the Tauri webviews

Date: 2026-12-15. Scope: playback, local file serving, fallbacks, timeline, frame accuracy, E2E and Linux
packaging for the video splitter and media converter. Pinned versions in this repo: Tauri 2.13.1,
tauri-runtime-wry 2.14.0, wry 0.58.2, tauri-utils 2.11.1, wavesurfer.js 8.1.2, WebdriverIO 9.33 with
`@wdio/tauri-service@2.0.0-next.2`.

Evidence: Tauri, wry and tauri-utils sources at the `Cargo.lock` versions (local Cargo registry); the
bundler, CLI, WebKit and LosslessCut sources on GitHub; vendor docs and runner manifests as of 2026-12.
Nothing was run on a real webview. Claims marked **[estimate]** or **[unverified]** need a spike.

## Recommendations

1. **Serving files.** Keep the asset protocol the MP3 splitter already uses: `convertFileSrc`, plus
   `asset_protocol_scope().allow_file(path)` when a file is opened, plus the existing `media-src`. Do not
   build a custom URI scheme. On Linux it cannot serve media without a GStreamer handler, and WebKitGTK
   sends custom schemes no `Range` header.
2. **Detecting playability.** Decide at runtime from events, not `canPlayType`. A file counts as
   playable once `loadeddata` fires and `videoWidth > 0`, within an 8–10 s timeout. Otherwise use the
   fallback.
3. **Fallback, in tiers.** Always available: FFmpeg still frames, a thumbnail strip, and audio-only
   playback when the audio codec plays. Optional "Create preview copy": a 360p VP9/Opus WebM proxy,
   which needs `libvpx` and `libopus` in the LGPL sidecar. Not for v1: live transcoding into Media
   Source Extensions (LosslessCut's current "fastest" mode).
4. **Timeline.** Reuse wavesurfer: the existing adapter, Regions for markers, and a `<video>` passed
   as `media`. Draw keyframe ticks and thumbnails on plain canvases outside the shadow DOM, redrawn
   from wavesurfer's `scroll`/`zoom`/`redraw` events for the visible range only. Do not write a
   timeline from scratch.
5. **Frame accuracy.** Rust is the source of truth. One `-c copy -f framecrc` pass returns every
   video packet's PTS and its keyframe flag. Markers are stored as frame indices, as the MP3 splitter
   already does. The webview only displays frames: seek to the middle of the frame, then confirm with
   `requestVideoFrameCallback`.
6. **E2E.** Blocking assertions use a VP9/Opus WebM fixture, which decodes on all three runners
   without patent-encumbered decoders, and an MPEG-4 Part 2 AVI fixture, which every runner must
   send to the fallback. Assert on media state (`readyState`, `videoWidth`, `seeked`, the
   `requestVideoFrameCallback` `mediaTime`), never on pixels. On Linux, the E2E binary needs Tauri's
   GStreamer plugin added to `GST_PLUGIN_PATH` by hand.
7. **Linux packaging.** deb and rpm Recommend (not Depend on) the libav plugin. AppImage: turn on
   `bundleMediaFramework` (today an AppImage cannot play the MP3 splitter's audio either), and bundle
   only GStreamer base and good, never libav, ugly or bad.

---

## Q1. Which codecs and containers each webview plays in `<video>`

### Support matrix

✅ = plays, ⚠️ = depends on the system, ❌ = does not play.

| Codec / container | WebView2 (Chromium 158 on runners) | WKWebView, macOS 13+ | WebKitGTK 4.1, plugins base + good only | WebKitGTK 4.1 + gst-libav | AppImage, base + good bundled |
|---|---|---|---|---|---|
| MP4, H.264 + AAC | ✅ (⚠️ Windows N without the Media Feature Pack) | ✅ | ❌ (no H.264 or AAC decoder) | ✅ | ❌ |
| MP4/MOV, HEVC | ⚠️ needs the HEVC Video Extension and a working decoder | ✅ | ❌ | ✅ per the WebKit scanner source [unverified in practice] | ❌ |
| WebM, VP8/VP9 + Opus/Vorbis | ✅ | ✅ Safari 16+ (macOS 13 runs Safari 16–18) | ✅ (`vpxdec` in good, `opusdec` in base, `matroskademux` in good) | ✅ | ✅ |
| AV1 (MP4/WebM) | ✅ (hardware decode depends on the GPU) | ⚠️ partial since Safari 17, in practice hardware only | ❌ unless plugins-bad `dav1d` is installed | ✅ (`avdec_av1` if the distro's libavcodec has it) | ❌ |
| MKV (H.264/VP9/Opus inside) | ⚠️ usually plays through `src=`, not officially supported, not in MSE | ❌ | ✅ for codecs that decode (scanner adds `video/x-matroska`) | ✅ | ✅ for VP9/Opus |
| AVI, MPEG-2, MPEG-4 Part 2, ProRes, DNxHD | ❌ | ❌ (ProRes may play through AVFoundation, untested) | ❌ | ⚠️ often plays, since `avdec_*` covers it | ❌ |
| Audio tracks AC-3, E-AC-3, DTS | ❌ | ⚠️ (AC-3/E-AC-3 yes, DTS no) | ❌ | ✅ | ❌ |

Takeaways:

- Only VP9/Opus WebM plays on every target.
- On Linux the result depends on which GStreamer plugins are installed, not on WebKit.
  `libwebkit2gtk-4.1-0` Depends on plugins base and good and `libgstreamer-gl1.0-0`. Debian
  Recommends libav, bad and gl; Ubuntu noble only Suggests libav and bad.
- Ubuntu installs libav only through `ubuntu-restricted-addons`/`-extras` (the installer's
  "additional media formats" option), so a minimal install, the GitHub runner and many desktops have
  no H.264. Fedora ships no general H.264 decoder (Cisco's openh264 targets WebRTC); full playback
  needs RPM Fusion.
- How WebKit decides (`GStreamerRegistryScanner.cpp`): it matches decoders by caps, not by element
  name. H.264 needs any decoder that accepts `video/x-h264`. HEVC is added when an H.265 decoder
  exists. MKV is added when any element demuxes `video/x-matroska`, outside MSE only. AVI is added only
  when a `video/x-msvideocodec` decoder exists.
- `canPlayType` lies. Firefox bug 1123775 and Microsoft's own Windows N notes describe `'probably'`
  being returned for `video/mp4` while the decoder is missing. Edge can also play the audio and drop
  the video for an unsupported video codec.

Risks: HEVC on WebView2 varies from machine to machine (licence check failure 0xC00DB3B3); macOS VP9
had conflicting reports in 2024 (Safari 18, MSE only); WebKitGTK HEVC is backed by source code, not by
a test.

Sources: [MS Edge codec table, updated 2026-04-06](https://learn.microsoft.com/en-us/troubleshoot/microsoft-edge/development/video-playback-issues),
[caniuse WebM](https://caniuse.com/webm), [caniuse AV1](https://caniuse.com/av1), [caniuse HEVC](https://caniuse.com/hevc),
[WebKit GStreamerRegistryScanner.cpp](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/graphics/gstreamer/GStreamerRegistryScanner.cpp),
[Debian libwebkit2gtk-4.1-0 (2.50.6)](https://packages.debian.org/bookworm/libwebkit2gtk-4.1-0),
[Ubuntu noble-updates libwebkit2gtk-4.1-0](https://packages.ubuntu.com/uk/noble-updates/libwebkit2gtk-4.1-0),
[ubuntu-restricted-addons (jammy)](https://packages.ubuntu.com/jammy/ubuntu-restricted-addons),
[WebKit bug 213213: install gst-libav for H.264](https://bugs.webkit.org/show_bug.cgi?id=213213),
[Media Feature Pack for Windows N](https://support.microsoft.com/windows/media-feature-pack-for-windows-n-8622b390-4ce6-43c9-9b42-549e5328e407),
[Firefox bug 1123775: canPlayType on N editions](https://bugzilla.mozilla.org/show_bug.cgi?id=1123775),
[Fedora OpenH264 quick doc](https://docs.fedoraproject.org/nn/quick-docs/openh264/),
[Mozilla bug 1422891: Chromium MKV in src vs MSE](https://bugzilla.mozilla.org/show_bug.cgi?id=1422891).

## Q2. Playing a local multi-gigabyte file under the strict CSP

**Recommendation:** keep the asset protocol, exactly as `probe_audio` uses it today (`src-tauri/src/commands/mp3_splitter.rs:118`).
The config already has `assetProtocol.enable: true`, `scope: []`, and `media-src 'self' asset: http://asset.localhost`.
Generalise the `allow_file` call into the video probe command, and also call it for any proxy file the
app writes. Do not add `connect-src`/`img-src` entries for media.

How it behaves on each platform (Tauri 2.13.1 source):

- **Windows and macOS.** The Rust handler (`crates/tauri/src/protocol/asset.rs`) checks the scope,
  sniffs the MIME type with `infer` (`video/mp4`, `video/webm`, `video/x-matroska`, `video/quicktime`,
  `video/x-msvideo`), and answers `Range` with `206`, `Accept-Ranges` and `Content-Range`.
  - Each response is capped at `MAX_LEN = 1000 * 1024` bytes, so seeking anywhere in a multi-GB file
    reads at most 1 MB. Chromium and WebKit media loaders always send `Range`.
  - **Gotcha:** a request without `Range` reads the whole file into a `Vec`. Older complaints about
    large-file seeks hanging ([tauri#4133](https://github.com/tauri-apps/tauri/issues/4133),
    [mauritzn/tauri-asset-bug](https://github.com/mauritzn/tauri-asset-bug)) predate the capped range
    path, but this gotcha remains: never `fetch()` an asset URL, and always give wavesurfer peaks.
- **Linux.** The Tauri 2.13 blog (2026-12-07) says `<audio>`/`<video>` now play `asset://` through
  `libgsttauriasset.so` from [tauri-apps/tauri-gstreamer-plugin](https://github.com/tauri-apps/tauri-gstreamer-plugin)
  (Apache-2.0), which wraps `filesrc`, so seeks are true random access.
  - `crates/tauri/src/app.rs` sets `WEBKIT_GST_ALLOWED_URI_PROTOCOLS=asset` and adds the plugin to
    `GST_PLUGIN_PATH` only for deb/rpm/pacman installs (`/usr/lib/<productName>/gstreamer-1.0`) or
    `cfg(dev)` binaries (`~/.cache/tauri/gstreamer-1.0/<arch>`). The AppImage carries it only with
    `bundleMediaFramework`.
  - **The plugin ignores `assetProtocol.scope`.** Threat model: the frontend is first-party under
    `default-src 'self'`, and `asset://localhost` media is cross-origin, so a canvas it is drawn to is
    tainted. Residual risk is low; record it in `docs/architecture.md`.
- **Scope API.** `Scope::allow_file` only adds entries, and `forbid_file` would always beat a later
  `allow_file`. Accept a scope that grows during the session to cover the files the user opened.

Alternatives, ranked:

1. **Asset protocol.** Chosen above.
2. **Loopback HTTP server** (127.0.0.1, random port, token in the path). Gives real ranges and works
   on all three engines without Tauri's Linux plugin. Costs: a listening socket that other local
   processes can reach, `media-src http://127.0.0.1:*` in the CSP, and token and DNS-rebinding hygiene.
   Keep it as a contingency if the Linux plugin misbehaves.
3. **Custom URI scheme** (`register_asynchronous_uri_scheme_protocol`). Rejected:
   - WebKitGTK hands media URIs only to GStreamer, which has handlers just for allow-listed schemes,
     and Tauri's plugin covers only `asset`.
   - wry's own streaming example notes that on Linux the handler "will ALWAYS return empty headers",
     so there is no `Range` and a multi-GB file would be read whole.

Risks: there is no published per-engine test of multi-GB seeks through the 1 MB-capped handler on
WKWebView or WebView2. Run a 4–8 GB spike on Windows and macOS.

Sources: local `tauri-2.13.1/src/protocol/asset.rs`, `tauri-2.13.1/src/app.rs:2633-2734`, `tauri-2.13.1/src/scope/fs.rs:351-430`;
[Tauri 2.13 blog](https://v2.tauri.app/blog/tauri-2.13/); [tauri PR #14402, which moved the plugin to tauri-gstreamer-plugin on 2026-10-06](https://github.com/tauri-apps/tauri/pull/14402);
[WebKit bug 301092, `WEBKIT_GST_ALLOWED_URI_PROTOCOLS`](https://bugs.webkit.org/show_bug.cgi?id=301092);
[wry streaming example](https://docs.rs/crate/wry/0.48.0/source/examples/streaming.rs);
[Asset protocol scope docs, updated 2026-09-21](https://v2.tauri.app/security/asset-protocol/).

## Q3. Fallback when the webview cannot play the source

### How LosslessCut does it

LosslessCut runs on Electron/Chromium and uses `useHtml5ify.tsx` and `useFfmpegOperations.ts` on master.

- When the player fails it auto-converts (setting `enableAutoHtml5ify`, on by default) with one of
  these modes: `fastest` (FFmpeg-assisted playback); `fast`/`fast-audio-remux` (remux, "likely to
  fail"); `fast-audio` (remux video, encode audio); `slow`/`slow-audio` (400p encode with
  `libx264 -preset ultrafast -crf 28`, or `h264_videotoolbox` on macOS); `slowest` (`libx264 -crf 17`).
- `fastest` creates a silent FLAC dummy file for the timeline clock. It then runs one FFmpeg process
  per seek that live-transcodes to fragmented MP4 (`libx264 ultrafast -g 1 -tune zerolatency`) into
  Media Source Extensions (`compatPlayer.ts`, `createMediaSourceProcess`), with a 10 s
  first-chunk timeout.
- The export always comes from the original file; the proxy is only for preview. **Not portable to
  us:** it relies on GPL `libx264` and Chromium's MSE with H.264, while our sidecar is LGPL and
  WebKitGTK may lack H.264.

### Options for us, with a 2-hour, 1080p30 source (216k frames)

| Option | Time to first preview | Total cost | Smooth playback | Sidecar needs | Complexity |
|---|---|---|---|---|---|
| (a) Proxy: 360p VP9 realtime + Opus WebM (`-deadline realtime -cpu-used 8 -row-mt 1 -g 30`) | Minutes | **[estimate]** 6–15 min for H.264 sources (software decode is the bottleneck, ~300–600 fps); 30–60 min for 4K HEVC 10-bit | Yes | `libvpx` + `libopus` (both BSD, fine with LGPL), `swscale`, the H.264/HEVC/etc. decoders | Medium: job, progress, cancel, cache cleanup |
| (b) Thumbnail strip, audio-only preview, still frame | Seconds | Thumbnails from one `-skip_frame nokey` pass: **[estimate]** 10–40 s, mostly I/O; audio-only through `<audio>` on the same asset URL if its codec plays | No (stills only) | `mjpeg` encoder (native, LGPL), `swscale` | Low |
| (c) Frame at time t (`ffmpeg -ss t -i in -frames:v 1 -c:v mjpeg -f image2pipe -`) | 0.15–0.4 s for H.264 with a 2 s GOP; 1–3 s for 4K HEVC with long GOPs **[estimate]**: spawn about 30–80 ms on Windows, plus parsing a multi-MB `moov` for 2-hour MP4s, plus decoding from the keyframe to t | Per request | No | Same as (b) | Low; debounce and cancel stale requests through `JobRegistry` |
| (d) Live transcode into MSE (LosslessCut's `fastest`) | About 1 s per seek | Continuous CPU | Yes | `libvpx` realtime, a WebM muxer, a binary IPC channel | High. MSE codec support differs (VP9 MSE doubtful on macOS) |

**Recommendation:** ship (b) and (c) as the always-on fallback. They cover the splitter's real job
(placing markers on exact frames) and the converter's job ("preview/info only").

- (c) has two modes. While dragging, decode the keyframe only (`-skip_frame nokey`, about 100–200 ms).
  On release, decode the exact frame.
- (a) is an explicit user action, "Create preview copy (360p)", with progress and cancel.
  - The copy lives in the app cache, is added to the asset scope, and is deleted when the file
    closes. This matches LosslessCut's "conversion is for preview only".
  - It is gated on the FFmpeg build (researcher-01) gaining `libvpx` and `libopus`. If those are
    rejected, (b)+(c) still meet the converter's needs, and the splitter loses only smooth playback
    for unsupported files.
- Skip (d).

Runtime detection, in the video adapter:

- Set `src` with `preload="auto"` and `muted`.
- Playable: `loadeddata` fires and `videoWidth > 0` (and `requestVideoFrameCallback` fires once after
  `currentTime = 0`).
- Not playable: the `error` event (`MEDIA_ERR_SRC_NOT_SUPPORTED`/`DECODE`), `videoWidth === 0` when
  Rust's probe reports a video stream (Chromium dropped the track), or a 10 s timeout.
- For audio, compare the probed audio codec with a small allowlist per OS:
  `aac`/`mp3`/`opus`/`vorbis`/`flac`/`pcm` on Windows and macOS; on Linux, `opus`/`vorbis`/`flac`/`mp3`
  plus `aac` only when the playback probe succeeded. A dropped audio track cannot be detected
  reliably, so warn "audio not previewable" from the probe instead.

Sources: LosslessCut on GitHub ([useHtml5ify.tsx](https://github.com/mifi/lossless-cut/blob/master/src/renderer/src/hooks/useHtml5ify.tsx),
[useFfmpegOperations.ts](https://github.com/mifi/lossless-cut/blob/master/src/renderer/src/hooks/useFfmpegOperations.ts),
[compatPlayer.ts](https://github.com/mifi/lossless-cut/blob/master/src/main/compatPlayer.ts),
[main/ffmpeg.ts](https://github.com/mifi/lossless-cut/blob/master/src/main/ffmpeg.ts)),
[LosslessCut troubleshooting](https://losslesscut.app/docs/troubleshooting), [features](https://losslesscut.app/docs/features).

## Q4. Timeline UI for 2 hours and tens of thousands of keyframes

**Recommendation:** extend the existing wavesurfer adapter (`src/tools/mp3-splitter/waveform-adapter.ts`),
and add two plain canvas overlays outside the shadow DOM.

- **Driving the video.** wavesurfer 8.1.2 accepts `media?: HTMLMediaElement`. Pass the `<video>` so
  one element drives playback, the playhead and markers. Its `scroll` event reports
  `[visibleStartTime, visibleEndTime, scrollLeft, scrollRight]`, and `zoom` reports `minPxPerSec`
  (`dist/wavesurfer.d.ts`).
- **Audio.** Peaks still come from Rust (`compute_peaks`). For a file without audio, pass a flat
  peaks array and the duration.
- **Keyframe ticks.**
  - A viewport-sized `<canvas>` above the waveform, with `pointer-events: none`, redrawn on
    `scroll`/`zoom`/`redraw`.
  - Keyframes arrive from Rust as a sorted `Float64Array`. Binary-search the visible window.
  - When ticks would be closer than about 3 px, draw a density band instead of individual ticks.
  - Cost per redraw is about O(visible ticks). 30k keyframes is trivial.
  - **Never make keyframes Regions:** each Region is a DOM node in the shadow root.
- **Thumbnail strip.** A second viewport canvas with JPEG bytes from Rust over IPC (`tauri::ipc::Response`
  returns an `ArrayBuffer`) and drawn with `createImageBitmap(blob)`.
  - This avoids `<img>`, so no `img-src blob:`/`asset:` is needed and the CSP stays unchanged.
    **[unverified]**: check that `createImageBitmap` on a Blob produces no CSP violation in
    `window.cspViolations` in an E2E build.
  - Thumbnails can be fetched lazily for the visible range.
- **Zoom limit.** `maxZoom` (8,000,000 px divided by duration) gives about 1,111 px/s for 2 h, about
  37 px per frame at 30 fps: enough to place a marker on a single frame.
- **Why not a custom canvas timeline:** marker dragging, keyboard and focus handling, zoom and scroll,
  playback sync, theme colours, the CSP nonce and the `clickWaveformAt` E2E helper all exist already;
  rewriting them is the larger and riskier change (DRY). The cost of reuse: the overlays must follow
  wavesurfer's `scroll` event exactly, never the shadow DOM's `scrollLeft`.

Risk: with an unplayable video, wavesurfer still needs a working media element for its clock. Use
`<audio>` on the same asset URL when the audio plays. Otherwise spike an element that has no source:
per the HTML spec, `currentTime` then returns the default playback start position. Wavesurfer's
behaviour in that case is **[unverified]**.

## Q5. Frame-accurate seeking and keyframe snapping

- **`requestVideoFrameCallback` is available on every engine.** Chromium 83+ (WebView2), Safari 15.4+
  (WKWebView), and WebKitGTK, where `UnifiedWebPreferences.yaml` defaults it to `true` for
  `USE(GSTREAMER)` (status `mature`; landed in WebKit bug 233541, 2021).
  - `metadata.mediaTime` is the PTS of the frame on screen. Show it as the current frame time,
    converted to a frame index with Rust's frame table.
  - Feature-detect it and fall back to `timeupdate`.
- **Seeking to frame n:** set `currentTime` to the frame's PTS plus half a frame duration. The exact
  boundary can show the previous frame because of float rounding. Then wait for the
  `requestVideoFrameCallback` and check it. All three engines do accurate seeks for `currentTime`
  (Chromium by default, WebKit with zero tolerance, GStreamer with `GST_SEEK_FLAG_ACCURATE`).
- **Scrubbing:** use `fastSeek()` (keyframe seek) where it exists (WebKit; Chromium has none).
- **Source of truth.** One Rust pass, `ffmpeg -i in -map 0:v:0 -c copy -f framecrc -`, uses no decode
  and is I/O-bound (**[estimate]** 5–30 s for a few GB). It prints every packet's `pts` in the stream
  timebase (`#tb` header) and flags non-keyframes with `F=0x..` (`libavformat/framecrcenc.c`). The
  sidecar already ships `framecrc`; it needs the video demuxers and parsers. Sort the PTS values for
  the frame table (handles B-frames and VFR); keyframes are the packets without `F=`. Normalise all
  times to the first video PTS so they match the webview's `currentTime = 0`.
- **Snapping for a lossless cut:** the start snaps to the last keyframe at or before the marker, which
  is what `-ss` before `-i` with `-c copy` does and what LosslessCut documents. Draw a ghost tick at
  that keyframe with the delta ("starts 1.27 s earlier") and offer previous/next-keyframe shortcuts.
  Precise mode keeps the exact frame index.
- **Risks:** container start offsets and edit lists (MP4 edit lists are applied by both FFmpeg and
  browsers, but MPEG-TS or odd MKV start times can shift; add one E2E check comparing the
  `requestVideoFrameCallback` `mediaTime` with Rust's frame table). Open-GOP HEVC (CRA) and H.264
  recovery-point keyframes may be flagged as key yet not be clean cut points.

Sources: [caniuse requestVideoFrameCallback](https://caniuse.com/mdn-api_htmlvideoelement_requestvideoframecallback),
[WebKit UnifiedWebPreferences.yaml](https://github.com/WebKit/WebKit/blob/main/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml),
[WebKit bug 233541](https://bugs.webkit.org/show_bug.cgi?id=233541),
[FFmpeg framecrcenc.c](https://github.com/FFmpeg/FFmpeg/blob/master/libavformat/framecrcenc.c).

## Q6. E2E feasibility and what to assert

Runner facts as of 2026-12-07:

- **ubuntu-22.04 (image 20261207).** Ships `xvfb` but no GStreamer or WebKit. Our setup installs
  `libwebkit2gtk-4.1-dev`, which brings in plugins base and good, enough for VP9/Opus/WebM/MKV.
  H.264/AAC needs `gstreamer1.0-libav`.
- **windows-latest = Server 2025.** Edge/WebView2 158, no GPU. H.264 may fall back to Chromium's
  software decoder. Whether Media Foundation (and with it AAC) is present on Server is **[unverified]**.
- **macos-latest = macOS 26 arm64 VM** (Safari 27.2 on the macOS 15 image).

Linux blocker found in the source:

- `pnpm build:e2e` runs `tauri build --debug --no-bundle`. That binary is neither packaged nor
  `cfg(dev)`, so `app.rs` does not set `GST_PLUGIN_PATH`, and the CLI extracts
  `libgsttauriasset.so` only during `tauri dev` and when bundling (`gst_plugin.rs`).
- **asset:// video therefore will not play in today's Linux E2E build.** The MP3 specs never assert
  playback, which is why nobody noticed.
- Fix, in CI only: obtain the plugin once and export `GST_PLUGIN_PATH` before running wdio. Either
  build it from tauri-gstreamer-plugin with `cargo build --release`, or run a deb bundle, which
  extracts it to the tools directory.

Plan per OS:

| | Windows (blocking) | Linux (blocking) | macOS (non-blocking) |
|---|---|---|---|
| Extra setup | none | keep `gstreamer1.0-plugins-good`; add `gstreamer1.0-gl`; set `GST_PLUGIN_PATH` to the asset plugin; check with `gst-inspect-1.0 vpxdec matroskademux opusdec` so a missing plugin fails loudly | none |
| `vp9-opus.webm` (10 s, 320×180, 1 s GOP) | Plays: assert `loadeddata`, `videoWidth == 320`, seek to frame n and check `requestVideoFrameCallback` `mediaTime`, `play()` while muted and `currentTime` advances | same | same; avoid long waits on playback (runner occlusion, wdio #540) |
| `h264-aac.mp4` | Assert plays, once the Media Foundation question is settled; until then non-blocking | Expect the fallback, since CI does not install libav (mirrors a minimal install) | Assert plays |
| `mpeg4.avi` (MPEG-4 Part 2 + MP3) | Expect the fallback UI and an FFmpeg still frame | same | same |

Rules for stable tests:

- Use media state only, never screenshots: under Xvfb or llvmpipe, frames may render black even
  though decoding works. Keep fixtures muted or video-only, because runners have no audio server.
- wry enables autoplay by default (`--autoplay-policy=no-user-gesture-required` on WebView2), so
  `play()` from an injected script is allowed.
- No WebdriverIO or embedded-driver issues specific to `<video>` were found. The known ones (macOS
  eval repeats, #1075; shadow-host clicks) already have workarounds in `e2e/helpers/app.ts`.
- Generate fixtures with a full FFmpeg in a script, as `scripts/fixtures/generate-mp3-fixtures.sh`
  does, and commit them small.

Sources: [runner image Ubuntu 22.04](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2204-Readme.md),
[Windows 2025](https://github.com/actions/runner-images/blob/main/images/windows/Windows2025-Readme.md),
[runner-images README labels](https://github.com/actions/runner-images); [tauri-cli gst_plugin.rs](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-cli/src/interface/rust/gst_plugin.rs),
[tauri-bundler gst_plugin.rs](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/linux/gst_plugin.rs);
local `wry-0.58.2/src/webview2/mod.rs:349`.

## Q7. Linux packaging

What Tauri does:

- deb and rpm bundles install `libgsttauriasset.so` to `/usr/lib/<productName>/gstreamer-1.0`. They
  declare only the dependencies you configure (`bundle.linux.deb.depends`/`recommends`,
  `bundle.linux.rpm.depends`/`recommends`), plus WebKit, which brings in plugins base and good.
- The AppImage copies the plugin only with `bundleMediaFramework`. The linuxdeploy GStreamer step
  then copies **every** file in the build machine's `/usr/lib/<arch>-linux-gnu/gstreamer-1.0`, with
  no filter. The `GSTREAMER_INCLUDE_BAD_PLUGINS` switch is documented but never read.
- Its AppRun hook sets `GST_PLUGIN_SYSTEM_PATH_1_0` to the bundled directory, so **host plugins (for
  example the user's libav) are never used**.
- Tauri's docs give the size as "from the 2-6 MB range to 70+ MB".

Recommendation:

- **deb:** `depends: ["gstreamer1.0-plugins-good"]` (explicit, since MP3 `mpg123` and VP9 need it) and
  `recommends: ["gstreamer1.0-libav", "gstreamer1.0-gl"]`. Recommending libav is not distribution, so
  there is no licence burden; it turns on H.264, AAC and HEVC where the distro allows.
- **rpm:** `depends: ["gstreamer1-plugins-good"]` and `recommends: ["gstreamer1-plugin-libav"]`. On
  Fedora this libav build has no H.264/HEVC, so document RPM Fusion in the help text.
- **AppImage:**
  - Turn on `bundleMediaFramework`. Without it, today's AppImage cannot play `asset://` audio either.
  - Build on a clean ubuntu-22.04 job, or point `GSTREAMER_PLUGINS_DIR` at a curated directory,
    whichever works **[unverified]**: whether the variable reaches linuxdeploy through the Tauri
    bundler.
  - Allow only base, good and gl, and fail the release if the AppDir contains `libgstlibav*`,
    `libgstx264*`, `libgstopenh264*` or `libgstfdkaac*`.
  - Result: VP8/VP9/Opus/Vorbis/FLAC/MP3 in WebM/MKV/MP4/Ogg play. H.264/HEVC/AAC go to the fallback.
- **Licences:** base and good are LGPL-2.1+; add them to the third-party notices and to the source
  offer already used for FFmpeg. Do not bundle these three:
  - gst-libav wraps the distro's libavcodec, which Ubuntu builds `--enable-gpl` with x264/x265.
    Bundling it ships GPL binaries plus H.264, HEVC and AAC decoders that carry patent risk.
  - ugly: GPL plus patents (x264, a52, mpeg2dec).
  - bad: mixed licences and patent-encumbered (openh264 binary terms, fdkaac).

Sources: [Tauri AppImage docs](https://v2.tauri.app/distribute/appimage/),
[bundler linuxdeploy.rs](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/linux/appimage/linuxdeploy.rs),
[bundled linuxdeploy-plugin-gstreamer.sh](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/linux/appimage/linuxdeploy-plugin-gstreamer.sh),
[upstream plugin script](https://github.com/linuxdeploy/linuxdeploy-plugin-gstreamer),
[bundler debian.rs](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/linux/debian.rs),
[Fedora gstreamer1-plugin-libav](https://packages.fedoraproject.org/pkgs/gstreamer1-plugin-libav/gstreamer1-plugin-libav).

## Trade-off summary

| Decision | Chosen | Runner-up | Why the chosen one wins | Adoption risk |
|---|---|---|---|---|
| File transport | Asset protocol | Loopback HTTP | Already in use, scoped on Windows/macOS, no open port; Tauri 2.13 now supports media on Linux | Linux plugin is new (2026-10/12, Apache-2.0, tauri-apps owned); E2E needs manual `GST_PLUGIN_PATH` |
| Fallback | Stills, thumbnails, audio (+ optional VP9 proxy) | MSE live transcode | Instant, LGPL-only, works on every engine | Proxy needs libvpx/libopus in the sidecar; encode times are estimates |
| Timeline | wavesurfer + canvas overlays | Custom canvas | Reuses tested markers, a11y, CSP nonce, E2E helpers | Overlay/scroll sync; clock when no media plays |
| Frame truth | Rust framecrc table | Webview `currentTime` | Deterministic, handles VFR and B-frames | Start offset and edit-list differences |
| Linux codecs | Recommends libav; AppImage base+good only | Bundle libav | Avoids GPL and patent redistribution | AppImage users get the fallback for H.264 |

## Limitations

- No webview was run; engine behaviour comes from source, vendor docs and bug threads. Encode,
  decode and frame-at-time timings are estimates, not benchmarks.
- macOS codec support inside a sandboxed or notarised WKWebView (as opposed to Safari) was not tested.
- How proxy and thumbnail generation fit the FFmpeg build (decoders, `swscale`, `libvpx`, `libopus`,
  binary size) belongs to researcher-01 and is not sized here.

## Unresolved questions

1. Does WebView2 on the Windows Server 2025 runner (no GPU) decode H.264 **and AAC**, or does AAC need
   Media Foundation, which may be absent on Server? This decides whether the MP4 fixture blocks on
   Windows.
2. Which is the simplest reliable way to get `libgsttauriasset.so` onto `GST_PLUGIN_PATH` in Linux
   E2E: build it from tauri-gstreamer-plugin, or run a deb bundle step? And does `xvfb` plus llvmpipe
   need extra Mesa packages for WebKitGTK video?
3. Does `GSTREAMER_PLUGINS_DIR` reach linuxdeploy through `tauri build --bundles appimage`, so the
   AppImage plugin set can be curated?
4. Is the optional VP9/Opus preview proxy in scope for v1? It requires `libvpx` and `libopus` in the
   sidecar (sidecar size, and a licence review of BSD components). Product owner and researcher-01 to
   decide.
5. With 1 MB-capped range responses, do WKWebView and WebView2 seek smoothly in 4–8 GB files? Needs a
   one-day spike before committing.
6. How does wavesurfer 8.1.2 behave when its `media` element never loads (the fallback mode clock)?
7. Does `createImageBitmap(Blob)` stay clean in `window.cspViolations` under the release CSP on all
   three engines?
