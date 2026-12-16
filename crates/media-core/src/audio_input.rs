//! Which audio stream of a file to read, and with which demuxer: an MP3 for the MP3 splitter, or
//! one stream of a video or audio file, with the demuxer the probe detected forced.

use std::ffi::OsString;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioInput {
    demuxer: String,
    map: String,
}

impl AudioInput {
    /// The first audio stream of an MP3 file.
    pub fn mp3() -> Self {
        Self {
            demuxer: "mp3".into(),
            map: "0:a:0".into(),
        }
    }

    /// Stream `index` of a file read with `demuxer`.
    pub fn stream(demuxer: &str, index: usize) -> Self {
        Self {
            demuxer: demuxer.into(),
            map: format!("0:{index}"),
        }
    }

    pub fn is_mp3(&self) -> bool {
        self.demuxer == "mp3"
    }

    /// `-f <demuxer> -i <path>`.
    pub(crate) fn input_args(&self, path: &Path) -> Vec<OsString> {
        vec![
            "-f".into(),
            self.demuxer.clone().into(),
            "-i".into(),
            path.as_os_str().to_owned(),
        ]
    }

    /// `-map <stream>`.
    pub(crate) fn map_args(&self) -> Vec<OsString> {
        vec!["-map".into(), self.map.clone().into()]
    }
}
