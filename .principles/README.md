# Coding principles

Short rules for judgment calls that tools cannot check. Anything a linter or compiler can
enforce lives in configuration instead: `Cargo.toml` `[workspace.lints]`, `clippy.toml`,
`eslint.config.js`, `tsconfig.json`, `.prettierrc.json`.

| File                               | Read it when you                                                       |
| ---------------------------------- | ---------------------------------------------------------------------- |
| [architecture.md](architecture.md) | add a tool, a crate, a command, or move code between layers            |
| [rust.md](rust.md)                 | write or review Rust                                                   |
| [frontend.md](frontend.md)         | write or review React or TypeScript                                    |
| [testing.md](testing.md)           | add or change behaviour, fixtures or CI                                |
| [security.md](security.md)         | touch file paths, processes, capabilities, CSP, CI secrets or releases |

General rules for every change:

- Behaviour is specified in `openspec/` first. Change the spec in the same commit as the code.
- Keep it simple. Add an abstraction only when a second real case needs it.
- Deliver what was asked, fully, and nothing extra.
- No fake data, mocks in production code, or shortcuts that only satisfy a check.
