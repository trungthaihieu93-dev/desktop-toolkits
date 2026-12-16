//! Parsers for FFmpeg's text output, shared by every probe: the `framecrc` packet listing on stdout
//! and the input dump on stderr.
//!
//! The input dump also prints a file's metadata, so a crafted tag can imitate its lines. Facts that
//! decide what the app does (codec, picture size, time base) are therefore taken from the
//! `framecrc` header, which tags cannot change; the input dump only adds descriptions.

/// The packet is a keyframe.
pub(crate) const KEY: u32 = 0x1;
/// The packet is decoded but not shown, such as pre-roll before an edit list's start.
pub(crate) const DISCARD: u32 = 0x4;

/// One packet line of `framecrc`: `stream, dts, pts, duration, size, crc[, F=0x..][, side data]`.
/// `framecrc` prints `F=` only when the flags are not exactly "keyframe".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Packet {
    pub stream: usize,
    pub dts: i64,
    pub pts: i64,
    pub duration: i64,
    pub size: u64,
    pub flags: u32,
}

impl Packet {
    pub fn is_key(&self) -> bool {
        self.flags & KEY != 0
    }

    pub fn is_discarded(&self) -> bool {
        self.flags & DISCARD != 0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FramecrcLine<'a> {
    /// `#key stream: value`, or `#key: value` for lines about the whole file.
    Header {
        key: &'a str,
        stream: Option<usize>,
        value: &'a str,
    },
    Packet(Packet),
    Other,
}

pub(crate) fn framecrc_line(line: &str) -> FramecrcLine<'_> {
    if let Some(header) = line.strip_prefix('#') {
        let Some((name, value)) = header.split_once(':') else {
            return FramecrcLine::Other;
        };
        let (key, stream) = match name.rsplit_once(' ') {
            Some((key, stream)) => match stream.parse() {
                Ok(stream) => (key, Some(stream)),
                Err(_) => (name, None),
            },
            None => (name, None),
        };
        return FramecrcLine::Header {
            key: key.trim(),
            stream,
            value: value.trim(),
        };
    }
    let mut fields = line.split(',').map(str::trim);
    let mut number = || fields.next().and_then(|f| f.parse::<i64>().ok());
    let (Some(stream), Some(dts), Some(pts), Some(duration), Some(size)) =
        (number(), number(), number(), number(), number())
    else {
        return FramecrcLine::Other;
    };
    // The CRC, then optional flags and side data.
    if fields.next().is_none_or(|crc| !crc.starts_with("0x")) {
        return FramecrcLine::Other;
    }
    let flags = fields
        .find_map(|f| f.strip_prefix("F=0x"))
        .map_or(Some(KEY), |hex| u32::from_str_radix(hex, 16).ok());
    match (usize::try_from(stream), u64::try_from(size), flags) {
        (Ok(stream), Ok(size), Some(flags)) => FramecrcLine::Packet(Packet {
            stream,
            dts,
            pts,
            duration,
            size,
            flags,
        }),
        _ => FramecrcLine::Other,
    }
}

/// `num/den`, as in a time base.
pub(crate) fn parse_ratio(text: &str) -> Option<(u64, u64)> {
    let (num, den) = text.trim().split_once('/')?;
    let (num, den) = (num.trim().parse().ok()?, den.trim().parse().ok()?);
    (den != 0).then_some((num, den))
}

/// The parts of FFmpeg's input dump the app reads.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct InputDump<'a> {
    /// The demuxer's names, such as `mov,mp4,m4a,3gp,3g2,mj2` or `matroska,webm`.
    pub demuxer: Option<&'a str>,
    pub duration_secs: Option<f64>,
    pub bitrate_kbps: Option<u32>,
    pub streams: Vec<DumpStream<'a>>,
}

/// One `Stream #0:N…: Kind: description` line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DumpStream<'a> {
    pub index: usize,
    /// `Video`, `Audio`, `Subtitle`, `Data` or `Attachment`.
    pub kind: &'a str,
    /// Everything after `Kind: `, such as `h264 (High), yuv420p(progressive), 1920x1080, …`.
    pub description: &'a str,
}

impl DumpStream<'_> {
    /// The comma-separated fields of the description, trimmed.
    pub fn fields(&self) -> Vec<&str> {
        self.description.split(", ").map(str::trim).collect()
    }

    pub fn is_attached_picture(&self) -> bool {
        self.description.contains("(attached pic)")
    }
}

/// Parses the dump of input 0 from FFmpeg's stderr, stopping at the output section.
pub(crate) fn input_dump(stderr: &str) -> InputDump<'_> {
    let mut dump = InputDump::default();
    for line in stderr.lines().map(str::trim) {
        if line.starts_with("Output #") || line.starts_with("Stream mapping:") {
            break;
        }
        if let Some(rest) = line.strip_prefix("Input #0, ") {
            if dump.demuxer.is_none() {
                dump.demuxer = rest.split_once(", from '").map(|(names, _)| names);
            }
        } else if let Some(rest) = line.strip_prefix("Duration:") {
            if dump.duration_secs.is_none() {
                dump.duration_secs = rest.split(',').next().and_then(parse_clock);
                dump.bitrate_kbps = rest
                    .split("bitrate:")
                    .nth(1)
                    .and_then(|r| r.trim().strip_suffix("kb/s"))
                    .and_then(|n| n.trim().parse().ok());
            }
        } else if let Some(stream) = parse_stream_line(line) {
            dump.streams.push(stream);
        }
    }
    dump
}

/// `Stream #0:1[0x101](eng): Audio: aac (LC), …` into its index, kind and description.
fn parse_stream_line(line: &str) -> Option<DumpStream<'_>> {
    let rest = line.strip_prefix("Stream #0:")?;
    let digits = rest.chars().take_while(char::is_ascii_digit).count();
    let index = rest[..digits].parse().ok()?;
    let (_, after) = rest[digits..].split_once(": ")?;
    let (kind, description) = after.split_once(": ")?;
    matches!(kind, "Video" | "Audio" | "Subtitle" | "Data" | "Attachment").then_some(DumpStream {
        index,
        kind,
        description: description.trim(),
    })
}

/// `HH:MM:SS.cc` into seconds; `N/A` gives `None`.
fn parse_clock(text: &str) -> Option<f64> {
    let mut parts = text.trim().split(':');
    let (h, m, s) = (parts.next()?, parts.next()?, parts.next()?);
    let secs =
        h.parse::<f64>().ok()? * 3600.0 + m.parse::<f64>().ok()? * 60.0 + s.parse::<f64>().ok()?;
    secs.is_finite().then_some(secs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_framecrc_headers() {
        assert_eq!(
            framecrc_line("#tb 0: 1/1000"),
            FramecrcLine::Header {
                key: "tb",
                stream: Some(0),
                value: "1/1000"
            }
        );
        assert_eq!(
            framecrc_line("#channel_layout_name 1: stereo"),
            FramecrcLine::Header {
                key: "channel_layout_name",
                stream: Some(1),
                value: "stereo"
            }
        );
        assert_eq!(
            framecrc_line("#software: Lavf63.16.100"),
            FramecrcLine::Header {
                key: "software",
                stream: None,
                value: "Lavf63.16.100"
            }
        );
    }

    #[test]
    fn reads_packets_and_their_flags() {
        let FramecrcLine::Packet(key) =
            framecrc_line("0,          0,          0,       40,     7144, 0x1a5538fa")
        else {
            panic!("a packet line");
        };
        assert_eq!(
            (key.stream, key.pts, key.duration, key.size),
            (0, 0, 40, 7144)
        );
        assert!(key.is_key() && !key.is_discarded());

        let FramecrcLine::Packet(other) =
            framecrc_line("0,         40,         80,       40,      512, 0x0badf00d, F=0x0")
        else {
            panic!("a packet line");
        };
        assert_eq!((other.dts, other.pts), (40, 80));
        assert!(!other.is_key());

        let FramecrcLine::Packet(preroll) = framecrc_line(
            "1,         -7,         -7,       20,      307, 0xe5999a9a, F=0x5, S=1, Skip Samples,       10, 0x02390039",
        ) else {
            panic!("a packet line");
        };
        assert_eq!(preroll.pts, -7);
        assert!(preroll.is_key() && preroll.is_discarded());
    }

    #[test]
    fn ignores_lines_that_are_not_packets() {
        assert_eq!(framecrc_line(""), FramecrcLine::Other);
        assert_eq!(framecrc_line("frame=  10 fps=0.0"), FramecrcLine::Other);
        assert_eq!(framecrc_line("0, 1, 2, 3, 4, nothex"), FramecrcLine::Other);
    }

    #[test]
    fn reads_ratios() {
        assert_eq!(parse_ratio("1/90000"), Some((1, 90_000)));
        assert_eq!(parse_ratio("1/0"), None);
        assert_eq!(parse_ratio("abc"), None);
    }

    const DUMP: &str = "Input #0, matroska,webm, from 'clip.mkv':
  Metadata:
    title           : Hello
  Duration: 00:01:02.50, start: 0.000000, bitrate: 560 kb/s
  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 320x240, SAR 1:1 DAR 4:3, 25 fps, 25 tbr, 1k tbn
    Metadata:
      ENCODER         : Lavc63.24.100 libvpx-vp9
  Stream #0:1[0x101](eng): Audio: opus, 48000 Hz, mono, fltp
  Stream #0:2: Video: mjpeg (Baseline), yuvj420p(pc), 300x300, 90k tbr, 90k tbn (attached pic)
Stream mapping:
  Stream #0:0 -> #0:0 (copy)
Output #0, ffmetadata, to 'pipe:':
  Stream #0:0: Video: vp9";

    #[test]
    fn reads_the_input_dump() {
        let dump = input_dump(DUMP);
        assert_eq!(dump.demuxer, Some("matroska,webm"));
        assert_eq!(dump.duration_secs, Some(62.5));
        assert_eq!(dump.bitrate_kbps, Some(560));
        let kinds: Vec<_> = dump.streams.iter().map(|s| (s.index, s.kind)).collect();
        assert_eq!(kinds, vec![(0, "Video"), (1, "Audio"), (2, "Video")]);
        assert_eq!(
            dump.streams[1].fields(),
            vec!["opus", "48000 Hz", "mono", "fltp"]
        );
        assert!(dump.streams[2].is_attached_picture());
        assert!(!dump.streams[0].is_attached_picture());
    }

    #[test]
    fn a_missing_duration_is_absent() {
        let dump = input_dump("Input #0, mpegts, from 'x.ts':\n  Duration: N/A, bitrate: N/A\n");
        assert_eq!(dump.duration_secs, None);
        assert_eq!(dump.bitrate_kbps, None);
    }
}
