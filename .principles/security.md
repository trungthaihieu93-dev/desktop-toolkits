# Security

## User files

- Never overwrite, delete or truncate a file the app did not create, unless the user confirmed
  that specific replacement. Write to a temporary file and rename on success.
- Output names are single path components. Anything from tags or templates is sanitised before
  it touches the file system, and outputs never resolve to the input file.

## Commands and capabilities

- Every command validates its arguments in Rust, even though the webview only loads the app's
  own content. A path built from a tag is the realistic way a bad value arrives.
- Grant the narrowest capability that works, list capabilities explicitly in
  `tauri.conf.json`, and never grant shell or wildcard file-system permissions.
- Keep the CSP at `'self'` plus only what a feature needs (for example `media-src` for the asset
  protocol). Nothing is loaded from the network. Code that injects `<style>` elements takes the
  page's nonce from `src/lib/style-nonce.ts`; never add `'unsafe-inline'` to the release CSP.
- On Linux, Tauri's media plugin reads media files directly and is not limited by the asset
  protocol scope. This is a known platform difference, not a reason to widen scopes elsewhere.

## Processes

- Spawn the bundled FFmpeg directly with an argument list; never through a shell. Force the
  input format (`-f mp3`) when reading user files.

## Supply chain and secrets

- No secrets, certificates or keys in the repository or in logs. CI secrets are scoped to the
  step that needs them.
- Pin third-party GitHub Actions to commit SHAs. Install JavaScript dependencies from the
  lockfile, and respect the package manager's minimum release age instead of adding exemptions.
- FFmpeg is built from a signature-verified source tarball with a pinned version, and its
  binaries are fetched with checksum verification.
