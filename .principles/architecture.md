# Architecture

## Layers

| Layer      | Path                | Owns                                                                    | Must not                                          |
| ---------- | ------------------- | ----------------------------------------------------------------------- | ------------------------------------------------- |
| Media core | `crates/media-core` | FFmpeg invocation, probing, peaks, silence, split plans and execution   | depend on Tauri, or find FFmpeg itself            |
| App crate  | `src-tauri`         | finding the bundled FFmpeg, commands, jobs, error mapping, capabilities | contain media logic                               |
| Frontend   | `src`               | screens, state, calling commands                                        | spawn processes or touch the file system directly |

- Commands are thin: validate arguments, call the media core, map the result. If a command
  grows logic, that logic belongs in the media core where it can be tested without the app.
- The media core receives the FFmpeg path from its caller. Only the app crate decides where the
  bundled FFmpeg lives, and release builds never fall back to an FFmpeg on `PATH`.
- Decisions that protect user files are made in Rust. The frontend may preview a plan, but the
  split command rebuilds and validates the plan itself.

## Tools

- One tool is: one registry entry in `src/tools/registry.ts`, one folder `src/tools/<tool>/`,
  one command module `src-tauri/src/commands/<tool>.rs`, media logic in `crates/media-core`,
  and one OpenSpec capability.
- The shell (`src/app/`) knows tools only through the registry. ESLint enforces this.
- No plugin system, dynamic discovery or configuration layer until a real second case needs one.

## Long-running work

- Every operation that can take more than a moment runs as a job with an id the frontend
  creates, can be cancelled, and reports progress where it can.
- No job outlives the app: child processes are killed when their job is dropped or the app exits.
