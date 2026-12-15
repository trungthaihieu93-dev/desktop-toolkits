# Desktop Toolkits design system

How the app looks and behaves, and why. Token values live only in
[`src/styles/tokens.css`](../src/styles/tokens.css); this file names tokens and never copies
their values. Screen designs: [`screens/`](screens/). Static mockups: [`mockups/`](mockups/).

Produced with the `ak-ui-ux-pro-max` design skill, adapted for a desktop tool: its
landing-page patterns were set aside; its guidance on contrast, focus, motion and type was kept.

## Product character

A calm instrument panel. Desktop Toolkits is a utility people open to get one job done, so the
interface stays quiet and lets the content lead: for the MP3 splitter, the waveform; for the
video tools, the picture and the timeline.

- **Dense but calm.** Desktop text sizes and compact controls, with generous grouping space
  between sections instead of decoration.
- **One accent.** Neutral slate surfaces; blue marks the primary action, selection and focus.
  Status colours appear only when there is status to report.
- **Content first.** The waveform and the segment list get the space; chrome stays at the edges.
- **Native-feeling.** The operating system draws the window frame and decides the theme.

## Layout

- Minimum window 960 × 640. The layout must fit that size with no horizontal scrolling.
- **Shell:** a fixed-width sidebar on the left (categories and their tools, About at the
  bottom) and the main area on the right. The main area starts with a header holding the
  current tool's name and one-line description.
- **Tool screens** are built from panels (cards with a 1 px border) on the background colour.
  Panels hold related controls; spacing between panels is larger than spacing inside them.
- **Alignment:** a 4 px grid. Labels sit above their fields; numeric readouts are right-aligned
  and use tabular figures (`.tabular`).
- **Overlays:** dialogs for decisions that block progress (conflicts, replacing markers, a
  running split). Inline alerts for errors about the open file. No toasts for errors.

## Colour roles

All pairs below meet WCAG 2.2 AA in both themes (4.5:1 for text, 3:1 for graphics and control
borders), checked by `pnpm design:contrast`; see [Contrast](#contrast).

| Role                | Token                                         | Use                                                                                         |
| ------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Page background     | `--background`                                | behind panels                                                                               |
| Panel               | `--card`                                      | panels, waveform frame                                                                      |
| Overlay             | `--popover`                                   | dialogs, menus, tooltips; lighter than panels in dark theme to read as raised               |
| Sidebar             | `--sidebar` and `--sidebar-*`                 | shell navigation                                                                            |
| Text                | `--foreground`                                | all primary text                                                                            |
| Secondary text      | `--muted-foreground`                          | descriptions, captions, units; never for essential instructions alone                       |
| Quiet fill          | `--muted`, `--secondary`                      | hover fills, secondary buttons, read-only fields                                            |
| Dividers            | `--border`                                    | panel borders, separators (decorative, no contrast requirement)                             |
| Control border      | `--input`                                     | text fields, checkboxes, sliders (3:1 against panel)                                        |
| Primary action      | `--primary`, `--primary-foreground`           | one primary button per view, links, selected state                                          |
| Selection fill      | `--accent`, `--accent-foreground`             | selected sidebar item, selected list row                                                    |
| Focus               | `--ring`                                      | focus outline on every focusable element                                                    |
| Error               | `--destructive`, `--destructive-foreground`   | error text and destructive buttons                                                          |
| Warning             | `--warning`                                   | conflicts and the precision notice icon                                                     |
| Success             | `--success`                                   | completion summary                                                                          |
| Waveform background | `--wave-canvas`                               | inside the waveform frame                                                                   |
| Waveform            | `--wave`                                      | the not-yet-played part of the waveform                                                     |
| Played waveform     | `--wave-progress`                             | the part before the playhead                                                                |
| Playhead            | `--playhead`                                  | the current playback position line                                                          |
| Marker              | `--marker`                                    | placed split markers                                                                        |
| Suggested marker    | `--marker-suggested`                          | markers from silence detection awaiting review                                              |
| Segment highlight   | `--segment-highlight`                         | the selected segment's span on the waveform                                                 |
| Video preview       | `--video-canvas`, `--video-canvas-foreground` | the well behind the video picture and still frames, and text on it (same in both themes)    |
| Keyframe            | `--keyframe`                                  | keyframe ticks and the keyframe density band on the timeline                                |
| Snapped-cut ghost   | `--snap-ghost`                                | where a lossless cut really lands: the dotted ghost line, its bracket and shift chip border |
| Unavailable option  | `--muted-foreground` on `--muted`             | an option this computer or this file cannot use, and its reason (no new token)              |

**Never colour alone.** Placed markers are solid full-height lines with a filled, numbered
handle; suggested markers are dashed with a hollow handle and the label "Suggested". Snapped-cut
ghosts are dotted and always come with a shift chip ("−1.27 s"). Unavailable options carry a ban
icon and a written reason. Errors, warnings and success always carry an icon and text.

## Type

One family, Inter (variable, bundled with the app under the SIL Open Font License), with the
system UI font as fallback. Times and counts use tabular figures.

| Style         | Size / line height | Weight | Use                                       |
| ------------- | ------------------ | ------ | ----------------------------------------- |
| Page title    | 20 / 28            | 600    | tool name in the main header              |
| Section title | 16 / 24            | 600    | panel titles, dialog titles               |
| Body          | 14 / 20            | 400    | default UI text                           |
| Label         | 13 / 18            | 500    | field labels, buttons, tabs, list headers |
| Caption       | 12 / 16            | 400    | helper text, units, the precision notice  |

Nothing smaller than 12 px. Body text is 14 px rather than 16 px because this is a dense desktop
tool used at desk distance with a pointer; contrast, not size, carries legibility.

## Spacing, size, shape

- **Spacing scale:** 4, 8, 12, 16, 24, 32 px (Tailwind `1, 2, 3, 4, 6, 8`). 8 inside controls
  and between related fields, 16 inside panels, 24 between panels.
- **Control height:** 32 px by default, 28 px in dense lists, never below 24 px (WCAG 2.2 target
  size). Icon-only buttons are square at the same heights, with a tooltip and an accessible name.
- **Radius:** `--radius` for panels and dialogs; controls use the smaller derived radii.
- **Elevation:** borders, not shadows, separate panels. Only overlays use `--shadow-overlay`.

## Motion

- Durations: `--duration-fast` for hover and press, `--duration-enter` for overlays and panels
  appearing, `--duration-exit` for leaving. Enter uses `--ease-enter`; exit uses `--ease-exit`.
- Motion only explains change: a dialog appearing, a marker settling after a drag. No decorative
  or looping animation. Progress bars move continuously.
- `prefers-reduced-motion: reduce` sets all durations to zero.

## Icons

- [Lucide](https://lucide.dev) icons, bundled as components; 16 px in controls and lists,
  20 px in headers and empty states, with stroke width 2.
- Every icon-only button has an accessible name and a tooltip with the same text plus its
  keyboard shortcut. Icons inside labelled buttons are decorative (`aria-hidden`).
- No emoji as icons.

## Components

Built on shadcn/ui (Radix base) in `src/components/ui/`. Rules:

- **Buttons:** one primary button per view (for the splitter: "Split"). Secondary actions use
  the outline or ghost variants. Destructive confirmations use the destructive variant and name
  the action ("Replace 2 files"), never "OK".
- **Tabs** switch the marker modes (Manual, Interval, and Silence when the file has audio).
  Switching tabs never discards markers by itself.
- **Segmented switches** (a radio group styled like the tabs) choose between a few exclusive
  settings that change the rest of the panel: cut mode, output kind, resolution.
- **Option lists** (formats, codecs) are radio groups of bordered rows: a dot, a name, an optional
  badge (for example "Lossless, instant" in `--success`) and a one-line caption. The selected row
  has a `--primary` border and a filled dot.
- **Unavailable options stay visible.** They keep their place in the list with `--muted-foreground`
  text on `--muted`, a ban icon instead of the dot, and the reason written under the name. Never
  dim them with opacity: dimmed text fails contrast. They use `aria-disabled="true"` and stay
  focusable, with `aria-describedby` pointing at the reason, so keyboard and screen-reader users
  meet the reason too; they can never be chosen. (Radix `RadioGroup` skips `disabled` items, so do
  not use its `disabled` prop for these.) A result that may change, such as an inconclusive
  encoder check, uses a warning icon and offers its action ("Check again") as a separate button
  after the row.
- **Video preview** sits on `--video-canvas`, letterboxed. Overlays on the picture are small chips
  on `--video-canvas` with `--video-canvas-foreground` text. Notes about the preview (fallback,
  preview copy) sit in a bar under the picture, not over it.
- **Timeline lanes** (video splitter): ruler, keyframe lane, thumbnail strip, waveform, handles.
  - Keyframe ticks are 2 × 10 px. When any two in view would be closer than 3 px, the lane becomes
    a density band: one bar per 3 px column, height growing with the keyframe count.
  - The thumbnail strip shows 64 × 36 px frames for the span in view, 1 px apart, with `--muted`
    placeholders while they load.
  - Lines crossing the strip (markers, ghosts, playhead) carry a 1 px `--wave-canvas` halo so they
    read over any picture.
  - Snapped-cut ghosts are 2 px dotted `--snap-ghost` lines, hidden in precise mode.
- **Dialogs** have a title, a one-sentence explanation, and buttons that name their outcome.
  Escape and the close button mean "go back / cancel".
- **Alerts** sit at the top of the tool's content for problems with the open file, with an icon,
  a title and the next step.
- **Lists** of markers and segments are real tables or listboxes: rows are focusable, selection
  is shown with `--accent`, and actions on a row have keyboard equivalents.
- **Text fields** show their label above, helper or error text below, and validation as you type
  (for example the naming template).

## Keyboard and accessibility

- Every action is reachable by keyboard; tab order follows the visual order (sidebar, header,
  tool content top to bottom, left to right).
- Focus is always visible: a 2 px `--ring` outline with 2 px offset. Never remove it.
- Dialogs trap focus, return focus to the control that opened them, and close on Escape.
- Live regions announce progress milestones, completion, and errors (`aria-live="polite"`;
  errors `assertive`).
- Screen-specific shortcuts are listed in each screen document and shown in tooltips. Shortcuts
  never fire while focus is in a text field.
- Waveform content is mirrored by the marker and segment lists, so nothing requires the waveform.

## Contrast

`pnpm design:contrast` ([`scripts/design/check-contrast.mjs`](../scripts/design/check-contrast.mjs))
reads `tokens.css` and computes WCAG contrast for every pair the roles above combine, in both
themes, and fails if any pair is below its minimum. It runs in CI. On 2026-12-15: 68 pairs,
0 failures. Lowest results:

| Pair                                     | Light | Dark  | Required |
| ---------------------------------------- | ----- | ----- | -------- |
| Destructive button text on destructive   | 4.83  | 6.77  | 4.5      |
| Primary button text on primary           | 5.17  | 7.36  | 4.5      |
| Warning text on panel                    | 5.02  | 10.39 | 4.5      |
| Control border on panel                  | 4.76  | 3.64  | 3        |
| Waveform on waveform background          | 4.76  | 5.15  | 3        |
| Suggested marker on waveform background  | 5.70  | 6.37  | 3        |
| Snapped-cut ghost on waveform background | 3.56  | 3.35  | 3        |
| Focus ring on video preview              | 3.90  | 7.93  | 3        |
| Keyframe on waveform background          | 5.47  | 9.32  | 3        |

Add a pair to the script whenever a new colour role is combined.

## Approval

| Date       | Reviewer      | Scope                                                                  | Outcome        |
| ---------- | ------------- | ---------------------------------------------------------------------- | -------------- |
| 2026-12-13 | Project owner | Design system and both mockups (`app-shell.html`, `mp3-splitter.html`) | Approved as is |
