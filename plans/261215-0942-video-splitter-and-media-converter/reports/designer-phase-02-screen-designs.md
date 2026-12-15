# Phase 2 report: screen designs

Date: 2026-12-15. Status: designs complete, waiting for the user's approval (both screen files say
"Pending user approval").

## Delivered

- `.design/screens/video-splitter.md` and `.design/mockups/video-splitter.html`
- `.design/screens/media-converter.md` and `.design/mockups/media-converter.html`
- `.design/DESIGN.md`: new colour roles and component rules (segmented switches, option lists,
  unavailable options, video preview, timeline lanes), updated contrast summary.
- `src/styles/tokens.css`: `--video-canvas`, `--video-canvas-foreground`, `--keyframe`,
  `--snap-ghost` (light and dark). No existing value changed.
- `scripts/design/check-contrast.mjs`: five new pairs. Result: 68 pairs, 0 failures. Lowest new
  pair is the snapped-cut ghost: 3.56 light and 3.35 dark, against a minimum of 3.
- `pnpm exec prettier --check` passes on every touched file. Both mockups were rendered in
  headless Edge in light and dark. At 1200 × 800 both screens fit without scrolling.

## Key decisions

- **Video splitter layout.** Row A holds the preview (left) and the MP3 markers panel (right,
  360 px). The timeline spans the full width beneath them, with the transport bar on top. The
  bottom row holds Cut (left) and Output (right).
  - Everything fits at 1200 × 800. At 960 × 640 the file bar, preview, transport and timeline stay
    in view, and the content scrolls vertically to reach Cut and Output, as the MP3 splitter does
    below 760 px.
  - To fit 800 px, the Output panel has no visible heading; its region is still named "Output".
- **Shift display.** The parts table gains a `Shift` column ("−1.27 s", read aloud as "starts
  1.27 s earlier"). The selected marker's chip reads "starts 1.27 s earlier" in full. The ghost
  line is dotted `--snap-ghost`. At low zoom it sits under the marker and the chip still states the
  shift.
- **Keyframe density.** If any two keyframes in view would sit closer than 3 px, the whole lane
  becomes a bar chart with one bar per 3 px column. Bar height, not colour, shows density.
- **Unavailable options** stay focusable (`aria-disabled` plus `aria-describedby`) and show the
  reason in text. They use `--muted-foreground` on `--muted`, never opacity, so no new token was
  needed. Radix `RadioGroup`'s `disabled` prop skips items, so phase 8 must not use it for these.
- **Converter layout.** A Format panel and a Settings panel sit side by side, with the output bar
  (Folder, File name with a fixed extension, Convert) pinned at the bottom, so Convert stays
  visible at 960 × 640.
  - Remux gets one row per fitting container, listed first, each with a "Lossless, instant" badge
    in `--success`. Remux is never the default.
- **Shell delta** (catalogue with three tools, separate engine checks, the libva message, About
  credits) is drawn in the last section of the video splitter mockup. `app-shell.md` was outside
  my file scope.

## Open questions for the user

1. **Default converter format.** I proposed MP4 when an MP4 encoder works, otherwise WebM, with
   Balanced quality. The spec only says remux is never the default.
2. **"Source chosen as the output" scenario.** The design blocks a name equal to the source inline,
   so the user never reaches a "confirm replacement" step. A dialog remains as a backstop for
   anything the UI misses. Should the scenario's test check the inline refusal? The alternative is
   to let the flow reach the confirm dialog first, which I advise against.
3. **Remux to the same container** (for example MKV to MKV). The spec allows it literally, so both
   "Remux to MP4" and "Remux to MKV" appear. Hide same-container remux unless it would drop
   streams?
4. **About dialog licence names** for libvpx, SVT-AV1, dav1d, libopus and LAME are placeholders.
   Phase 10 owns the exact texts.
5. **Libva message wording.** Package names differ between distributions, so the message says
   "Install libva with your package manager" without naming a package. Is that acceptable?
6. **Encoder names in reasons** ("Media Foundation", "VAAPI found no supported graphics hardware")
   assume phases 5 and 6 report which system encoder failed and why. If they report only
   pass/fail, the reasons become generic.
7. **`app-shell.md`** may need a short pointer to the new shell states. It was outside this phase's
   file list.

Status: DONE_WITH_CONCERNS
Summary: Both screens, mockups, colour roles and the contrast-script pairs are done and checked;
approval is pending, and the open questions above need the user's decision.
