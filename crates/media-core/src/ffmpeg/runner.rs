use std::ffi::OsStr;
use std::process::{ExitStatus, Stdio};
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio_util::sync::CancellationToken;

use super::Ffmpeg;
use crate::error::{MediaError, Result};

/// How long a split run gets to finish cleanly after `q` before it is killed.
const GRACEFUL_STOP: Duration = Duration::from_secs(3);
/// Characters of stderr kept in an error message.
const STDERR_TAIL: usize = 2_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StdinMode {
    /// No stdin; cancellation kills the process. Pass `-nostdin` with this mode.
    Null,
    /// Piped stdin; cancellation writes `q` so FFmpeg finishes its output, then kills on timeout.
    Piped,
}

#[derive(Debug)]
pub(crate) struct RunOutput {
    pub status: ExitStatus,
    pub stderr: String,
}

impl RunOutput {
    pub fn failure(&self) -> MediaError {
        // FFmpeg reports a full disk in the system's words, on POSIX and on Windows.
        if self.stderr.contains("No space left on device")
            || self
                .stderr
                .contains("There is not enough space on the disk")
        {
            return MediaError::DiskFull(std::path::PathBuf::new());
        }
        if let Some(library) = missing_library(&self.stderr) {
            return MediaError::EngineDependencyMissing { library };
        }
        MediaError::FfmpegFailed {
            code: self.status.code(),
            stderr_tail: tail(&self.stderr, STDERR_TAIL),
        }
    }
}

/// Runs FFmpeg, handing each stdout line to `on_line`, and collects stderr.
pub(crate) async fn run_lines<I, S>(
    ff: &Ffmpeg,
    args: I,
    cancel: &CancellationToken,
    stdin: StdinMode,
    mut on_line: impl FnMut(&str),
) -> Result<RunOutput>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let (mut child, stdin_pipe, stdout, stderr_task) = spawn(ff, args, stdin)?;
    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    let mut stdin_pipe = stdin_pipe;
    loop {
        tokio::select! {
            biased;
            () = cancel.cancelled() => return stop(&mut child, stdin_pipe.take(), stderr_task).await,
            read = reader.read_line(&mut line) => {
                match read {
                    Ok(0) => break,
                    Ok(_) => {
                        on_line(line.trim_end_matches(['\r', '\n']));
                        line.clear();
                    }
                    Err(e) => return Err(MediaError::io(ff.path(), e)),
                }
            }
        }
    }
    finish(ff, &mut child, stdin_pipe, stderr_task, cancel).await
}

/// Runs FFmpeg, handing raw stdout chunks to `on_chunk`, and collects stderr.
pub(crate) async fn run_bytes<I, S>(
    ff: &Ffmpeg,
    args: I,
    cancel: &CancellationToken,
    mut on_chunk: impl FnMut(&[u8]),
) -> Result<RunOutput>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let (mut child, stdin_pipe, mut stdout, stderr_task) = spawn(ff, args, StdinMode::Null)?;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        tokio::select! {
            biased;
            () = cancel.cancelled() => return stop(&mut child, None, stderr_task).await,
            read = stdout.read(&mut buf) => {
                match read {
                    Ok(0) => break,
                    Ok(n) => on_chunk(&buf[..n]),
                    Err(e) => return Err(MediaError::io(ff.path(), e)),
                }
            }
        }
    }
    finish(ff, &mut child, stdin_pipe, stderr_task, cancel).await
}

type StderrTask = tokio::task::JoinHandle<String>;

fn spawn<I, S>(
    ff: &Ffmpeg,
    args: I,
    stdin: StdinMode,
) -> Result<(
    Child,
    Option<ChildStdin>,
    tokio::process::ChildStdout,
    StderrTask,
)>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let mut cmd = ff.command(args);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    cmd.stdin(match stdin {
        StdinMode::Null => Stdio::null(),
        StdinMode::Piped => Stdio::piped(),
    });
    let mut child = cmd.spawn().map_err(|source| MediaError::FfmpegMissing {
        path: ff.path().to_path_buf(),
        source,
    })?;
    let missing = || MediaError::UnexpectedOutput("child pipe was not created".into());
    let stdout = child.stdout.take().ok_or_else(missing)?;
    let stderr = child.stderr.take().ok_or_else(missing)?;
    let stdin_pipe = child.stdin.take();
    let stderr_task = tokio::spawn(read_all(stderr));
    Ok((child, stdin_pipe, stdout, stderr_task))
}

async fn finish(
    ff: &Ffmpeg,
    child: &mut Child,
    mut stdin_pipe: Option<ChildStdin>,
    stderr_task: StderrTask,
    cancel: &CancellationToken,
) -> Result<RunOutput> {
    let status = tokio::select! {
        biased;
        () = cancel.cancelled() => return stop(child, stdin_pipe.take(), stderr_task).await,
        status = child.wait() => status.map_err(|e| MediaError::io(ff.path(), e))?,
    };
    let stderr = stderr_task.await.unwrap_or_default();
    Ok(RunOutput { status, stderr })
}

/// Stops a running FFmpeg and waits until it has exited, so its files can be touched safely.
async fn stop(
    child: &mut Child,
    stdin_pipe: Option<ChildStdin>,
    stderr_task: StderrTask,
) -> Result<RunOutput> {
    if let Some(mut pipe) = stdin_pipe {
        // FFmpeg reads `q` from stdin (pipes included on Windows) and finishes cleanly.
        let _ = pipe.write_all(b"q\n").await;
        let _ = pipe.flush().await;
        drop(pipe);
        if tokio::time::timeout(GRACEFUL_STOP, child.wait())
            .await
            .is_err()
        {
            let _ = child.start_kill();
        }
    } else {
        let _ = child.start_kill();
    }
    let _ = child.wait().await;
    stderr_task.abort();
    Err(MediaError::Cancelled)
}

async fn read_all(mut stream: impl AsyncRead + Unpin) -> String {
    let mut bytes = Vec::new();
    let _ = stream.read_to_end(&mut bytes).await;
    String::from_utf8_lossy(&bytes).into_owned()
}

/// The library named in the Linux loader's "error while loading shared libraries: libva.so.2: …",
/// shown when a system library the executable needs is missing.
fn missing_library(stderr: &str) -> Option<String> {
    let rest = stderr
        .split("error while loading shared libraries: ")
        .nth(1)?;
    let name = rest.split(':').next()?.trim();
    (!name.is_empty()).then(|| name.to_owned())
}

fn tail(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim_end();
    let count = trimmed.chars().count();
    if count <= max_chars {
        return trimmed.to_owned();
    }
    trimmed.chars().skip(count - max_chars).collect()
}

#[cfg(test)]
mod tests {
    use super::{missing_library, tail};

    #[test]
    fn names_a_missing_system_library() {
        assert_eq!(
            missing_library("/opt/dtk: error while loading shared libraries: libva.so.2: cannot open shared object file: No such file or directory").as_deref(),
            Some("libva.so.2")
        );
        assert_eq!(missing_library("Conversion failed!"), None);
    }

    #[test]
    fn tail_keeps_the_end_of_long_text() {
        assert_eq!(tail("abcdef", 3), "def");
        assert_eq!(tail("abc\n", 10), "abc");
        assert_eq!(tail("ééé", 2), "éé");
    }
}
