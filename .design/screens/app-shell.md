# Screen: app shell

Spec: `openspec/changes/add-app-shell/specs/app-shell/spec.md` (after archive:
`openspec/specs/app-shell/spec.md`). Mockup: [`../mockups/app-shell.html`](../mockups/app-shell.html).
Rules: [`../DESIGN.md`](../DESIGN.md).

## Layout

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ Desktop      │  Catalogue                                               │
│ Toolkits     │  Small tools that each do one job.                       │
│              │                                                          │
│ ▸ Catalogue  │  MULTIMEDIA                                              │
│              │  ┌────────────────────────┐                              │
│ MULTIMEDIA   │  │ ✂  MP3 Splitter         │                              │
│   MP3 Split… │  │ Split an MP3 into parts │                              │
│              │  │ without re-encoding.    │                              │
│              │  └────────────────────────┘                              │
│              │                                                          │
│ ⓘ About      │                                                          │
└──────────────┴──────────────────────────────────────────────────────────┘
```

- Sidebar, 232 px, `--sidebar`: product name; "Catalogue" item; one group per category with a
  caption-style heading and its tools; "About" pinned to the bottom.
- Main area: page title and one-line description, then the content.
- Catalogue: one section per category, tools as cards in a responsive grid (cards 280 px wide
  minimum). Each card: 20 px icon, tool name (section title style), description (body,
  secondary text). The whole card is one button.

## States

| State           | What the user sees                                                                                                                                                                                                                                               | Spec requirement                      |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Catalogue       | Sidebar with "Catalogue" selected; categories and tool cards                                                                                                                                                                                                     | Tool catalogue grouped by category    |
| Tool open       | Sidebar marks the tool with `--sidebar-accent`; main area shows the tool's header and content                                                                                                                                                                    | Navigate between catalogue and tools  |
| Engine checking | Catalogue renders immediately; tool cards show a small spinner and are not yet clickable (at most a moment)                                                                                                                                                      | Media engine availability             |
| Engine missing  | Main area shows an alert panel: warning icon, "Media engine unavailable", "The FFmpeg component bundled with Desktop Toolkits could not be started. Reinstall the app to restore it." Tool cards and sidebar items are disabled with the reason in their tooltip | Media engine availability             |
| About dialog    | Modal: app icon, "Desktop Toolkits", version; "Third-party software" section with the FFmpeg credit, licence name, a scrollable LGPL text area, and a "FFmpeg source code" link; "Close" button                                                                  | About dialog with third-party notices |
| Light / dark    | Follows the system; no control in the app                                                                                                                                                                                                                        | Theme follows the operating system    |
| Offline         | Identical; nothing is fetched                                                                                                                                                                                                                                    | Offline operation                     |

## Keyboard

| Key             | Action                                                         |
| --------------- | -------------------------------------------------------------- |
| Tab / Shift+Tab | Move between sidebar items, header and content in visual order |
| Up / Down       | Move between items within the sidebar list                     |
| Enter / Space   | Open the focused tool, catalogue or About                      |
| Escape          | Close the About dialog                                         |

## Accessible names

| Element              | Role                                    | Name                                     |
| -------------------- | --------------------------------------- | ---------------------------------------- |
| Sidebar              | `navigation`                            | "Tools"                                  |
| Category group       | `group`                                 | category name, for example "Multimedia"  |
| Sidebar tool item    | `link`, `aria-current="page"` when open | tool name                                |
| Catalogue card       | `button`                                | "{tool name}: {description}"             |
| About button         | `button`                                | "About Desktop Toolkits"                 |
| About dialog         | `dialog`                                | "About Desktop Toolkits"                 |
| Licence text         | `region`, scrollable, focusable         | "GNU Lesser General Public License text" |
| Engine-missing alert | `alert`                                 | "Media engine unavailable"               |
