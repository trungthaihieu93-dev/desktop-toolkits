//! Builds long MP3 files inside a test by repeating a short fixture's audio frames, so no large
//! file is committed.

use std::io::Write;
use std::path::{Path, PathBuf};

use media_core::Ffmpeg;

use super::mp3_frames::Mp3File;

/// Writes the audio frames of `source`, repeated until at least `secs` long, with no header frame.
pub fn repeat_frames(source: &Path, secs: f64, dest: &Path) -> PathBuf {
    let mp3 = Mp3File::read(source);
    let frame_secs = f64::from(mp3.samples_per_frame) / f64::from(mp3.sample_rate);
    let needed = (secs / frame_secs).ceil() as usize;
    let mut out =
        std::io::BufWriter::new(std::fs::File::create(dest).expect("long fixture is writable"));
    for frame in mp3.frames.iter().cycle().take(needed) {
        out.write_all(frame).expect("long fixture is writable");
    }
    out.flush().expect("long fixture is writable");
    dest.to_path_buf()
}

/// Copies `raw` through FFmpeg's MP3 muxer, which adds a Xing/Info header with the frame count.
pub fn with_header(ff: &Ffmpeg, raw: &Path, dest: &Path) -> PathBuf {
    let status = std::process::Command::new(ff.path())
        .args([
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "mp3",
            "-i",
        ])
        .arg(raw)
        .args(["-map", "0:a:0", "-c", "copy", "-f", "mp3"])
        .arg(dest)
        .status()
        .expect("ffmpeg runs");
    assert!(
        status.success(),
        "ffmpeg could not add a header to {}",
        raw.display()
    );
    dest.to_path_buf()
}
