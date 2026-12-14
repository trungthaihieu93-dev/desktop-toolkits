# Rust

- One error enum per crate, built with `thiserror`. Variants describe what a user can act on
  (file not found, not an MP3, folder not writable), not which call failed.
- Library code does not panic. `unwrap` and `expect` are denied outside tests by Clippy; do not
  work around that with `unreachable!` or indexing that can fail on user input.
- Never run a shell. Spawn programs directly with an argument list, so a path or tag can never
  be interpreted as a command.
- On Windows, spawn child processes with `CREATE_NO_WINDOW` so no console window flashes.
- Every long operation takes a cancellation token, and waits for its child process to exit
  before touching that process's files.
- Pure functions for anything that can be pure (snapping, naming, plan validation), with
  table-driven unit tests. Keep I/O at the edges.
- Parse external tool output only through functions tested against captured real output.
- Prefer the standard library and well-maintained crates; add a dependency only when it removes
  real complexity.
