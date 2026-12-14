# Design

## Context

See `proposal.md` for motivation and `specs/mp3-splitter/spec.md` for behaviour. Step-by-step
execution, with verification commands, is in `plans/261213-1327-desktop-toolkit-mp3-splitter/`
phases 4 to 8. The research behind these decisions is in that plan's `research/` folder.

## Goals / Non-Goals

**Goals:**

- Frame-exact, lossless cuts proven by tests on short, hour-long, constant and variable
  bitrate files.
- No sequence of user actions, tags or timing can overwrite, delete or truncate a file the
  splitter did not create.
- Media logic testable without the app: a Rust library with no Tauri dependency.

**Non-Goals:**

- Sample-accurate cuts, re-encoding, other formats, batch processing, cue sheets.
- Manually edited segment names; names come only from the template.

## Decisions

- **One cutting pass with the segment muxer, then a tagging pass per file.** FFmpeg's `segment`
  muxer copies the source's frames into one temporary file per segment in a single read, with cut
  times half a frame before each boundary and `-copyts`, so each segment starts on exactly its
  planned frame. Measured alternatives: input-side `-ss` adds one frame of pre-roll per cut;
  per-segment output-side `-ss`/`-to` is exact but re-reads the source for every segment (an
  hour-long file took about 1.6 s per segment, against 2.3 s for all five cuts in one pass).
  Cuts go into FFmpeg's NUT container, because FFmpeg cannot reopen an MP3 holding a single frame.
  A second stream-copy pass per file then adds the source's tags and cover art (cover art does not
  survive output-side seeking), the title and the track number. The MP3 muxer needs the cover
  picture's size, which only decoding finds, so the sidecar includes the JPEG and PNG decoders
  (zlib for PNG). A cover in another format makes the split fail with a media engine error; the
  user accepted JPEG and PNG only.
- **Snap in Rust, show snapped times.** Markers are snapped to the nearest multiple of
  `samples_per_frame / sample_rate` (1152 samples per frame for MPEG-1 Layer III, 576 for
  MPEG-2 and 2.5) before anything runs, so what the UI shows is what gets cut.
- **Exact duration from a stream-copy pass.** Probing reads tags with FFmpeg's metadata output
  and stream facts from its log, then counts frames with a stream copy to the `framecrc` muxer
  (one line per frame, with the frame duration in its header), because header-based estimates
  are wrong for variable bitrate files without a Xing header.
- **Peaks computed in Rust.** FFmpeg decodes to 8 kHz mono 16-bit PCM on stdout; Rust reduces it
  to min/max buckets while streaming. The webview receives only the peaks and plays the file
  through Tauri's asset protocol, so it never decodes a multi-hour file.
- **Temporary file, then rename.** FFmpeg writes each segment to a uniquely named temporary file
  in the output folder; it is renamed to its final name only after FFmpeg succeeds, with the
  conflict check repeated at rename time. Cancel and failure delete the temporary file. This is
  what makes the "never overwritten" and "no partial files" requirements hold even when files
  appear mid-run. Alternative: FFmpeg writing to the final name with `-y`, rejected because a
  cancelled overwrite would destroy the user's existing file.
- **The plan is rebuilt in Rust.** The split command receives markers and naming options and
  builds and validates the plan itself; it never executes a plan sent from the webview. Names are
  sanitised to one path component and compared case-insensitively.
- **Cancellable jobs with frontend ids.** Peaks, silence detection and splitting run as jobs
  whose ids the frontend generates. Cancelling an id before its job registers leaves a short-lived
  marker, so the job starts cancelled. FFmpeg children are killed when their job is dropped.
- **Results tagged with the request that caused them.** Each asynchronous result carries the
  file session and request number; the UI ignores results from an earlier file or request.

## Risks / Trade-offs

- [First frame of a segment can click, because MP3 frames borrow data from earlier frames] →
  Inherent to stream copy; stated in the spec and shown in the UI.
- [Silence times are on the decoded timeline, which omits the encoder's delay and padding] → A
  silent span within three frames of either end counts as touching it.
- [FFmpeg's log formats are not a stable contract] → FFmpeg version is pinned; parsers are
  tested against captured logs and re-captured with every version bump.
- [Playback position can drift from true position on variable bitrate files in the webview] →
  All cut times come from Rust; the UI notes that playback position is approximate for such files.
