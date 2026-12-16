# Phase 9 report: E2E and CI

Date: 2026-12-16. Branch `video-tools`. Status: completed. CI is green on every job.

## What was built

- **Fixtures.** `scripts/fixtures/generate-e2e-media-fixtures.sh` makes three files with the
  published LGPL video sidecar. They are in `crates/media-core/tests/fixtures/video/`:
  - `vp9-opus.webm`: 10 s, 320x180, keyframe every second, 246 KB.
  - `audio-first.webm`: the audio starts 0.5 s before the video.
  - `tagged-cover.flac`: a title, an artist and cover art.
  The AV1, AAC, MP3, WAV and Opus inputs the plan listed are already generated inside
  `convert_integration.rs`, so none were committed.
- **Helpers.**
  - `e2e/helpers/video.ts`:
    - reads the preview's media state and the timeline position;
    - records presented frames with `requestVideoFrameCallback`;
    - fetches Rust's frame table through the app's `frame_table` command and decodes it with
      `decodeFrameTable`.
  - `e2e/helpers/media.ts` probes the written files with the bundled video sidecar: container,
    codecs, cover art, title, duration, and video packets with their keyframe flag and CRC.
  - `e2e/helpers/app.ts` gained `openTool`, `openFile` per tool, `outputsIn` by extension,
    `option` for radio groups and `convertAndWait`. The existing MP3 specs are unchanged.
  - The specs call `media-time.ts`, `frame-navigation.ts` and `format.ts` directly;
    `e2e/tsconfig.json` maps `@/`.
- **Specs** (all assert that the CSP blocked nothing):

  | Spec | What it proves |
  | --- | --- |
  | `video-splitter-playback` | WebM: `loadeddata`, 320x180, step to frame 53 confirmed by the presented frame and the position read-out, muted play. H.264 MP4: plays on Windows and macOS, falls back on Linux CI |
  | `video-splitter-time-origin` | After stepping, the presented `mediaTime` maps to the named frame through `media-time.ts`. Files: `audio-first.webm` (everywhere), `audio-first.mkv` (Windows), `h264-no-editlist.mp4` (Windows and macOS) |
  | `video-splitter-fallback` | The AVI falls back to an exact still decoded on a canvas, then a preview copy is made and plays |
  | `video-splitter-lossless` | H.264 MP4 cut in thirds: shifts shown ("up to 0.68 s"), parts start at 0, 1 and 2 s. Each part is MP4 with H.264 and AAC, and its first packet is the source keyframe, matched by CRC |
  | `video-splitter-precise` | VP9 cut at frames 83 and 167. Each part starts within one frame and holds its planned frame count, ±1 |
  | `video-splitter-cancel` | Cancelling a 100-part precise split leaves no partial file. The conflict prompt: "Go back" writes nothing; "Replace" writes a real WebM |
  | `media-converter-video` | WebM to VP9 WebM: 720p is disabled, output probed. MKV to MP4 remux is offered but not chosen; once run, its packets equal the source's |
  | `media-converter-audio` | Video to Opus. FLAC to MP3 keeps the title and the cover |
  | `media-converter-encoders` | H.264 and HEVC each show their framework, or "Unavailable" with the reason |

- **CI, Linux E2E job.**
  - It installs `gstreamer1.0-gl` and `gstreamer1.0-tools`, keeps `plugins-good`, and does not
    install gst-libav.
  - It downloads `libgsttauriasset.so` from `gst-plugin-tauri-v0.0.2`, checks its pinned SHA256,
    and sets `GST_PLUGIN_PATH`. This is the same release the Tauri CLI bundles.
  - `gst-inspect-1.0` must find `vp9dec matroskademux opusdec tauriasset`, or the job fails.
- **Docs.** In `docs/development.md`: the fixtures, the video helpers, and how to play
  `asset://` media in the Linux E2E build.
- **No app code changed.** E2E found no bug.

## Deviations

- **Plugin source.** The first try was a deb bundle step. It extracted the plugin (run
  49742670301), but `tauri bundle` also patched the test binary's bundle type to "deb". CI
  therefore downloads the release that the bundle step fetches, pinned by hash. The
  `ci.yml` comment names two fallbacks: the deb bundle, and building the plugin from source at
  commit `17eb91d`.
- **`vpxdec` is not a GStreamer element.** The vpx plugin provides `vp8dec` and `vp9dec`, as
  checked in an `ubuntu:22.04` container. The check uses `vp9dec`.
- **H.264 on Windows is now blocking.** The Windows Server runner played H.264 with AAC in CI,
  which settles the open question. A fallback there is now a failure, not a skip.
- **One extra fixture**, `audio-first.webm`. Without it the time-origin check would not run on
  Linux, where H.264 never plays.

## CI runs

| Run | Head | Result |
| --- | --- | --- |
| 49739397030 | `5223347` (before this phase) | Green. Its `unit (macos)` job ran `encodes_mp4_with_the_operating_systems_h264_encoder ... ok` |
| 49742670301 | `b8c3551` | `e2e (linux)` failed at the GStreamer check (`vpxdec`); `e2e (windows)` and `e2e (macos)` passed 16 of 16 spec files. Cancelled by the next dispatch while the non-blocking `unit (linux-arm64)` job was still running |
| 49745966219 | `91369d7` | Every job green: `e2e (windows)`, `e2e (linux)` and `e2e (macos)` passed 16 of 16 spec files; `unit (macos)` ran the OS encode |
| 49747450511 | `884944b` (docs and plans on top) | Every job green; all three E2E jobs passed 16 of 16 spec files |

What CI showed per webview:

- **Windows Server 2025:**
  - H.264 and AAC play;
  - the H.264 encoder works through Media Foundation;
  - the HEVC encoder does not, and the reason is shown.
- **Linux:**
  - VP9 and Opus play through the asset plugin under Xvfb;
  - H.264 falls back;
  - with no VAAPI device, both OS encoders are unavailable, and the reason is shown.
- **macOS:**
  - everything plays except Matroska, and the `audio-first.mkv` case is skipped;
  - VideoToolbox encodes H.264 and HEVC;
  - frame seeks land on the named frame. This settles the macOS seek spike from phase 7.
- **All three webviews:** the release CSP allows `createImageBitmap` of FFmpeg stills, which
  settles the other phase 7 spike.
- **`requestVideoFrameCallback`** exists in all three webviews, so no spec fell back to reading
  `currentTime` after a seek.

## Local checks (Windows)

- Build and E2E: `pnpm build:e2e`, then `pnpm test:e2e`. All 16 spec files pass: the 7
  existing ones and 9 new ones.
- Static checks pass: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm spec:validate`.

## Close-out

- `plans/reports/scenario-test-map.md`: each of the 66 scenarios in both changes maps to named
  tests. Every cited `file::name` was checked against the source. Three things remain manual:
  a real full disk, dropping files, and an hour-long video end to end.
- OpenSpec tasks ticked:
  - `add-video-splitter` 6.1. Task 4.2 was already ticked by the About credits commit
    `e6c51cf`.
  - `add-media-converter` 2.4 and 5.1.
  - Every task in both changes is now ticked, and `pnpm spec:validate` passes.
- **Not archived.** Phase 10 owns the About credits that task 4.2 depends on and the release
  hand-off; archive both changes after it.
