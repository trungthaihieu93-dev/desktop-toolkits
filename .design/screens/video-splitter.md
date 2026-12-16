# Screen: video splitter

Spec: `openspec/changes/add-video-splitter/specs/video-splitter/spec.md` (and the app-shell delta in
the same change). Mockup: [`../mockups/video-splitter.html`](../mockups/video-splitter.html). Rules:
[`../DESIGN.md`](../DESIGN.md). Reuses the [MP3 splitter](mp3-splitter.md)'s header, file bar,
mode tabs, segment table, output fields, dialogs and alerts; this document lists only what differs.

## Layout at 1200 × 800

```
┌ Header ──────────────────────────────────────────────────────────────────────────┐
│ Video Splitter                                                 [Open file…]      │
│ Cut a video into parts, losslessly on keyframes or frame-exact.                  │
├ File bar ────────────────────────────────────────────────────────────────────────┤
│ ▣ talk.mkv   MKV · 0:24:10.000 · 1920 × 1080 · 30 fps · H.264 · AAC              │
├ Preview ──────────────────────────────────────┬ Markers (360 px) ────────────────┤
│ ┌──────────── video, 16:9, letterboxed ─────┐ │ [Manual][Interval][Silence]      │
│ │                                           │ │ [+ Add marker] [Delete marker]   │
│ │                                           │ │ # │ Start       │ Length  │Shift │
│ │                                           │ │ 1 │ 0:00:00.000 │ 8:00.000│  —   │
│ └───────────────────────────────────────────┘ │ 2 │ 0:08:00.000 │ 8:28.733│−1.27 s│
├ Timeline ─────────────────────────────────────┴──────────────────────────────────┤
│ [⏮][‹][▶][›][⏭]  0:12:03.400 / 0:24:10.000  [+ Marker]           [−][+][Fit]    │ transport
│ 0:00      4:00      8:00      12:00     16:00     20:00     24:10                │ ruler
│ ▁▂▂▃▂▂▁▂▂▃▃▂▂▂▁▂▂▂▃▂▂▂▂▁▂▂▃▂▂▁▂▂▂▂▃▂▂▂▂▂▃▂▂▂▂▂▂▂▂▂▂▂▃▂▂▂▂▂▂▂▂▂▂                │ keyframes (density)
│ [▤][▤][▤][▤][▤][▤][▤][▤]┆│[▤][▤][▤][▤]│[▤][▤]┆│[▤][▤][▤][▤][▤]                     │ thumbnails
│ ▁▃▅▇▅▃▁▂▄▆█▆▄▂▁▂▃▅▇▅▃▁┆│▂▄▆▇▆▄▂▁│▂▃▅▇┆│▃▁▂▄▆▇▆▄▂▁▂▃▅▇▅▃                         │ waveform
│               [starts 1.27 s earlier] 2          [−1.77 s] 3                     │ handles + shift
├ Cut (2/5) ───────────────────────┬ Output (3/5) ──────────────────────────────────┤
│ Cut          [Lossless][Precise] │ Folder [D:\Videos\Talks][Change…] Preview      │
│ Copies video and audio without   │ Name   [{name} - {index:02}]       talk - 01…  │
│ re-encoding. Each part starts …  │ Tokens: {name} {title} …     [Split into 3 files]│
└──────────────────────────────────┴────────────────────────────────────────────────┘
```

- **File bar:** as in the MP3 splitter: name, then container, duration, resolution, frame rate,
  video codec and audio codec in secondary text. "No audio" replaces the audio codec when the file
  has none.
- **Preview** (left of row A): the video on `--video-canvas`, 16:9 area letterboxed to the source's
  aspect ratio. No controls on the picture itself; transport lives in the timeline panel so the
  preview stays clean.
- **Markers panel** (right of row A, 360 px): the MP3 splitter's tabs and mode controls, then the
  parts table. Its columns are `#`, `Start` (where the part will really start), `Length`, and
  `Shift` (how far the cut moved from its marker: "−1.27 s", read aloud as "starts 1.27 s
  earlier"). In Precise mode Shift reads "0 s".
- **Timeline panel** (full width): transport bar, then the lanes, then marker handles.
  - Transport: previous keyframe, previous frame, play, next frame, next keyframe; the current
    frame's time over the duration (milliseconds, tabular); "Marker"; zoom out, zoom in, Fit.
  - Lanes, top to bottom: ruler; **keyframe lane** (12 px); **thumbnail strip** (36 px); waveform
    (48 px, grows with the window). Markers, ghost lines, the playhead and the selected part's
    highlight cross all three lanes.
  - Handles row: numbered marker handles as in the MP3 splitter. In Lossless mode each handle has
    a **shift chip** on the side of its ghost: "−1.27 s", or "starts 1.27 s earlier" for the
    selected marker.
- **Cut panel** (bottom left): title "Cut", the Lossless / Precise switch, and one caption that
  explains the current mode (see Cut modes).
- **Output panel** (bottom right): the MP3 splitter's folder, name template and preview, arranged
  in two columns, with "Split into {n} files" at the bottom right. It has no visible heading
  (region name "Output") to fit 800 px.

## Layout at 960 × 640

- Row A keeps the preview on the left; the markers panel narrows to 300 px and row A to 222 px
  tall. The table scrolls inside the panel.
- The timeline keeps the full width; the waveform shrinks to 40 px.
- Cut narrows to 260 px; the output panel stacks its two columns.
- The content area scrolls vertically (about 150 px) to reach Cut and Output. File bar, preview,
  transport and timeline are in view without scrolling. Nothing scrolls horizontally.
- Rows grow back toward the 1200 × 800 sizes in between; the waveform takes any extra height.

## Timeline details

- **Keyframe lane.** One 2 × 10 px tick in `--keyframe` per keyframe. When any two keyframes in
  view would sit closer than 3 px, the whole lane switches to a **density band**: each 3 px column
  is a bar from the lane's bottom whose height (2 to 10 px) grows with the number of keyframes in
  that column. Zooming in brings the ticks back. The lane has a tooltip "Keyframes"; it is
  decorative for assistive technology, because the previous/next keyframe controls and the Shift
  column carry the same information.
- **Thumbnail strip.** Thumbnails 64 × 36 px for the span in view, one per 64 px, 1 px apart.
  Thumbnails not yet extracted show `--muted` placeholders and fill in as they arrive. Scrolling or
  zooming requests the new span only.
- **Lines over thumbnails.** Markers, ghosts and the playhead carry a 1 px `--wave-canvas` halo so
  they stay visible over any picture.
- **Snapped-cut ghost.** In Lossless mode each marker gets a dotted `--snap-ghost` line at the
  keyframe its part will start on. When zoomed in far enough to separate them, a dashed bracket in
  the handles row joins the ghost to the marker, and the chip reads the shift. At low zoom the ghost
  sits under the marker and the chip still states the shift. Ghosts are hidden in Precise mode.
- **Without audio** the waveform lane shows a flat line labelled "No audio", and the Silence tab is
  not shown.
- **Playhead slider.** The lanes are one focusable `slider` for the playhead; clicking seeks.

## Cut modes

| State                                 | Cut panel                                                                                                                                                                                                                                                                                   | Elsewhere                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Lossless (default)                    | "Copies video and audio without re-encoding. Each part starts on the keyframe at or before its marker, so {n} cuts move earlier, by up to {s} s. Parts stay {container}."                                                                                                                   | Ghost lines, shift chips, Shift column                 |
| Precise, checking encoders            | Spinner and "Checking encoders…"                                                                                                                                                                                                                                                            | Split disabled: "Waiting for the encoder check."       |
| Precise, matching encoder             | "Re-encodes each part with the {codec} encoder ({encoder name}), so it starts on its marker's frame. Takes longer and slightly reduces quality."                                                                                                                                            | Start = marker time; Shift "0 s"; no ghosts            |
| Precise, no encoder or none that fits | Warning icon and title naming the problem ("No H.264 encoder works on this computer." or "The HEVC encoder here can't take this video." with the reason, for example 8-bit only), then a radio group "Split as": "WebM: VP9 video, Opus audio" / "Lossless cut on keyframes", none selected | Split disabled: "Choose WebM or a lossless cut first." |
| Precise, WebM chosen                  | "Re-encodes each part as WebM (VP9 video, Opus audio)… Names end in .webm."                                                                                                                                                                                                                 | Name preview uses `.webm`                              |
| Lossless chosen from the fallback     | The switch moves to Lossless                                                                                                                                                                                                                                                                | As Lossless                                            |

## States

| State                            | What the user sees                                                                                                                                                                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty                            | MP3 splitter's drop target: "Drop a video file here", "Open file…" (primary), caption "MP4, MOV, MKV, WebM, AVI or TS. One file at a time."                                                                                                                               |
| Several files dropped            | Warning alert "Drop one file at a time": "The video splitter opens one file at a time. Nothing was opened."                                                                                                                                                               |
| Loading                          | File bar with the details as soon as they are read. Timeline panel shows "Building the timeline… {n}%", a progress bar and "Cancel", and the caption "You can play the video meanwhile. Markers and frame steps become available when the timeline is ready."             |
| Preview loading                  | Up to 10 s while playback is checked: spinner and "Loading preview…" on the video canvas                                                                                                                                                                                  |
| Ready, playable                  | As in the layout                                                                                                                                                                                                                                                          |
| Ready, no markers                | One part spanning the file; Split disabled with "Add at least one marker" (as MP3)                                                                                                                                                                                        |
| Fallback, audio plays            | Still frame on the canvas with chip "Frame at {time}"; note bar under the picture: volume icon, "**Audio only.** This video can't be previewed here. Still frames follow the playhead." and "Create 360p preview copy" (outline)                                          |
| Fallback, no sound               | Same, with eye-off icon and "**No preview.** Neither the video nor its audio can be played here. Still frames follow the playhead."                                                                                                                                       |
| Fallback, dragging               | Chip changes to "Nearest keyframe while dragging"; on release it returns to "Frame at {time}" with the exact frame                                                                                                                                                        |
| Creating preview copy            | Note bar: spinner, "Creating a 360p preview copy… {n}%", progress bar, "Cancel". The still frame stays usable                                                                                                                                                             |
| Playing preview copy             | Chip "Preview copy, 360p"; note "Playing a 360p preview copy. Parts are cut from the original file. The copy is deleted when you close the file."                                                                                                                         |
| Suggestions pending              | MP3 splitter's suggested-marker style and rules                                                                                                                                                                                                                           |
| Replace markers? / Replace file? | MP3 splitter's dialogs: "Replace {n} markers?" / "Open another file?" "The {n} markers on {file} will be discarded." with "Keep current file"                                                                                                                             |
| Invalid template                 | MP3 splitter's field error; tokens listed are `{name} {title} {index} {count} {start}`                                                                                                                                                                                    |
| Output would be the source       | Name preview marks the clashing name in `--destructive`; under it: "“{file}” is the source file, which is never overwritten. Change the template or the folder." Split disabled. If the backend catches it later, the error dialog "This would overwrite the source file" |
| Conflicts                        | MP3 splitter's "Replace {n} existing files?" dialog                                                                                                                                                                                                                       |
| Splitting                        | MP3 splitter's progress dialog: "Splitting {file}", "Writing part 2 of 3: {name}", percentage, "Cancel"                                                                                                                                                                   |
| Cancelled                        | "Split cancelled", "2 of 5 files were written. No partial file was left.", list, "Open folder", "Close"                                                                                                                                                                   |
| Finished                         | "3 files written" with sizes, "Open folder" (primary), "Close"                                                                                                                                                                                                            |
| Errors, file                     | Inline alerts: "No video in this file" (names the file, says the current file is still open, points to the Media Converter for audio), "File not found", "Can't read this file as video", "Video engine unavailable" (with the reason), "Folder is not writable"          |
| Errors, during a split           | Dialogs with error icon, what was written so far and "Open folder": "The disk is full", "The split failed in the media engine", "A file with this name appeared", "This would overwrite the source file"                                                                  |

## Scenario coverage

Video splitter spec:

| Scenario                              | State or element that shows it                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Open by file dialog                   | Empty → "Open file…" → Loading → Ready                                                              |
| Open by dropping a file               | Empty drop target → Loading → Ready                                                                 |
| Broadcast recording                   | Loading state with `match.ts` (TS · MPEG-2 · MP2), then Ready like any file                         |
| Several files dropped                 | "Drop one file at a time" alert                                                                     |
| Confirm replacing a file with markers | "Open another file?" dialog; "Keep current file" leaves it open                                     |
| File has no video                     | "No video in this file" alert; current file stays                                                   |
| File no longer exists                 | "File not found" alert                                                                              |
| Not a media file                      | "Can't read this file as video" alert                                                               |
| Details of an MP4                     | File bar: "MP4 · {duration} · 1920 × 1080 · 30 fps · H.264 · AAC"                                   |
| Playable file                         | Ready, playable; Play in the transport                                                              |
| Seek by clicking                      | Click on the lanes moves the playhead and the preview                                               |
| Unplayable video                      | Fallback states: note "This video can't be previewed here", still frame, preview-copy action        |
| Still frame follows the playhead      | Fallback chip: "Nearest keyframe while dragging" → "Frame at {time}"                                |
| Create a preview copy                 | Creating preview copy (progress, Cancel) → Playing preview copy ("Parts are cut from the original") |
| Copy removed on close                 | No UI; the note in "Playing preview copy" tells the user                                            |
| Second app instance                   | No UI; proven by tests                                                                              |
| Keyframes shown                       | Keyframe lane: ticks, or the density band when they would overlap                                   |
| Thumbnails for the visible span       | Thumbnail strip; placeholders while loading                                                         |
| Long file                             | Loading: details first, "Building the timeline…", window stays usable                               |
| Step one frame                        | Previous/next frame buttons and ← →; the time readout changes by one frame                          |
| Step to the next keyframe             | Previous/next keyframe buttons and Shift+← →                                                        |
| Add a marker                          | "Add marker" / "Marker" / M; a handle appears and the table gains a part                            |
| Two markers on the same frame         | Dragged or arrowed marker snaps back (MP3 behaviour)                                                |
| Equal parts                           | Interval tab, "Equal parts"                                                                         |
| Silence in the audio track            | Silence tab with a suggestion pending                                                               |
| No audio                              | Flat "No audio" waveform; tabs Manual and Interval only                                             |
| Cut lands on a keyframe               | Ghost line, "starts 1.27 s earlier" chip, Shift column "−1.27 s", Start at the keyframe             |
| Audio starts before video             | No UI; the ghost shows the keyframe the part will start on, proven by tests                         |
| Container kept                        | Lossless caption "Parts stay MKV"; name preview ends in `.mkv`                                      |
| Frame-exact part                      | Precise, matching encoder: Start equals the marker, Shift "0 s"                                     |
| No matching encoder                   | Precise fallback: warning, "Split as" WebM / Lossless, Split disabled until chosen                  |
| Template preview                      | Output preview "talk - 01.mkv" …                                                                    |
| Tag with a path separator             | Name preview shows the sanitised names (MP3 behaviour)                                              |
| Folder not writable                   | "Folder is not writable" alert                                                                      |
| Output named like the source          | Name preview error and disabled Split; backstop dialog                                              |
| Confirm replacement                   | "Replace {n} existing files?" dialog; "Go back" writes nothing                                      |
| Cancel during a split                 | "Split cancelled" dialog listing the written files                                                  |
| Disk becomes full                     | "The disk is full" dialog listing the written files                                                 |
| Split finished                        | "3 files written" dialog with "Open folder"                                                         |
| Engine failure                        | "The split failed in the media engine" dialog with files written so far                             |
| Split with the keyboard only          | Keyboard table; path: Ctrl+O, Tab to the playhead, → / Shift+→, M, Tab to Split, Enter              |

App-shell delta in this change (shown in the mockup's last section; `app-shell.md` keeps the
shared rules):

| Scenario                            | State                                                                                                                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalogue on launch                 | Multimedia lists MP3 Splitter, Video Splitter ("Cut a video into parts, losslessly on keyframes or frame-exact.") and Media Converter ("Convert video and audio between formats.")                                                                                                                |
| Open the About dialog               | About lists two FFmpeg builds with "Audio engine source code" and "Video engine source code" links, and "Libraries in the video engine" with each licence                                                                                                                                         |
| Engine available                    | All three cards enabled                                                                                                                                                                                                                                                                           |
| Engine missing                      | Unchanged from `app-shell.md` for the audio engine; for the video engine the alert reads "The video engine bundled with Desktop Toolkits could not be started. Reinstall the app to restore it."                                                                                                  |
| Video engine needs a system library | Warning alert "Video engine unavailable: It needs the system library libva.so.2, which is missing. Install libva with your package manager, then restart Desktop Toolkits. The MP3 Splitter still works." The two video cards and sidebar items are disabled with "Unavailable: needs libva.so.2" |
| Video engine slow to start          | MP3 Splitter enabled; the two video cards show a spinner and "Checking the video engine…" and are not yet clickable                                                                                                                                                                               |

## Keyboard

Shortcuts do not fire while focus is in a text or number field. Arrow keys keep their usual
meaning inside tabs, radio groups, the parts table and on marker handles; everywhere else (and on
the focused playhead slider) they step frames.

| Key                             | Action                                               |
| ------------------------------- | ---------------------------------------------------- |
| Ctrl+O (⌘O)                     | Open file…                                           |
| Space                           | Play / pause                                         |
| ← / →                           | Previous / next frame                                |
| Shift+← / Shift+→               | Previous / next keyframe                             |
| Home / End (playhead slider)    | Start / end of the file                              |
| M                               | Add marker at the playhead                           |
| Delete / Backspace              | Delete the selected marker                           |
| ← / → on a marker handle or row | Move that marker by one frame                        |
| Shift+← / → on a handle or row  | Move that marker to the previous / next keyframe     |
| ↑ / ↓ in the parts table        | Select the previous / next part                      |
| F2 on a part row                | Edit its start time; the typed time snaps to a frame |
| Enter on a part row             | Play that part                                       |
| Ctrl+= / Ctrl+− / Ctrl+0        | Zoom in / out / fit the whole file                   |
| Escape                          | Close the open dialog or cancel a running detection  |

Tab order: Open file…, markers panel (tabs, mode controls, table), transport buttons,
playhead slider, marker handles (one tab stop, arrows between handles), Cut switch, fallback
choice, folder, template, Split.

## Accessible names

| Element           | Role                                | Name                                                                                                  |
| ----------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Drop target       | `button`                            | "Open a video file, or drop one here"                                                                 |
| Preview           | `img` (or the `video` element)      | "Video preview at {time}"; in fallback "Still frame at {time}"                                        |
| Preview note      | `status`                            | text of the note                                                                                      |
| Preview copy      | `progressbar` + `status`            | "Preview copy progress"                                                                               |
| Transport buttons | `button`                            | "Previous keyframe", "Previous frame", "Play"/"Pause" (`aria-pressed`), "Next frame", "Next keyframe" |
| Time readout      | `status`                            | "Position {time} of {duration}"                                                                       |
| Lanes             | `slider`, `aria-valuetext` = time   | "Playhead"                                                                                            |
| Marker handle     | `slider`, `aria-valuetext`          | "Marker {n}"; value "{time}; part starts {s} s earlier, at the keyframe {time}" in Lossless           |
| Parts table       | `table`                             | "Parts"; the Shift cell has hidden text "starts {s} s earlier"                                        |
| Cut switch        | `radiogroup`                        | "Cut"                                                                                                 |
| Encoder fallback  | `alert` + `radiogroup`              | warning title; group "Split as"                                                                       |
| Output region     | `region`                            | "Output"                                                                                              |
| Split button      | `button`, `aria-describedby` reason | "Split into {n} files"                                                                                |

## Approval

Approved by the user on 2026-12-16.
