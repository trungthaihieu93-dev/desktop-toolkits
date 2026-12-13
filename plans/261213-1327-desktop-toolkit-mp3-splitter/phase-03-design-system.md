---
phase: 3
title: "Phase 3: Design system"
status: completed
priority: P1
effort: "2d"
dependencies: [1, 2]
---

# Phase 3: Design system

## Overview

Use the `/ak-ui-ux-pro-max` skill to produce the app's design system and the screen designs
for the shell and the MP3 splitter, record them in `.design/`, apply the tokens to the
Tailwind and shadcn theme, and get the user's approval before feature UI is built.

<!-- Updated: Validation Session 1 - light and dark themes follow the system setting, no in-app switch -->
<!-- Updated: Red Team 2026-12-13 - phase 6 waits for approval; phases 4 and 5 do not -->

## Context

- The user chose `/ak-ui-ux-pro-max` for UI design and `.design/` as its home.
- Screen behaviour comes from the two OpenSpec changes written in phase 2.
- Tailwind 4 reads theme values from CSS variables, and shadcn/ui does the same, so one CSS
  file can be the machine-owned source of every token.

## Requirements

- `.design/DESIGN.md` records the design direction and rationale: product character,
  layout principles, colour roles, type scale, spacing, radius, elevation, motion, icon set,
  and component usage rules. It links to the token file and does not copy token values.
- `src/styles/tokens.css` is the only place token values live. It defines light and dark
  themes, and the app follows the operating system setting. There is no in-app switch.
- Fonts and icons are bundled with the app. Nothing loads from a network, which keeps the
  CSP at `'self'` and the app usable offline.
- Text and interactive elements meet WCAG AA contrast in both themes, and focus is always visible.
- Screen designs exist for:
  - App shell: sidebar with categories, tool catalogue, About dialog, engine-missing error.
  - MP3 splitter: empty state with drop target, loading, waveform editor with markers and
    transport, the three mode panels, segment list, output settings with name preview,
    conflict prompt, progress with cancel, completion summary, and each error state.
- Each screen design lists its states, keyboard shortcuts and accessible names.
- One static HTML mockup per screen lets the user review the look before it is built.
- The user approves the mockups before phase 7 starts.

## Files to Create / Modify

- Create: `.design/DESIGN.md`
- Create: `.design/screens/app-shell.md`, `.design/screens/mp3-splitter.md`
- Create: `.design/mockups/app-shell.html`, `.design/mockups/mp3-splitter.html`
- Create: `src/styles/tokens.css`
- Create: `src/assets/fonts/` (font files and their licence)
- Modify: `src/index.css` (import tokens, map them in `@theme`)
- Modify: `components.json` (shadcn base colour and CSS variable settings, if the design changes them)
- Modify: `AGENTS.md` (the `.design/` entry now lists real files)

## Implementation Steps

1. Run `/ak-ui-ux-pro-max` with the brief: a desktop utility for technical and non-technical
   users, dense but calm, waveform-centred, light and dark themes, React with Tailwind and shadcn/ui.
2. Write `.design/DESIGN.md` from its output.
3. Write `src/styles/tokens.css` and map the tokens into Tailwind's `@theme` and shadcn's variables.
4. Choose a font with a licence that allows bundling, add the files and the licence text.
5. Write the two screen documents from the OpenSpec scenarios, one state per scenario group.
6. Build the two static mockups using the real token file.
7. Check contrast for every text and control colour pair in both themes and record the
   results in `DESIGN.md`.
8. Show the mockups to the user, apply requested changes, and record the approval date in
   `DESIGN.md`.

## Todo

- [x] `/ak-ui-ux-pro-max` run and `.design/DESIGN.md` written
- [x] `src/styles/tokens.css` with light and dark themes, mapped into Tailwind and shadcn
- [x] Fonts and icons bundled locally with licences
- [x] Screen documents for the shell and the splitter, with states, shortcuts and accessible names
- [x] Static mockups for both screens
- [x] Contrast check recorded for both themes
- [x] User approval of the mockups recorded
- [x] `AGENTS.md` updated to list the `.design/` files

## Verification

- `pnpm build` succeeds and the built CSS contains no external URL (search for `http`).
- Each mockup follows the browser's colour-scheme setting, and both themes are reviewed.
- Every scenario group in `openspec/changes/add-mp3-splitter/specs/mp3-splitter/spec.md`
  maps to a state in `.design/screens/mp3-splitter.md`.

## Success Criteria

The user has approved mockups for both screens, and the token file that produced them is
the same file the app uses.

## Risk Assessment

- **Approval takes more than one round.** Signal: the user requests changes to direction, not
  detail. Response: re-run the design skill with the feedback. Phases 4 and 5 do not wait
  on this phase; phase 6 starts only after the approval.
- **Design asks for behaviour outside the spec.** Signal: a mockup shows a control with no
  matching scenario. Response: remove it, or ask the user whether to add it to the spec;
  never build it silently.

## Implementation notes (2026-12-13)

- The skill's generated system targeted a landing page; only its type, colour, contrast and
  motion guidance was used. Font: Inter 4.1 variable from the official release
  (`rsms/inter`, zip SHA256 9883fdd4…b11e), licence alongside it.
- The contrast check became a repo script, `pnpm design:contrast`, which reads `tokens.css`
  and runs in CI (58 pairs, 0 failures), so the record cannot drift from the tokens.
- Rendering the mockups at 1200 x 800 and 960 x 640 found two layout faults, now fixed and
  documented: the lower panels overflowed, and the waveform panel shrank. Below about 760 px
  tall the content scrolls vertically.
- Design decision added: Split is disabled while suggested markers await review.
