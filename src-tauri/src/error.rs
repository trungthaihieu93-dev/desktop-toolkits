//! The one error type commands return to the frontend: a stable code the UI maps to a message,
//! a fallback message, and optional detail for diagnostics.

use media_core::MediaError;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    FileNotFound,
    NotMp3,
    NotMedia,
    EngineUnavailable,
    /// The engine cannot start because a system library is missing; the detail names it.
    EngineDependencyMissing,
    EngineFailed,
    /// No encoder that suits the request works on this computer; the message says why.
    EncoderUnavailable,
    /// The video's frame table has not been read yet, or the file changed since.
    FrameTableNotReady,
    FolderNotWritable,
    WouldOverwriteSource,
    NameConflict,
    DiskFull,
    InvalidTemplate,
    InvalidMarkers,
    InvalidSettings,
    InvalidArgument,
    /// Reading the file took longer than its time limit, as on a stalled network drive.
    TimedOut,
    Cancelled,
    Internal,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: ErrorCode,
    pub message: String,
    pub detail: Option<String>,
}

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            detail: None,
        }
    }

    pub fn invalid_argument(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidArgument, message)
    }

    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }
}

impl From<MediaError> for AppError {
    fn from(error: MediaError) -> Self {
        let text = error.to_string();
        match error {
            MediaError::FileNotFound(path) => {
                AppError::new(ErrorCode::FileNotFound, "The file was not found.")
                    .with_detail(path.display().to_string())
            }
            MediaError::NotMp3(path) => {
                AppError::new(ErrorCode::NotMp3, "The file does not contain MP3 audio.")
                    .with_detail(path.display().to_string())
            }
            MediaError::NotMedia(path) => AppError::new(
                ErrorCode::NotMedia,
                "The file is not a media file the app can read.",
            )
            .with_detail(path.display().to_string()),
            MediaError::FfmpegMissing { .. } => AppError::new(
                ErrorCode::EngineUnavailable,
                "The media engine could not be started.",
            )
            .with_detail(text),
            MediaError::EngineDependencyMissing { library } => AppError::new(
                ErrorCode::EngineDependencyMissing,
                format!("The media engine needs the system library {library}."),
            )
            .with_detail(library),
            MediaError::FfmpegFailed { stderr_tail, .. }
            | MediaError::UnexpectedOutput(stderr_tail) => AppError::new(
                ErrorCode::EngineFailed,
                "The media engine reported an error.",
            )
            .with_detail(stderr_tail),
            MediaError::OutputFolderNotWritable(path) => AppError::new(
                ErrorCode::FolderNotWritable,
                "The output folder is not writable.",
            )
            .with_detail(path.display().to_string()),
            MediaError::WouldOverwriteSource(path) => AppError::new(
                ErrorCode::WouldOverwriteSource,
                "The output would overwrite the source file.",
            )
            .with_detail(path.display().to_string()),
            MediaError::NameConflict(path) => AppError::new(
                ErrorCode::NameConflict,
                "A file with this name appeared in the output folder.",
            )
            .with_detail(path.display().to_string()),
            MediaError::DiskFull(path) => {
                let error = AppError::new(ErrorCode::DiskFull, "The disk is full.");
                if path.as_os_str().is_empty() {
                    error
                } else {
                    error.with_detail(path.display().to_string())
                }
            }
            MediaError::InvalidTemplate(message) => {
                AppError::new(ErrorCode::InvalidTemplate, message)
            }
            MediaError::InvalidMarkers(message) => {
                AppError::new(ErrorCode::InvalidMarkers, message)
            }
            MediaError::InvalidSettings(message) => {
                AppError::new(ErrorCode::InvalidSettings, message)
            }
            MediaError::TimedOut(path) => {
                AppError::new(ErrorCode::TimedOut, "Reading the file took too long.")
                    .with_detail(path.display().to_string())
            }
            MediaError::Cancelled => AppError::new(ErrorCode::Cancelled, "Cancelled."),
            MediaError::Io { .. } => {
                AppError::new(ErrorCode::Internal, "A file could not be read or written.")
                    .with_detail(text)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn maps_every_media_error_to_a_stable_code() {
        let cases = [
            (
                MediaError::FileNotFound(PathBuf::from("a.mp3")),
                ErrorCode::FileNotFound,
            ),
            (
                MediaError::NotMp3(PathBuf::from("a.mp3")),
                ErrorCode::NotMp3,
            ),
            (
                MediaError::NotMedia(PathBuf::from("a.bin")),
                ErrorCode::NotMedia,
            ),
            (
                MediaError::FfmpegMissing {
                    path: PathBuf::from("ffmpeg"),
                    source: std::io::Error::from(std::io::ErrorKind::NotFound),
                },
                ErrorCode::EngineUnavailable,
            ),
            (
                MediaError::EngineDependencyMissing {
                    library: "libva.so.2".into(),
                },
                ErrorCode::EngineDependencyMissing,
            ),
            (
                MediaError::FfmpegFailed {
                    code: Some(1),
                    stderr_tail: "boom".into(),
                },
                ErrorCode::EngineFailed,
            ),
            (
                MediaError::UnexpectedOutput("odd".into()),
                ErrorCode::EngineFailed,
            ),
            (
                MediaError::OutputFolderNotWritable(PathBuf::from("out")),
                ErrorCode::FolderNotWritable,
            ),
            (
                MediaError::WouldOverwriteSource(PathBuf::from("a.mp3")),
                ErrorCode::WouldOverwriteSource,
            ),
            (
                MediaError::NameConflict(PathBuf::from("b.mp3")),
                ErrorCode::NameConflict,
            ),
            (
                MediaError::DiskFull(PathBuf::from("out")),
                ErrorCode::DiskFull,
            ),
            (
                MediaError::InvalidTemplate("x".into()),
                ErrorCode::InvalidTemplate,
            ),
            (
                MediaError::InvalidMarkers("x".into()),
                ErrorCode::InvalidMarkers,
            ),
            (
                MediaError::InvalidSettings("x".into()),
                ErrorCode::InvalidSettings,
            ),
            (
                MediaError::TimedOut(PathBuf::from("a.mkv")),
                ErrorCode::TimedOut,
            ),
            (MediaError::Cancelled, ErrorCode::Cancelled),
            (
                MediaError::Io {
                    path: PathBuf::from("x"),
                    source: std::io::Error::other("disk full"),
                },
                ErrorCode::Internal,
            ),
        ];
        for (error, code) in cases {
            assert_eq!(AppError::from(error).code, code);
        }
    }

    #[test]
    fn keeps_engine_output_as_detail() {
        let error = AppError::from(MediaError::FfmpegFailed {
            code: Some(1),
            stderr_tail: "No space left".into(),
        });
        assert_eq!(error.detail.as_deref(), Some("No space left"));
    }

    #[test]
    fn serialises_codes_in_camel_case() {
        let json =
            serde_json::to_value(AppError::new(ErrorCode::WouldOverwriteSource, "m")).unwrap();
        assert_eq!(json["code"], "wouldOverwriteSource");
        assert_eq!(json["message"], "m");
        assert!(json["detail"].is_null());
    }
}
