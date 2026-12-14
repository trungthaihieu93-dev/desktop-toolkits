# Testing

## Which layer tests what

| Layer                             | Tool                                      | Proves                                                              |
| --------------------------------- | ----------------------------------------- | ------------------------------------------------------------------- |
| Media core unit tests             | `cargo test`                              | pure logic: snapping, naming, plan validation, parsers              |
| Media core integration tests      | `cargo test` with `MEDIA_CORE_FFMPEG`     | real splits against the bundled FFmpeg: lossless, frame-exact, safe |
| App crate unit tests              | `cargo test`                              | commands, jobs, error mapping                                       |
| Frontend unit and component tests | Vitest, Testing Library, mocked Tauri IPC | reducers, components, IPC wrappers                                  |
| End-to-end tests                  | WebdriverIO on the real debug app         | user flows through the real commands and FFmpeg                     |

## Rules

- Every OpenSpec scenario maps to at least one named test before its change is archived.
- Assert behaviour, not implementation. A refactor that keeps behaviour must keep tests green.
- Fixtures are committed, small, and reproducible from a script in `scripts/fixtures/`.
  Generated large inputs are built inside the test, never committed.
- Prove audio correctness with an independent check (for example frame-by-frame comparison),
  not with FFmpeg reporting on its own output.
- No test is skipped in CI. A test that needs FFmpeg fails, rather than skips, when `CI` is set
  and the binary is missing.
- No timing-dependent tests. Drive cancellation and races from callbacks or controlled inputs.
- Coverage is reported on every CI run and never gated. Do not add thresholds.
- Never weaken or delete a failing test to get green; fix the cause.
