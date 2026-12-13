# Screen: MP3 splitter

Spec: `openspec/changes/add-mp3-splitter/specs/mp3-splitter/spec.md` (after archive:
`openspec/specs/mp3-splitter/spec.md`). Mockup:
[`../mockups/mp3-splitter.html`](../mockups/mp3-splitter.html). Rules: [`../DESIGN.md`](../DESIGN.md).

## Layout at 1200 × 800 (fits 960 × 640)

```
┌ Header ───────────────────────────────────────────────────────────────────────┐
│ MP3 Splitter                                              [Open file…]        │
│ Split an MP3 into parts without re-encoding.                                  │
├ File bar ─────────────────────────────────────────────────────────────────────┤
│ ♪ concert.mp3   1:12:41 · 44.1 kHz · 320 kb/s · Stereo · Artist — Album  [art]│
├ Waveform panel ───────────────────────────────────────────────────────────────┤
│ 0:00      10:00      20:00      30:00      40:00      50:00      1:00:00      │ ruler
│ ▁▃▅▇▅▃▁│▂▄▆█▆▄▂▁▂▃▅▇▅│▃▁▂▄▆▇▆▄▂ ┆ ▁▃▅▇▅▃▂▁▂▄▆▇▆▄▂▁                            │ waveform
│        1           2          ┆3?                                            │ marker handles
│ [▶] 0:21:07.43 / 1:12:41.00   [+ Marker]            [−] zoom [+]  [Fit]       │ transport
├ Markers panel ─────────────────────────────┬ Output panel ────────────────────┤
│ [Manual] [Silence] [Interval]              │ Folder  C:\Music\Live    [Change]│
│ (mode controls)                            │ Name    {name} - {index:02}      │
│ ┌ # │ Start      │ End        │ Length ┐   │ Tokens: {name} {title} …  (help) │
│ │ 1 │ 0:00:00.00 │ 0:10:00.03 │ 10:00  │   │ Preview                          │
│ │ 2 │ 0:10:00.03 │ 0:21:07.43 │ 11:07  │   │  concert - 01.mp3                │
│ │ 3 │ 0:21:07.43 │ 1:12:41.00 │ 51:33  │   │  concert - 02.mp3                │
│ └───┴────────────┴────────────┴────────┘   │  concert - 03.mp3                │
│ ⓘ Cuts land on MP3 frames, about 26 ms     │                                  │
│   apart. A segment may begin with a faint  │            [ Split into 3 files ]│
│   click.                                   │                                  │
└────────────────────────────────────────────┴──────────────────────────────────┘
```

- Header: page title, description, and the "Open file…" button (secondary; primary only in
  the empty state).
- File bar: file name, then details in secondary text separated by middle dots, cover-art
  thumbnail (32 px) when present, "No cover art" otherwise.
- Waveform panel: time ruler, waveform (minimum 160 px tall, grows with the window), marker
  handles under the waveform, transport bar. Markers are full-height lines; handles carry the
  number of the segment that starts after them. The selected segment's span uses
  `--segment-highlight`.
- Lower area: Markers panel (left, 3/5) and Output panel (right, 2/5), at least 320 px tall. At
  960 px wide both stay side by side; the segment table and the name preview scroll inside
  their panels, and the Split button stays visible. The waveform shrinks to 120 px on short
  windows; below about 760 px tall the content area scrolls vertically (never horizontally).

## Mode panels (tabs in the Markers panel)

| Tab      | Controls                                                                                                                                                                                                                                                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manual   | "Add marker at playhead" button (M), "Delete marker" (Delete), hint: "Drag markers on the waveform or select one and use ← → to move it by one frame."                                                                                                                                                                                 |
| Silence  | "Threshold" number field with "dB" unit (default −50, range −90 to −10), "Minimum silence" number field with "s" unit (default 1.5, range 0.1 to 30), "Detect silence" button. While running: progress bar and "Cancel". After: "{n} markers suggested" with "Accept all", "Discard all"; suggestions can be dragged before accepting. |
| Interval | Radio group: "Every" (minutes and seconds fields) or "Equal parts" (count field, 2 to 999); "Generate markers" button.                                                                                                                                                                                                                 |

Running Silence or Interval when markers exist opens the "Replace markers?" dialog first.

## States

| State                 | What the user sees                                                                                                                                                                                                                                                                      | Spec requirement                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Empty                 | Whole content area is a drop target: 20 px file icon, "Drop an MP3 file here", "or" "Open file…" (primary), caption "One file at a time." Dashed border; highlights with `--primary` border and `--accent` fill while a file is dragged over                                            | Open an MP3 file                                    |
| Several files dropped | Inline alert: "Drop one file at a time." Nothing opens                                                                                                                                                                                                                                  | Open an MP3 file                                    |
| Loading               | File bar shows the name and "Reading file…"; waveform panel shows a progress bar "Building waveform…" with "Cancel"                                                                                                                                                                     | Waveform display                                    |
| Ready, no markers     | Waveform and transport; segment table shows one segment spanning the whole file; Split button disabled with tooltip "Add at least one marker"                                                                                                                                           | Place markers by hand                               |
| Ready, with markers   | As in the layout                                                                                                                                                                                                                                                                        | Place markers by hand, Cuts on frame boundaries     |
| Suggestions pending   | Dashed `--marker-suggested` lines with hollow handles labelled "Suggested"; table rows from suggestions tagged "Suggested"; "Accept all" / "Discard all"; Split disabled with "Accept or discard the suggested markers first."                                                          | Review suggested markers                            |
| Replace markers?      | Dialog: "Replace 4 markers?" "Detecting silence will replace the markers you placed." Buttons "Replace markers" (primary), "Keep markers"                                                                                                                                               | Confirm before replacing markers                    |
| Replace file?         | Dialog: "Open another file?" "The 4 markers on concert.mp3 will be discarded." Buttons "Open file", "Keep current file"                                                                                                                                                                 | Replace the open file                               |
| Invalid template      | Name field in error state; message under it, for example "Unknown token {genre}. Use one of: {name} {title} …"; Split disabled                                                                                                                                                          | Output names from a template                        |
| Conflicts             | Dialog: "Replace 2 existing files?" with a scrollable list of the file names; "Replace 2 files" (destructive), "Go back"                                                                                                                                                                | Existing files are replaced only after confirmation |
| Splitting             | Modal: "Splitting concert.mp3", "Writing file 2 of 3: concert - 02.mp3", progress bar with overall percentage, "Cancel"                                                                                                                                                                 | Progress and cancel                                 |
| Cancelled             | Dialog: "Split cancelled", "2 files were written. No partial file was left." list of written files, "Open folder", "Close"                                                                                                                                                              | No partial files                                    |
| Finished              | Dialog with success icon: "3 files written", list with sizes, "Open folder" (primary), "Close"                                                                                                                                                                                          | Completion summary                                  |
| Error                 | Inline alert (file problems) or dialog (during a split) with icon, title and next step. Titles: "File not found", "Not an MP3 file", "Media engine unavailable", "The split failed", "Folder is not writable", "This would overwrite the source file", "A file with this name appeared" | Reject unusable input, Specific error messages      |

Requirements that appear in the layout rather than as a separate state, or have no UI:

| Spec requirement                                   | Where it shows                                                  |
| -------------------------------------------------- | --------------------------------------------------------------- |
| Show file details                                  | File bar                                                        |
| Exact duration                                     | Duration in the file bar and the time readout; no separate UI   |
| Playback preview                                   | Transport bar; Enter on a segment row                           |
| Marker placement limits                            | Dragging stops at the limits; a refused move snaps back         |
| Suggest markers from silence                       | Silence tab                                                     |
| Markers by interval or equal parts                 | Interval tab                                                    |
| Cuts on frame boundaries                           | Snapped times in the segment table; precision notice under it   |
| Output folder                                      | Output panel, "Folder" row; default is the source file's folder |
| Safe output names, Unique output names             | Name preview shows the final, sanitised and de-duplicated names |
| Lossless output, Tags, track numbers and cover art | No UI; proven by tests                                          |
| Keyboard operation                                 | Keyboard table below                                            |

## Keyboard

Shortcuts do not fire while focus is in a text or number field.

| Key                          | Action                                        |
| ---------------------------- | --------------------------------------------- |
| Ctrl+O (⌘O on macOS)         | Open file…                                    |
| Space                        | Play / pause                                  |
| M                            | Add marker at playhead                        |
| Delete / Backspace           | Delete the selected marker                    |
| ← / →                        | Move the selected marker by one MP3 frame     |
| Ctrl+= / Ctrl+− (⌘ on macOS) | Zoom in / out                                 |
| Ctrl+0 (⌘0)                  | Fit the whole file                            |
| Enter (on a segment row)     | Play that segment                             |
| Escape                       | Cancel the open dialog or a running detection |

## Accessible names

| Element               | Role                                 | Name                                                                  |
| --------------------- | ------------------------------------ | --------------------------------------------------------------------- |
| Drop target           | `button` (activates the open dialog) | "Open an MP3 file, or drop one here"                                  |
| Waveform              | `img` with description               | "Waveform of {file name}"; markers are reachable in the segment table |
| Marker handle         | `slider`, `aria-valuetext` = time    | "Marker {n}"                                                          |
| Play button           | `button`, `aria-pressed`             | "Play" / "Pause"                                                      |
| Time readout          | `status`                             | "Position {time} of {duration}"                                       |
| Zoom buttons          | `button`                             | "Zoom in", "Zoom out", "Fit whole file"                               |
| Mode tabs             | `tablist`                            | "How to place markers"                                                |
| Segment table         | `table`                              | "Segments"                                                            |
| Threshold field       | `spinbutton`                         | "Silence threshold in decibels"                                       |
| Minimum silence field | `spinbutton`                         | "Minimum silence in seconds"                                          |
| Name template field   | `textbox` with description           | "File name template"; described by the token help and preview         |
| Name preview          | `list`                               | "File name preview"                                                   |
| Split button          | `button`                             | "Split into {n} files"                                                |
| Progress              | `progressbar` + `status` (polite)    | "Split progress"                                                      |
| Precision notice      | `note`                               | text of the notice                                                    |
