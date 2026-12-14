# Frontend

- Call Rust only through `src/lib/ipc/`. It holds the TypeScript types that mirror the Rust
  types and one wrapper per command. ESLint blocks `invoke` anywhere else.
- Keep screen state in a pure reducer per tool, so behaviour is testable without rendering.
- Every asynchronous result carries the request it answers. Ignore results for an earlier file
  or an earlier request; never let a late result overwrite newer state.
- Wrap third-party widgets (for example the waveform library) in one adapter module, so the
  rest of the code and its tests do not depend on the widget.
- Use design tokens and the components in `src/components/ui/`. No hard-coded colours, sizes or
  fonts; values live in `src/styles/tokens.css` and are described in `.design/DESIGN.md`.
- Every action is reachable by keyboard, every control has an accessible name, and focus is
  always visible.
- Render text from files and tags as text. Never inject it as HTML.
- Nothing loads from the network: fonts, icons and styles ship with the app.
