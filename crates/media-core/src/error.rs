use std::path::PathBuf;

/// Everything that can go wrong in the media core, phrased as what the user can act on.
#[derive(Debug, thiserror::Error)]
pub enum MediaError {
    #[error("file not found: {0}")]
    FileNotFound(PathBuf),

    #[error("not an MP3 file: {0}")]
    NotMp3(PathBuf),

    #[error("not a media file the app can read: {0}")]
    NotMedia(PathBuf),

    #[error("the media engine could not be started: {path}")]
    FfmpegMissing {
        path: PathBuf,
        source: std::io::Error,
    },

    #[error("the media engine needs the system library {library}")]
    EngineDependencyMissing { library: String },

    #[error("the media engine failed (exit code {code:?}): {stderr_tail}")]
    FfmpegFailed {
        code: Option<i32>,
        stderr_tail: String,
    },

    #[error("the output folder is not writable: {0}")]
    OutputFolderNotWritable(PathBuf),

    #[error("the output would overwrite the source file: {0}")]
    WouldOverwriteSource(PathBuf),

    #[error("a file already exists at {0}")]
    NameConflict(PathBuf),

    #[error("the disk is full: {0}")]
    DiskFull(PathBuf),

    #[error("invalid file name template: {0}")]
    InvalidTemplate(String),

    #[error("invalid markers: {0}")]
    InvalidMarkers(String),

    #[error("invalid settings: {0}")]
    InvalidSettings(String),

    #[error("reading the file took longer than the time limit: {0}")]
    TimedOut(PathBuf),

    #[error("cancelled")]
    Cancelled,

    #[error("unexpected media engine output: {0}")]
    UnexpectedOutput(String),

    #[error("file system error at {path}: {source}")]
    Io {
        path: PathBuf,
        source: std::io::Error,
    },
}

impl MediaError {
    pub(crate) fn io(path: impl Into<PathBuf>, source: std::io::Error) -> Self {
        MediaError::Io {
            path: path.into(),
            source,
        }
    }
}

pub type Result<T> = std::result::Result<T, MediaError>;
