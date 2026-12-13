//! An independent MPEG audio Layer III frame parser, used as ground truth: it reads frame headers
//! from the bytes, without FFmpeg.

use std::path::Path;

const BITRATES_V1: [u32; 15] = [
    0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
];
const BITRATES_V2: [u32; 15] = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

#[derive(Debug)]
pub struct Mp3File {
    /// Audio frames in order, each with its header. Excludes the Xing/Info/VBRI header frame.
    pub frames: Vec<Vec<u8>>,
    pub samples_per_frame: u32,
    pub sample_rate: u32,
    /// Frame count stored in a Xing/Info header, if the file has one.
    pub header_frame_count: Option<u32>,
}

impl Mp3File {
    pub fn read(path: &Path) -> Self {
        parse(&std::fs::read(path).expect("mp3 file is readable"))
    }

    pub fn duration_secs(&self) -> f64 {
        self.frames.len() as f64 * f64::from(self.samples_per_frame) / f64::from(self.sample_rate)
    }
}

pub fn parse(data: &[u8]) -> Mp3File {
    let mut i = id3v2_len(data);
    let mut frames = Vec::new();
    let mut header_frame_count = None;
    let mut format = None;
    let mut first = true;
    while i + 4 <= data.len() {
        if data[i..].starts_with(b"TAG") || data[i..].starts_with(b"APETAGEX") {
            break;
        }
        let h = &data[i..i + 4];
        assert!(
            h[0] == 0xFF && h[1] & 0xE0 == 0xE0,
            "lost frame sync at byte {i}"
        );
        let version = (h[1] >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
        assert!(
            version != 1 && (h[1] >> 1) & 3 == 1,
            "not MPEG Layer III at byte {i}"
        );
        let mpeg1 = version == 3;
        let bitrate = if mpeg1 { BITRATES_V1 } else { BITRATES_V2 }[usize::from(h[2] >> 4)] * 1000;
        let rates: [u32; 3] = match version {
            3 => [44_100, 48_000, 32_000],
            2 => [22_050, 24_000, 16_000],
            _ => [11_025, 12_000, 8_000],
        };
        let sample_rate = rates[usize::from((h[2] >> 2) & 3)];
        let padding = u32::from((h[2] >> 1) & 1);
        let mono = h[3] >> 6 == 3;
        let len = ((if mpeg1 { 144 } else { 72 }) * bitrate / sample_rate + padding) as usize;
        assert!(
            len > 4 && i + len <= data.len(),
            "bad frame length at byte {i}"
        );
        let frame = &data[i..i + len];
        format = Some((if mpeg1 { 1152 } else { 576 }, sample_rate));

        let side_info = match (mpeg1, mono) {
            (true, true) => 17,
            (true, false) => 32,
            (false, true) => 9,
            (false, false) => 17,
        };
        let tag = &frame[4 + side_info..(8 + side_info).min(len)];
        if first && (tag == b"Xing" || tag == b"Info") {
            let flags =
                u32::from_be_bytes(frame[8 + side_info..12 + side_info].try_into().unwrap());
            if flags & 1 == 1 {
                header_frame_count = Some(u32::from_be_bytes(
                    frame[12 + side_info..16 + side_info].try_into().unwrap(),
                ));
            }
        } else if !(first && frame.get(36..40) == Some(b"VBRI")) {
            frames.push(frame.to_vec());
        }
        first = false;
        i += len;
    }
    let (samples_per_frame, sample_rate) = format.expect("at least one frame");
    Mp3File {
        frames,
        samples_per_frame,
        sample_rate,
        header_frame_count,
    }
}

fn id3v2_len(data: &[u8]) -> usize {
    if data.len() < 10 || &data[..3] != b"ID3" {
        return 0;
    }
    let size = data[6..10]
        .iter()
        .fold(0usize, |acc, &b| (acc << 7) | usize::from(b & 0x7F));
    let footer = if data[5] & 0x10 != 0 { 10 } else { 0 };
    10 + size + footer
}
