# Design

## Context

See `proposal.md` for motivation and `specs/` for behaviour. The steps are in
`plans/261215-0942-video-splitter-and-media-converter/`, phases 5, 6 and 8, and the research is in
that plan's `research/` folder.

## Goals / Non-Goals

**Goals:**

- Every output is verified, in tests, by probing its container, codecs and duration.
- The app stays LGPL-compatible: H.264 and HEVC are encoded only by the operating system.
- The converter never replaces its source, whatever the user confirms.

**Non-Goals:**

- Filters, overlays, burned-in subtitles, batch conversion, per-encoder tuning.
- Equal quality across encoders.

## Decisions

- **Encoders by availability, not by list.** The engine lists every encoder it was built with,
  but operating-system encoders may still fail on a given machine. Each one is tested with a
  one-frame encode.
  - The test has a time limit, and hardware encoders are tested one at a time.
  - A pass or a definite failure is remembered for the session. An inconclusive result (busy or
    timed out) is not remembered, and the user can check again.
  - At planning time a fit check rejects an encoder that does not suit this source, such as a 10-bit
    source on an 8-bit encoder.
- **Media Foundation specifics.** Windows' encoders need 4:2:0 NV12 input, and HEVC needs the
  hardware mode. Research found that with yuv420p input the real 1080p jobs failed.
- **Remux rule.** Remux keeps the first video stream and every audio stream, and is offered only
  when each fits the target container. The plan lists any other stream it drops, such as subtitles.
- **Quality levels.** High, balanced and small map to one documented setting per encoder (constant
  quality for VP9 and AV1, the operating-system encoder's quality or bitrate, LAME's VBR level,
  bitrates for AAC and Opus, compression level for FLAC). They are comparable within one encoder,
  not across encoders.
- **Same-format conversions.** The default name in the source folder gets " (converted)", so it
  never collides with the source. The backend refuses the source as an output in every case.

## Risks / Trade-offs

- On Linux, MP4 with H.264 needs VAAPI hardware and the system libva. Without them only WebM, MKV
  and audio outputs are offered for video; the reason is shown.
- GitHub's Windows Server runners lack Microsoft's H.264 encoder, so the Windows path is covered by
  argument snapshot tests plus local runs. The macOS runner covers a real operating-system encode.
