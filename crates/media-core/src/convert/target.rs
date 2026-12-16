//! What a conversion writes: the target formats, which codecs each container holds, and when the
//! source's streams can be copied into another container unchanged (remux).

use serde::{Deserialize, Serialize};

use crate::encoders::VideoCodec;
use crate::encoding::{AudioCodec, Quality};
use crate::media_info::{Container, MediaInfo};

/// Video output formats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VideoFormat {
    Mp4,
    Webm,
    Mkv,
}

impl VideoFormat {
    pub fn container(self) -> Container {
        match self {
            VideoFormat::Mp4 => Container::Mp4,
            VideoFormat::Webm => Container::Webm,
            VideoFormat::Mkv => Container::Mkv,
        }
    }

    /// The video codecs this format offers.
    pub fn codecs(self) -> &'static [VideoCodec] {
        match self {
            VideoFormat::Mp4 => &[VideoCodec::H264, VideoCodec::Hevc],
            VideoFormat::Webm => &[VideoCodec::Vp9, VideoCodec::Av1],
            VideoFormat::Mkv => &[
                VideoCodec::H264,
                VideoCodec::Hevc,
                VideoCodec::Vp9,
                VideoCodec::Av1,
            ],
        }
    }

    /// The audio codecs this format offers: one for MP4 and WebM, both for MKV.
    pub fn audio_codecs(self) -> &'static [AudioCodec] {
        match self {
            VideoFormat::Mp4 => &[AudioCodec::Aac],
            VideoFormat::Webm => &[AudioCodec::Opus],
            VideoFormat::Mkv => &[AudioCodec::Aac, AudioCodec::Opus],
        }
    }

    /// The audio codec that goes with `video` in this format when none is chosen.
    pub fn audio_codec(self, video: VideoCodec) -> AudioCodec {
        match (self, video) {
            (VideoFormat::Webm, _) | (VideoFormat::Mkv, VideoCodec::Vp9 | VideoCodec::Av1) => {
                AudioCodec::Opus
            }
            _ => AudioCodec::Aac,
        }
    }
}

/// Audio output formats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AudioFormat {
    Mp3,
    M4a,
    Wav,
    Flac,
    Opus,
}

impl AudioFormat {
    pub fn container(self) -> Container {
        match self {
            AudioFormat::Mp3 => Container::Mp3,
            AudioFormat::M4a => Container::M4a,
            AudioFormat::Wav => Container::Wav,
            AudioFormat::Flac => Container::Flac,
            AudioFormat::Opus => Container::Opus,
        }
    }

    /// The codec written, given the source audio codec (WAV keeps 24 bits from lossless sources).
    pub fn codec(self, source_codec: &str) -> AudioCodec {
        match self {
            AudioFormat::Mp3 => AudioCodec::Mp3,
            AudioFormat::M4a => AudioCodec::Aac,
            AudioFormat::Flac => AudioCodec::Flac,
            AudioFormat::Opus => AudioCodec::Opus,
            AudioFormat::Wav => {
                let deep = matches!(source_codec, "flac" | "alac")
                    || source_codec.starts_with("pcm_s24")
                    || source_codec.starts_with("pcm_s32")
                    || source_codec.starts_with("pcm_f32");
                if deep {
                    AudioCodec::Pcm24
                } else {
                    AudioCodec::Pcm16
                }
            }
        }
    }

    /// Whether the format holds cover art.
    pub fn holds_cover_art(self) -> bool {
        matches!(
            self,
            AudioFormat::Mp3 | AudioFormat::M4a | AudioFormat::Flac
        )
    }
}

/// Output heights the converter offers; never above the source's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Resolution {
    #[default]
    Source,
    P2160,
    P1080,
    P720,
    P480,
}

impl Resolution {
    /// The target height, or `None` to keep the source's.
    pub fn height(self) -> Option<u32> {
        match self {
            Resolution::Source => None,
            Resolution::P2160 => Some(2160),
            Resolution::P1080 => Some(1080),
            Resolution::P720 => Some(720),
            Resolution::P480 => Some(480),
        }
    }
}

/// What the user asked to write.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    rename_all = "camelCase",
    tag = "kind",
    rename_all_fields = "camelCase"
)]
pub enum Target {
    /// Copy the streams unchanged into another container.
    Remux { container: Container },
    Video {
        format: VideoFormat,
        codec: VideoCodec,
        #[serde(default)]
        resolution: Resolution,
        #[serde(default)]
        quality: Quality,
        /// The audio codec, one of the format's; `None` for the one that goes with `codec`.
        #[serde(default)]
        audio: Option<AudioCodec>,
    },
    Audio {
        format: AudioFormat,
        #[serde(default)]
        quality: Quality,
    },
}

impl Target {
    pub fn container(&self) -> Container {
        match self {
            Target::Remux { container } => *container,
            Target::Video { format, .. } => format.container(),
            Target::Audio { format, .. } => format.container(),
        }
    }
}

/// Whether `container` can hold a stream of FFmpeg codec `codec`.
pub fn container_holds(container: Container, codec: &str) -> bool {
    let video = |list: &[&str]| list.contains(&codec);
    match container {
        Container::Mkv => true,
        Container::Mp4 | Container::Mov => video(&[
            "h264", "hevc", "vp9", "av1", "mpeg4", "aac", "mp3", "opus", "flac", "ac3", "eac3",
            "alac",
        ]),
        Container::Webm => video(&["vp8", "vp9", "av1", "opus", "vorbis"]),
        Container::Ts => video(&[
            "h264",
            "hevc",
            "mpeg2video",
            "aac",
            "mp3",
            "mp2",
            "ac3",
            "eac3",
            "opus",
        ]),
        Container::Avi => video(&["mpeg4", "h264", "mp3", "ac3"]),
        Container::M4a => video(&["aac", "alac"]),
        Container::Mp3 => codec == "mp3",
        Container::Flac => codec == "flac",
        Container::Opus => codec == "opus",
        Container::Ogg => video(&["opus", "vorbis", "flac"]),
        Container::Wav => codec.starts_with("pcm_"),
        Container::Aac => codec == "aac",
    }
}

/// A remux the converter can offer for a source.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemuxOption {
    pub container: Container,
    /// Streams the remux leaves out, such as subtitles, in words.
    pub left_out: Vec<String>,
}

/// Containers the source's video (if any) and every audio stream can be copied into, other than
/// the source's own: a remux into the same container would copy the file unchanged.
pub fn remux_options(info: &MediaInfo) -> Vec<RemuxOption> {
    let candidates: &[Container] = if info.video.is_some() {
        &[Container::Mp4, Container::Mkv, Container::Webm]
    } else {
        &[
            Container::M4a,
            Container::Mp3,
            Container::Flac,
            Container::Opus,
            Container::Mkv,
        ]
    };
    let mut left_out = Vec::new();
    if info.other_stream_count > 0 {
        left_out.push(format!(
            "{} other stream{} (subtitles or data)",
            info.other_stream_count,
            if info.other_stream_count == 1 {
                ""
            } else {
                "s"
            }
        ));
    }
    // A remux copies the video and the audio only, so cover art is left out even between audio
    // formats that hold pictures.
    if info.has_cover_art {
        left_out.push("cover art".to_owned());
    }
    candidates
        .iter()
        .copied()
        .filter(|&c| c != info.container)
        .filter(|&c| {
            info.video
                .as_ref()
                .is_none_or(|v| container_holds(c, &v.codec))
                && info.audio.iter().all(|a| container_holds(c, &a.codec))
        })
        .map(|container| RemuxOption {
            container,
            left_out: left_out.clone(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::media_info::{AudioStream, VideoStream};
    use crate::probe::Tags;

    fn media(container: Container, video: Option<&str>, audio: &[&str]) -> MediaInfo {
        MediaInfo {
            path: PathBuf::from("clip"),
            container,
            demuxer: "matroska".into(),
            duration_secs: Some(10.0),
            bitrate_kbps: None,
            video: video.map(|codec| VideoStream {
                index: 0,
                codec: codec.into(),
                profile: None,
                width: 1920,
                height: 1080,
                pixel_format: None,
                bit_depth: 8,
                frame_rate: None,
            }),
            audio: audio
                .iter()
                .enumerate()
                .map(|(i, codec)| AudioStream {
                    index: i + 1,
                    codec: (*codec).into(),
                    sample_rate: None,
                    channel_layout: None,
                })
                .collect(),
            other_stream_count: 1,
            tags: Tags::default(),
            has_cover_art: false,
            cover_art_stream: None,
        }
    }

    #[test]
    fn h264_and_aac_in_mkv_remux_to_mp4_but_not_webm() {
        let options = remux_options(&media(Container::Mkv, Some("h264"), &["aac"]));
        let containers: Vec<_> = options.iter().map(|o| o.container).collect();
        assert_eq!(containers, vec![Container::Mp4]);
        assert_eq!(
            options[0].left_out,
            vec!["1 other stream (subtitles or data)"]
        );
    }

    #[test]
    fn vp9_and_opus_remux_to_mp4_and_mkv() {
        let options = remux_options(&media(Container::Webm, Some("vp9"), &["opus"]));
        let containers: Vec<_> = options.iter().map(|o| o.container).collect();
        assert_eq!(containers, vec![Container::Mp4, Container::Mkv]);
    }

    #[test]
    fn every_audio_stream_must_fit() {
        let options = remux_options(&media(Container::Mkv, Some("h264"), &["aac", "pcm_s16le"]));
        assert!(options.is_empty());
    }

    #[test]
    fn audio_files_remux_between_audio_containers() {
        let options = remux_options(&media(Container::Aac, None, &["aac"]));
        let containers: Vec<_> = options.iter().map(|o| o.container).collect();
        assert_eq!(containers, vec![Container::M4a, Container::Mkv]);
    }

    #[test]
    fn remuxes_say_they_leave_out_cover_art_with_or_without_video() {
        let mut song = media(Container::Mp3, None, &["mp3"]);
        song.other_stream_count = 0;
        song.has_cover_art = true;
        let options = remux_options(&song);
        assert!(!options.is_empty());
        assert!(options.iter().all(|o| o.left_out == vec!["cover art"]));

        let mut clip = media(Container::Mkv, Some("h264"), &["aac"]);
        clip.has_cover_art = true;
        assert_eq!(
            remux_options(&clip)[0].left_out,
            vec!["1 other stream (subtitles or data)", "cover art"]
        );
    }

    #[test]
    fn formats_pair_video_and_audio_codecs() {
        assert_eq!(
            VideoFormat::Mp4.audio_codec(VideoCodec::Hevc),
            AudioCodec::Aac
        );
        assert_eq!(
            VideoFormat::Webm.audio_codec(VideoCodec::Av1),
            AudioCodec::Opus
        );
        assert_eq!(
            VideoFormat::Mkv.audio_codec(VideoCodec::Vp9),
            AudioCodec::Opus
        );
        assert_eq!(
            VideoFormat::Mkv.audio_codec(VideoCodec::H264),
            AudioCodec::Aac
        );
        assert!(!VideoFormat::Mp4.codecs().contains(&VideoCodec::Vp9));
        assert_eq!(VideoFormat::Mp4.audio_codecs(), [AudioCodec::Aac]);
        assert_eq!(VideoFormat::Webm.audio_codecs(), [AudioCodec::Opus]);
        assert_eq!(
            VideoFormat::Mkv.audio_codecs(),
            [AudioCodec::Aac, AudioCodec::Opus]
        );
    }

    #[test]
    fn wav_keeps_24_bits_from_lossless_sources() {
        assert_eq!(AudioFormat::Wav.codec("flac"), AudioCodec::Pcm24);
        assert_eq!(AudioFormat::Wav.codec("pcm_s24le"), AudioCodec::Pcm24);
        assert_eq!(AudioFormat::Wav.codec("aac"), AudioCodec::Pcm16);
    }

    #[test]
    fn containers_know_their_codecs() {
        assert!(container_holds(Container::Mp4, "hevc"));
        assert!(!container_holds(Container::Webm, "h264"));
        assert!(container_holds(Container::Wav, "pcm_s24le"));
        assert!(!container_holds(Container::Mp3, "aac"));
        assert!(container_holds(Container::Mkv, "anything"));
    }
}
