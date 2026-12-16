//! Which audio stream of a file to read, and with which demuxer: an MP3 for the MP3 splitter, or
//! one audio stream of a probed video or audio file, with the probed demuxer forced.
//!
//! Decoding one audio stream maps only that stream, so its times can have another zero point than
//! a cut's (see `frames`). [`AudioInput::offset_secs`] measures the difference, so peaks and
//! silence can be reported on the cut's timeline.

use std::ffi::OsString;
use std::path::Path;

use tokio_util::sync::CancellationToken;

use crate::error::Result;
use crate::ffmpeg::Ffmpeg;
use crate::frames::{cut_maps, first_pts_secs};
use crate::media_info::MediaInfo;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioInput {
    demuxer: String,
    map: String,
    /// The video stream a cut maps with this audio, for files with video.
    video: Option<usize>,
    /// The stream's position among the file's audio streams.
    position: usize,
}

impl AudioInput {
    /// The first audio stream of an MP3 file.
    pub fn mp3() -> Self {
        Self {
            demuxer: "mp3".into(),
            map: "0:a:0".into(),
            video: None,
            position: 0,
        }
    }

    /// The audio stream at `position` among `info`'s audio streams.
    pub fn from_media(info: &MediaInfo, position: usize) -> Option<Self> {
        let stream = info.audio.get(position)?;
        Some(Self {
            demuxer: info.demuxer.clone(),
            map: format!("0:{}", stream.index),
            video: info.video.as_ref().map(|v| v.index),
            position,
        })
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

    /// Times read with only this stream mapped, plus this, are times on a cut's timeline. Also
    /// returns the stream's start on that timeline. An MP3's audio is the whole file: both are 0.
    pub(crate) async fn offset_secs(
        &self,
        ff: &Ffmpeg,
        path: &Path,
        cancel: &CancellationToken,
    ) -> Result<(f64, f64)> {
        if self.is_mp3() {
            return Ok((0.0, 0.0));
        }
        let demuxer = Some(self.demuxer.as_str());
        let alone = first_pts_secs(
            ff,
            path,
            demuxer,
            std::slice::from_ref(&self.map),
            0,
            cancel,
        )
        .await?;
        // In a cut the video comes first, then every audio stream in order.
        let cut: Vec<String> = cut_maps(self.video)
            .into_iter()
            .filter(|a| a != "-map")
            .collect();
        let output = self.position + usize::from(self.video.is_some());
        let in_cut = first_pts_secs(ff, path, demuxer, &cut, output, cancel).await?;
        Ok(match (alone, in_cut) {
            (Some(alone), Some(in_cut)) => (in_cut - alone, in_cut),
            _ => (0.0, 0.0),
        })
    }
}
