//! Running the FFmpeg executable: process setup, cancellation and progress parsing.

pub(crate) mod parse;
mod progress;
mod runner;

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use tokio_util::sync::CancellationToken;

use crate::error::{MediaError, Result};

pub(crate) use progress::ProgressClock;
pub use runner::{GRACEFUL_STOP, kill_running};
pub(crate) use runner::{StdinMode, run_bytes, run_lines};

/// An FFmpeg executable. The caller decides where it lives; this crate never searches for one.
#[derive(Debug, Clone)]
pub struct Ffmpeg {
    path: PathBuf,
}

impl Ffmpeg {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Runs `ffmpeg -version` and returns its first line, proving the executable starts.
    pub async fn version(&self) -> Result<String> {
        let mut first_line = None;
        let out = run_lines(
            self,
            ["-hide_banner", "-version"],
            &CancellationToken::new(),
            StdinMode::Null,
            |line| {
                if first_line.is_none() {
                    first_line = Some(line.to_owned());
                }
            },
        )
        .await?;
        if !out.status.success() {
            return Err(out.failure());
        }
        first_line.ok_or_else(|| MediaError::UnexpectedOutput("empty -version output".into()))
    }

    /// A command for this executable: no shell, no console window on Windows, and the child is
    /// killed if its handle is dropped.
    pub(crate) fn command<I, S>(&self, args: I) -> tokio::process::Command
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        let mut cmd = tokio::process::Command::new(&self.path);
        cmd.args(args).kill_on_drop(true);
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd
    }
}
