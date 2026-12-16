# Phase 8 report: media converter UI

Date: 2026-12-16. Branch `video-tools`. Status: completed.

## What was built

The media converter screen in `src/tools/media-converter/`, from the approved design:

- **Opening a file.** It opens by button, drop or Ctrl+O, one file at a time. The file bar
  shows the container, the duration, each stream with its codec, tags and cover art.
- **Formats.** Video sources offer Video or Audio only; an audio file offers audio only, with
  the reason. Remuxes come first, marked "Lossless, instant", and are never the default.
- **Codecs.** Each codec row shows its encoder, or why it can't be used: unavailable,
  doesn't suit this file, or not checked (with "Check again"). When no MP4 encoder works, a
  note points to WebM.
- **Resolution and quality.** Resolutions above the source are disabled and the help line says
  why ("Never upscaled"). Each quality has its one-line explanation.
- **Output.** The folder and a file name with its extension as a fixed suffix. A name that is
  the source shows an error and disables Convert.
- **Running.** The shared one-file conflict prompt, then progress with cancel. The result shows
  size, duration and "Show in folder", and each failure has its own dialog.

Every option list is a roving radio group. Unavailable options stay focusable with
`aria-disabled` and `aria-describedby`. Late answers carry their file session, encoder check,
plan request or job id. The phase file's implementation notes hold the design decisions.

## Changes outside `src/tools/media-converter/`

| Change                                                                                                                                       | Why                                                                                                         | Test                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Target::Video.audio: Option<AudioCodec>` (`crates/media-core/src/convert/{target,exec}.rs`), validated against `VideoFormat::audio_codecs` | The spec allows MKV with any of the video and audio codecs, and the design lists AAC and Opus for MKV. Before this change the audio codec was always paired with the video codec. | `mkv_takes_either_audio_codec_and_mp4_only_aac`, `formats_pair_video_and_audio_codecs`                  |
| `ConversionResult.durationSecs` (`src-tauri/src/commands/media_converter.rs`), read back from the written file                               | The result must show the output's duration                                                                  | `converts_after_a_confirmed_replacement_only` (within 0.1 s of the source), `requests_and_reports_use_the_frontend_shapes` |
| `codecLabel`/`containerLabel` moved to `src/tools/shared/media-labels.ts`                                                                    | Both video tools use them; the video splitter changed imports only                                          | `media-labels.test.ts`                                                                                  |
| `ConflictDialog` `single` option                                                                                                             | The design's "Replace {name}?" wording for one file; the splitters' wording is unchanged                   | page tests                                                                                              |
| `pickMediaFile` (`src/lib/ipc/system.ts`), `formatSize` (`src/lib/format.ts`)                                                               | Video-or-audio picker; result size                                                                          | page tests, `format.test.ts`                                                                            |
| `docs/architecture.md`                                                                                                                       | `execute_conversion` now returns the output's size and duration                                             | —                                                                                                       |

## Scenario to test

All in `src/tools/media-converter/media-converter-page.test.tsx` unless named otherwise.

| Scenario                       | Test                                                                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Open a video                   | shows the container, duration, streams and resolution of a video                                                                            |
| Not a media file               | says a file cannot be read, and changes nothing else                                                                                         |
| Audio-only source              | offers only audio formats for an audio-only file; reducer: offers an audio-only file audio formats only                                      |
| Convert to WebM                | converts to WebM with VP9 at 720p, balanced                                                                                                  |
| Never upscale                  | never upscales: 1080p and 2160p are disabled for a 720p source; reducer and format-options never-upscale tests                              |
| Extract the soundtrack         | extracts the soundtrack of a video as Opus                                                                                                   |
| FLAC to MP3 with cover art     | converts a tagged FLAC with cover art to MP3, keeping both                                                                                   |
| MKV to MP4 remux               | offers a lossless remux from MKV to MP4 without selecting it, and copies the streams                                                         |
| Codecs that do not fit         | offers no remux to a container the streams do not fit                                                                                        |
| No H.264 encoder               | shows H.264 disabled with the missing system encoder, and points to WebM; `codec-picker.test.tsx`: points to WebM when no MP4 encoder works |
| Encoder busy                   | says H.264 could not be checked because it was busy, and checks again on request                                                             |
| Same format in the same folder | names a same-format output in the source's folder “(converted)”                                                                              |
| Source chosen as the output    | refuses the source's own name before anything is written; says the source would be overwritten when Rust refuses it after a confirmed replacement |
| Confirm replacement            | asks before replacing an existing file, and going back writes nothing                                                                        |
| Cancel a conversion            | shows the percentage, and cancelling leaves no file                                                                                          |
| Disk becomes full              | says the disk is full and that no partial file remains                                                                                       |
| Conversion finished            | shows the size and duration when finished, and opens the folder                                                                              |
| Specific error messages        | names a missing file and an unavailable video engine; writes to a folder the user chooses, and says when it is not writable; names an engine failure and a name that appeared after confirming; the disk-full, encoder-failed and source-overwrite tests |
| Encoder fails on this file     | says the operating-system encoder failed on this file and suggests WebM                                                                      |
| Convert with the keyboard only | opens a file, chooses WebM and converts with the keyboard alone; `codec-picker.test.tsx`: moves onto an unavailable codec with the arrows but never chooses it |

Behind the UI, the actual files (no partial file, tags kept) are proven by media-core's
`convert_integration.rs`. The E2E proof on the real app belongs to phase 9.

## Checks (Windows, local)

| Check                | Result                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm test`          | pass: 26 files, 299 tests (media converter: 4 files, 68 tests)                                                |
| `pnpm typecheck`     | pass                                                                                                          |
| `pnpm lint`          | pass                                                                                                          |
| `pnpm format:check`  | pass                                                                                                          |
| `pnpm rust:test`     | pass, both engine variables set (`MEDIA_CORE_FFMPEG_VIDEO` = the local GPL build, used only for tests)        |
| `pnpm rust:lint`     | pass                                                                                                          |
| `pnpm rust:fmt`      | pass                                                                                                          |
| `pnpm spec:validate` | pass                                                                                                          |

## Open points

- The design names the left-out streams precisely ("1 subtitle stream (ASS)"). The probe only
  counts them, so the captions use Rust's wording, "1 other stream (subtitles or data)".
- The screen has not run in the real app: the video sidecar is not published yet (phase 3).
  Phase 9's E2E specs cover it on the real app.
