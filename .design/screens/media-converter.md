# Screen: media converter

Spec: `openspec/changes/add-media-converter/specs/media-converter/spec.md`. Mockup:
[`../mockups/media-converter.html`](../mockups/media-converter.html). Rules:
[`../DESIGN.md`](../DESIGN.md). Reuses the [MP3 splitter](mp3-splitter.md)'s header, file bar,
drop target, alerts and dialogs.

## Layout at 1200 × 800

```
┌ Header ──────────────────────────────────────────────────────────────────────────┐
│ Media Converter                                                [Open file…]      │
│ Convert video and audio between formats.                                         │
├ File bar ────────────────────────────────────────────────────────────────────────┤
│ ▣ clip.mkv   MKV · 0:12:34.567 · H.264, 1920 × 1080 · AAC, stereo · 1 subtitle stream│
├ Format panel ───────────────────────────┬ Settings panel ─────────────────────────┤
│ Output              [Video][Audio only] │ Video codec                              │
│ Format                                  │ (•) H.264                Media Foundation│
│ ( ) Remux to MP4 (Lossless, instant)    │ (⊘) HEVC                      Unavailable│
│     Copies H.264 and AAC unchanged.     │     This computer has no working HEVC …  │
│     Leaves out: 1 subtitle stream (ASS).│ Audio codec                              │
│ ( ) Remux to MKV (Lossless, instant)    │ AAC (the only audio codec in MP4)        │
│ (•) MP4   H.264 or HEVC video, AAC audio│ Resolution                               │
│ ( ) WebM  VP9 or AV1 video, Opus audio  │ [Same as source][⊘2160p][1080p][720p][480p]│
│ ( ) MKV   Any of those codecs           │ Never upscaled: 2160p is above …         │
│                                         │ Quality ( ) High  (•) Balanced  ( ) Small│
├ Output bar ─────────────────────────────┴──────────────────────────────────────────┤
│ Folder [D:\Videos            ][Change…]   File name [clip      ][.mp4]   [Convert] │
└───────────────────────────────────────────────────────────────────────────────────┘
```

- **File bar:** container, duration, then each stream: "H.264, 1920 × 1080" for video, "AAC,
  stereo" for audio, a count for other streams. Audio-only files show the music icon, sample rate
  and channels, "Tags" when tagged, and the cover thumbnail when present (as MP3).
- **Format panel** (left half): title "Output" with the output-kind switch, then the format list.
  - Output kind: "Video" / "Audio only". For an audio-only source, "Video" stays visible but
    unavailable (ban icon), with the help line "This file has no video, so only audio formats are
    offered."
  - Video formats, in this order: every remux the source fits (one row per container, each with
    the "Lossless, instant" badge and a caption naming the copied codecs and any stream left out),
    then MP4, WebM, MKV with one-line captions. Remux rows are never selected by default.
  - Audio formats: MP3, AAC (M4A), WAV, FLAC, Opus, each with one line. When the source has cover
    art, MP3, M4A and FLAC say "Keeps tags and cover art"; the others say "Keeps tags".
- **Settings panel** (right half), for the chosen video format:
  - Video codec list (MP4: H.264, HEVC; WebM: VP9, AV1; MKV: all four). Each row names the encoder
    on the right ("Media Foundation", "VideoToolbox", "VAAPI", "libvpx", "SVT-AV1").
  - Audio codec: one fixed line for MP4 (AAC) and WebM (Opus); a two-row list (AAC, Opus) for MKV.
  - Resolution: "Same as source", 2160p, 1080p, 720p, 480p as a segmented radio group. Options
    above the source are unavailable with a ban icon; the help line says "Never upscaled: {list} {is
    / are} above the source's {height}p. The aspect ratio is kept."
  - Quality: High "Closest to the source; largest file.", Balanced "Good quality at a moderate
    size." (default), Small "Smallest file; some loss you may notice."
  - For audio formats only Quality shows. For FLAC a caption above it says "FLAC is lossless at
    every level; the level changes only file size and encoding speed." WAV shows "WAV is
    uncompressed; there is no quality setting." instead of the group.
  - With a remux chosen, the panel holds one note instead: "**Remux to MP4** copies the H.264
    video and AAC audio unchanged, so codec, resolution and quality don't apply. It takes seconds
    and loses nothing. Leaves out: 1 subtitle stream (ASS), which MP4 can't hold."
- **Output bar** (full width, always visible): Folder (read-only field and "Change…"), File name
  (editable base name with the extension as a fixed suffix), and "Convert" (the one primary
  button). A reason appears under Convert when it is disabled.

## Layout at 960 × 640

- The two panels stay side by side at half width each; captions wrap and the resolution switch
  wraps to two lines. Each panel scrolls inside when its content is taller than the space.
- The file bar and the output bar never scroll away, so Convert stays visible.
- Nothing scrolls horizontally.

## Default choices

Video source: MP4 when an MP4 encoder works, otherwise WebM; first available codec in the list;
"Same as source"; Balanced. Audio-only source, or "Audio only" chosen: MP3, Balanced. Remux is
never the default. The user confirmed the MP4-else-WebM default on 2026-12-16.

Remux is offered only to a container other than the source's: remuxing an MKV to MKV would copy
the file unchanged. The mockup's "Remux to MKV" row for an MKV source is therefore not built.

## Unavailable options

Format, codec, resolution and output-kind options that cannot be used stay in their list:

- They keep their place and use `--muted-foreground` text on a `--muted` row (no opacity), with a
  ban icon where the radio dot would be.
- The reason is written under the name, and the element has `aria-disabled="true"` and
  `aria-describedby` pointing at the reason. Arrow keys move onto it (so the reason is read) but do
  not select it.

| Codec state         | Row                                                                                                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checking            | Spinner instead of the dot, "Checking…" on the right; the group header shows "Checking encoders…"; Convert disabled with "Waiting for the encoder check."                                             |
| Available           | Radio dot, codec, encoder name on the right                                                                                                                                                           |
| Missing or failed   | Ban icon, "Unavailable", reason naming the system encoder: "This computer has no working HEVC encoder in Media Foundation." / "No working H.264 encoder: VAAPI found no supported graphics hardware." |
| Doesn't suit source | Ban icon, "Doesn't suit this file", for example "This encoder takes 8-bit video only; this file is 10-bit."                                                                                           |
| Inconclusive        | Warning icon, "Not checked", "The check was inconclusive: the encoder was busy." (or "…timed out."), and a "Check again" button beside the row                                                        |
| No MP4 encoder      | Under MP4's codec list, a warning note: "No MP4 encoder works on this computer. WebM works everywhere and plays in browsers and most players." with "Use WebM"                                        |

## States

| State                       | What the user sees                                                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty                       | Drop target: "Drop a video or audio file here", "Open file…" (primary), "One file at a time."                                                                                                                             |
| Several files dropped       | Warning alert "Drop one file at a time": "The media converter opens one file at a time. Nothing was opened."                                                                                                              |
| Ready, video source         | As in the layout                                                                                                                                                                                                          |
| Ready, audio-only source    | File bar with music icon and cover; "Video" unavailable; audio formats only                                                                                                                                               |
| Checking encoders           | Codec rows "Checking…"; Convert disabled                                                                                                                                                                                  |
| Remux chosen                | Settings panel shows the remux note                                                                                                                                                                                       |
| Name is the source          | Name field in error: "This is the source file, which is never overwritten. Choose another name or folder." Convert disabled                                                                                               |
| Name exists                 | On Convert: dialog "Replace {name}?" "A file with this name already exists in {folder} and will be replaced." with "Go back" and "Replace file" (destructive)                                                             |
| Converting                  | Modal "Converting {file}", "Writing {name} · {codec} · {resolution} · {quality}", progress bar with percentage, "Cancel"                                                                                                  |
| Finished                    | Dialog with success icon "{name} written": Size, Duration, Folder; "Show in folder" (primary), "Close"                                                                                                                    |
| Cancelled                   | Dialog "Conversion cancelled": "No file was written, and no temporary file was left."                                                                                                                                     |
| Errors, file                | Inline alerts: "Can't read this file" ("…is not a media file. Nothing else changed."), "File not found", "Video engine unavailable" (with its reason), "Folder is not writable"                                           |
| Errors, during a conversion | Dialogs: "The {codec} encoder failed on this file" (suggests WebM, "Use WebM"), "The disk is full", "The conversion failed in the media engine", "A file with this name appeared", "This would overwrite the source file" |

## Scenario coverage

| Scenario                       | State or element that shows it                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open a video                   | File bar: "MKV · {duration} · H.264, 1920 × 1080 · AAC, stereo"                                                                                            |
| Not a media file               | "Can't read this file" alert; the open file and settings are unchanged                                                                                     |
| Audio-only source              | "Video" unavailable with its reason; audio formats only                                                                                                    |
| Convert to WebM                | 960 × 640 view: WebM, VP9, 720p, Balanced                                                                                                                  |
| Never upscale                  | 720p source: 1080p and 2160p unavailable, "Never upscaled: …"                                                                                              |
| Extract the soundtrack         | "Audio only" from a video, Opus chosen                                                                                                                     |
| FLAC to MP3 with cover art     | Audio-only source with cover; MP3 "Keeps tags and cover art"                                                                                               |
| MKV to MP4 remux               | "Remux to MP4" row with "Lossless, instant", not selected; remux note when chosen                                                                          |
| Codecs that do not fit         | VP9 and Opus source: Remux to WebM and MKV only, no Remux to MP4                                                                                           |
| No H.264 encoder               | H.264 unavailable with the system-encoder reason, and the "Use WebM" note                                                                                  |
| Encoder busy                   | H.264 "The check was inconclusive: the encoder was busy." with "Check again"                                                                               |
| Same format in the same folder | File name "clip (converted)" + ".mkv"                                                                                                                      |
| Source chosen as the output    | Name field error and disabled Convert; if the backend refuses at placement, the "This would overwrite the source file" dialog ("…the source is unchanged") |
| Confirm replacement            | "Replace {name}?" dialog; "Go back" writes nothing                                                                                                         |
| Cancel a conversion            | "Conversion cancelled" dialog                                                                                                                              |
| Disk becomes full              | "The disk is full" dialog                                                                                                                                  |
| Conversion finished            | "{name} written" dialog with size, duration and "Show in folder"                                                                                           |
| Encoder fails on this file     | "The H.264 encoder failed on this file" dialog with "Use WebM"                                                                                             |
| Convert with the keyboard only | Keyboard table; path: Ctrl+O, Tab to Format, arrows to WebM, Tab to Convert, Enter                                                                         |

## Keyboard

Shortcuts do not fire while focus is in a text field.

| Key                       | Action                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| Ctrl+O (⌘O)               | Open file…                                                                                     |
| Tab / Shift+Tab           | Output kind, Format, Video codec, Audio codec, Resolution, Quality, Folder, File name, Convert |
| ↑ / ↓ (← / → in switches) | Move within a radio group and choose; on an unavailable option, focus only                     |
| Space                     | Choose the focused option (unavailable options are never chosen)                               |
| Enter on Convert          | Start the conversion                                                                           |
| Escape                    | Close the open dialog; during a conversion, Escape is the same as Cancel                       |

"Check again" and "Use WebM" are ordinary buttons in the tab order after their group.

## Accessible names

| Element            | Role                                                | Name                                                                |
| ------------------ | --------------------------------------------------- | ------------------------------------------------------------------- |
| Drop target        | `button`                                            | "Open a media file, or drop one here"                               |
| Output kind        | `radiogroup`                                        | "Output"                                                            |
| Format list        | `radiogroup`                                        | "Format"; each `radio` named by its title, described by its caption |
| Remux badge        | text inside the radio's name                        | "Lossless, instant"                                                 |
| Codec list         | `radiogroup`, `aria-busy` while checking            | "Video codec" / "Audio codec"                                       |
| Unavailable option | `radio`, `aria-disabled="true"`, `aria-describedby` | option name; description = the reason                               |
| Check again        | `button`, `aria-describedby` = the reason           | "Check again"                                                       |
| Resolution         | `radiogroup`                                        | "Resolution"; unavailable options described by the help line        |
| Quality            | `radiogroup` (fieldset)                             | "Quality"; each option described by its one-liner                   |
| File name          | `textbox`, described by the extension and any error | "File name"                                                         |
| Convert            | `button`, `aria-describedby` = reason when disabled | "Convert"                                                           |
| Progress           | `progressbar` + `status` (polite)                   | "Conversion progress"                                               |

## Approval

Approved by the user on 2026-12-16.
