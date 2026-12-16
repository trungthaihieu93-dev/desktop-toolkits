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

/// Runs `work` with a time limit. `work` gets a token to pass to its FFmpeg calls; when the limit
/// passes, the token is cancelled and FFmpeg has exited before this returns
/// [`MediaError::TimedOut`]. A cancel from the caller is still reported as a cancel.
pub(crate) async fn within_time_limit<T, F>(
    path: &Path,
    cancel: &CancellationToken,
    limit: std::time::Duration,
    work: impl FnOnce(CancellationToken) -> F,
) -> Result<T>
where
    F: std::future::Future<Output = Result<T>>,
{
    let token = cancel.child_token();
    let run = work(token.clone());
    tokio::pin!(run);
    tokio::select! {
        result = &mut run => result,
        () = tokio::time::sleep(limit) => {
            token.cancel();
            match run.await {
                Err(MediaError::Cancelled) if !cancel.is_cancelled() => {
                    Err(MediaError::TimedOut(path.to_path_buf()))
                }
                // It finished, or the caller cancelled, just as the time ran out.
                other => other,
            }
        }
    }
}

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
