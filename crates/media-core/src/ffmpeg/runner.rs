use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::process::{ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio_util::sync::CancellationToken;

use super::Ffmpeg;
use crate::error::{MediaError, Result};

/// How long a run with piped stdin gets to finish cleanly after `q` before it is killed. Callers
/// that wait for cancelled runs to end, such as an app on exit, must wait longer than this.
pub const GRACEFUL_STOP: Duration = Duration::from_secs(3);
/// Characters of stderr kept in an error message.
const STDERR_TAIL: usize = 2_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StdinMode {
    /// No stdin; cancellation kills the process. Pass `-nostdin` with this mode.
    Null,
    /// Piped stdin; cancellation writes `q` so FFmpeg finishes its output, then kills on timeout.
    /// Never pass `-nostdin` with this mode: FFmpeg would ignore `q` and every cancel would wait
    /// the whole [`GRACEFUL_STOP`].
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
    // `_live` is declared last so it is dropped first, while the child's handle is still open.
    let (mut child, stdin_pipe, stdout, stderr_task, _live) = spawn(ff, args, stdin)?;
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
    let (mut child, stdin_pipe, mut stdout, stderr_task, _live) = spawn(ff, args, StdinMode::Null)?;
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
    Live,
)>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let args: Vec<OsString> = args.into_iter().map(|a| a.as_ref().to_owned()).collect();
    debug_assert!(
        stdin == StdinMode::Null || !args.iter().any(|a| a == "-nostdin"),
        "a run with piped stdin must let FFmpeg read `q`: {args:?}"
    );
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
    let live = Live::register(child.id());
    Ok((child, stdin_pipe, stdout, stderr_task, live))
}

/// FFmpeg processes started here that have not been waited for yet, by run number.
static LIVE: Mutex<BTreeMap<u64, u32>> = Mutex::new(BTreeMap::new());
static NEXT_RUN: AtomicU64 = AtomicU64::new(0);

fn live() -> MutexGuard<'static, BTreeMap<u64, u32>> {
    // A panic while holding the lock cannot leave the map inconsistent; keep using it.
    LIVE.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// One running process in [`LIVE`], removed when the run that started it ends.
pub(crate) struct Live(Option<u64>);

impl Live {
    fn register(pid: Option<u32>) -> Self {
        Self(pid.map(|pid| {
            let run = NEXT_RUN.fetch_add(1, Ordering::Relaxed);
            live().insert(run, pid);
            run
        }))
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        if let Some(run) = self.0 {
            live().remove(&run);
        }
    }
}

/// Kills every FFmpeg process this crate started that is still running, and returns how many it
/// signalled. For an app that is exiting: it cancels its runs first and waits longer than
/// [`GRACEFUL_STOP`]; whatever is still running then is killed here, because the app's exit does
/// not run the destructors that would otherwise kill it.
pub fn kill_running() -> usize {
    let pids: Vec<u32> = live().values().copied().collect();
    for &pid in &pids {
        process::kill(pid);
    }
    pids.len()
}

mod process {
    /// Kills process `pid`, a child that is tracked until its run ends. On Windows the child's
    /// handle is open for that whole time, so the id cannot belong to another process. On Unix a
    /// child reaped an instant before its run ends could in theory have its id reused in that
    /// instant; this is called only once, at exit.
    #[cfg(unix)]
    pub fn kill(pid: u32) {
        if let Ok(pid) = libc::pid_t::try_from(pid) {
            // SAFETY: sends a signal to one process id; no memory is involved.
            unsafe {
                libc::kill(pid, libc::SIGKILL);
            }
        }
    }

    #[cfg(windows)]
    pub fn kill(pid: u32) {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_TERMINATE, TerminateProcess,
        };
        // SAFETY: plain Win32 calls; the handle is checked and closed before return.
        unsafe {
            let handle = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if !handle.is_null() {
                TerminateProcess(handle, 1);
                CloseHandle(handle);
            }
        }
    }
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
    use super::{Live, live, missing_library, tail};

    #[test]
    fn a_run_is_tracked_until_it_ends() {
        let run = Live::register(Some(u32::MAX));
        let id = run.0.unwrap();
        assert_eq!(live().get(&id), Some(&u32::MAX));
        drop(run);
        assert!(!live().contains_key(&id));
        assert!(Live::register(None).0.is_none(), "no id, nothing to track");
    }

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
