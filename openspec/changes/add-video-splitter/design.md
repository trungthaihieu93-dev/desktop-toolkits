# Design

## Context

See `proposal.md` for motivation and `specs/` for behaviour. The steps, with their verification
commands, are in `plans/261215-0942-video-splitter-and-media-converter/`. The research behind these
decisions is in that plan's `research/` folder, and the red-team review is in its `plan.md`.

## Goals / Non-Goals

**Goals:**

- Lossless parts that start exactly on the keyframe the timeline showed, in every supported
  container. This includes files whose audio starts before their video.
- Precise parts that start within one frame of their marker.
- No sequence of user actions, file contents or timing can overwrite, delete or truncate a file the
  splitter did not create.
- The MP3 splitter keeps working whatever the state of the video engine.

**Non-Goals:**

- Smart cut (re-encoding only the start of each part), editing beyond cutting, batch processing.
- Live transcoded playback.
- GPL or nonfree components.

## Decisions

- **A second media engine.** On Linux, hardware video encoding links the engine to a system
  library (libva) that must be present at start-up. One engine would stop the MP3 splitter on
  systems without that library. Two engines cost about 1.5 MB.
- **One time reference.** Every time the engine reports or accepts is in the engine's seek
  coordinates, with the input's start time already removed. The splitter never subtracts the
  first video frame's time again: research measured that doing so moved cuts 1.4 s early. The
  preview element may use another origin. One conversion function measures it once per file and
  maps every seek and display through it.
- **Frame and keyframe times come from the engine, never from the preview.** The file is read once
  without decoding, which lists every video packet's time and keyframe flag. A two-hour MP4 takes
  about 1 s. The list stays in the backend and is sent to the frontend once, as bytes. Plans and
  cuts use the backend's copy only.
- **Lossless cut: one engine call per part.** Each call seeks the input to the exact keyframe time,
  copies the streams, and shifts timestamps so the part starts at zero. Snapping to the keyframe
  avoids the hidden pre-roll some players show.
- **Precise cut: full re-encode of each part.**
  - The encoder follows the source's codec: H.264 and HEVC through the operating system's encoder
    when this machine has one, VP9 and AV1 through the bundled encoders.
  - When no matching encoder exists, or the source does not fit it (for example 10-bit video on an
    8-bit encoder), the user chooses WebM (VP9 and Opus) or a lossless cut.
  - Smart cut is out: it needs encoder control that operating-system encoders don't offer.
- **Preview without decoding in the webview.** Playability is decided from the preview element's
  events, not from codec queries, which misreport. When the file does not play, the preview shows
  still frames from the engine, a keyframe while dragging and the exact frame on release. A 360p
  WebM copy is made only on request, and only this app instance can delete it.
- **Untrusted files.** After the first probe, every engine call on that file names the detected
  format, and only the enabled formats and codecs are allowed. Stream facts are checked against the
  packet listing, not taken from text that tags can spoof.

## Risks / Trade-offs

- Patent posture: the engine decodes H.264, HEVC and AAC, as virtually every bundled-media app
  does. This is recorded in `docs/architecture.md`; it is not legal advice.
- On Linux the preview depends on the system's GStreamer plugins. Without H.264 support, files
  fall back to still frames.
- Open-GOP keyframes may not be clean cut points. The precision notice says so where the parser
  cannot tell.
