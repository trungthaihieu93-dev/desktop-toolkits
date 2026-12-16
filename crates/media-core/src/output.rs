//! Writing output files without ever damaging a user's files. Shared by every tool that writes:
//!
//! - work happens in hidden temporary files in the output folder, named `.dtk-<pid>-…part`, removed
//!   whatever happens, and swept up later if the app crashed;
//! - a finished file reaches its final name without replacing an existing file, unless the user
//!   confirmed that replacement;
//! - no output may ever be the source file, even after a confirmed replacement.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use crate::error::{MediaError, Result};
use crate::naming::collision_key;

const TEMP_PREFIX: &str = ".dtk-";
const TEMP_SUFFIX: &str = ".part";

/// Fails unless a new file can be created in `dir`.
pub(crate) fn check_writable(dir: &Path) -> Result<()> {
    let probe = dir.join(format!("{}-probe{TEMP_SUFFIX}", unique_prefix()));
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .map_err(|e| {
            if is_disk_full(&e) {
                MediaError::DiskFull(dir.to_path_buf())
            } else {
                MediaError::OutputFolderNotWritable(dir.to_path_buf())
            }
        })?;
    let _ = std::fs::remove_file(&probe);
    Ok(())
}

/// A prefix no other run, in this or another process, will use: `.dtk-<pid>-<nanos>-<n>`.
pub(crate) fn unique_prefix() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or_default();
    format!("{TEMP_PREFIX}{}-{nanos:08x}-{n}", std::process::id())
}

/// The temporary files of one run, all in the output folder and sharing one unique prefix.
pub(crate) struct TempFiles {
    dir: PathBuf,
    prefix: String,
}

impl TempFiles {
    pub fn new(dir: &Path) -> Self {
        Self {
            dir: dir.to_path_buf(),
            prefix: unique_prefix(),
        }
    }

    /// The temporary file `label` number `index`.
    pub fn path(&self, label: &str, index: usize) -> PathBuf {
        self.dir
            .join(format!("{}-{label}-{index:05}{TEMP_SUFFIX}", self.prefix))
    }

    /// FFmpeg's `segment` muxer pattern for files `label`, numbered as [`TempFiles::path`] numbers
    /// them. `%` in the folder is escaped, since the muxer would read it as a format directive.
    pub fn pattern(&self, label: &str) -> OsString {
        let mut pattern = OsString::from(self.dir.as_os_str().to_string_lossy().replace('%', "%%"));
        pattern.push(std::path::MAIN_SEPARATOR_STR);
        pattern.push(format!("{}-{label}-%05d{TEMP_SUFFIX}", self.prefix));
        pattern
    }

    /// Deletes every file of this run. On Windows a just-exited process may hold a file briefly, so
    /// each deletion is retried.
    pub async fn remove(&self) {
        let ours = format!("{}-", self.prefix);
        let Ok(entries) = std::fs::read_dir(&self.dir) else {
            return;
        };
        let paths: Vec<PathBuf> = entries
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with(&ours))
            .map(|e| e.path())
            .collect();
        for path in paths {
            remove_with_retry(&path).await;
        }
    }
}

async fn remove_with_retry(path: &Path) {
    for attempt in 0..10 {
        match std::fs::remove_file(path) {
            Ok(()) => return,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(_) => tokio::time::sleep(Duration::from_millis(50 * (attempt + 1))).await,
        }
    }
}

/// How long a temporary file must have gone unwritten before a sweep deletes it. A process id
/// names a process on this computer only: in a shared network folder, a file whose id is not
/// running here may belong to another computer's run that is still writing it.
const STALE_AFTER: Duration = Duration::from_secs(10 * 60);

/// Deletes temporary files in `dir` that an earlier run of the app left behind when it crashed:
/// `.dtk-<pid>-…part` files whose process is not running on this computer and that nothing has
/// written to for [`STALE_AFTER`]. Files of running processes, including other instances of the
/// app, and files still being written, such as another computer's in a shared folder, are left
/// alone.
pub(crate) fn sweep_stale_temps(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let me = std::process::id();
    for entry in entries.filter_map(|e| e.ok()) {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(pid) = temp_owner(&name) else {
            continue;
        };
        let path = entry.path();
        if pid != me && !process::is_running(pid) && unwritten_for(&path, STALE_AFTER) {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// True if `path` is a plain file (not a link) last modified at least `age` ago. The time is read
/// from the file itself, which a writer keeps current, rather than from the folder listing.
fn unwritten_for(path: &Path, age: Duration) -> bool {
    std::fs::symlink_metadata(path)
        .ok()
        .filter(|m| m.is_file())
        .and_then(|m| m.modified().ok())
        .and_then(|modified| modified.elapsed().ok())
        .is_some_and(|elapsed| elapsed >= age)
}

/// The process id in a temporary file name `.dtk-<pid>-…part`, if `name` is one.
fn temp_owner(name: &str) -> Option<u32> {
    let rest = name.strip_prefix(TEMP_PREFIX)?;
    if !rest.ends_with(TEMP_SUFFIX) {
        return None;
    }
    rest.split('-').next()?.parse().ok()
}

/// True if `candidate` is the source file: the same name (ignoring case and Unicode
/// normalisation) in the source's folder, or an existing path that resolves to the source.
pub(crate) fn would_overwrite_source(candidate: &Path, source: &Path) -> bool {
    let folder = |p: &Path| match p.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.to_path_buf(),
        _ => PathBuf::from("."),
    };
    if let (Ok(out_dir), Ok(src_dir), Some(out_name), Some(src_name)) = (
        folder(candidate).canonicalize(),
        folder(source).canonicalize(),
        candidate.file_name(),
        source.file_name(),
    ) && out_dir == src_dir
        && collision_key(&src_name.to_string_lossy()) == collision_key(&out_name.to_string_lossy())
    {
        return true;
    }
    matches!(
        (candidate.canonicalize(), source.canonicalize()),
        (Ok(a), Ok(b)) if a == b
    )
}

/// Moves `temp` to `dest`.
///
/// `dest` is never the source file, whatever `allow_overwrite` says. Without `allow_overwrite` an
/// existing `dest` is never replaced: a hard link creates `dest` only if it does not exist,
/// atomically, on every supported system.
pub(crate) fn move_into_place(
    temp: &Path,
    dest: &Path,
    allow_overwrite: bool,
    source: &Path,
) -> Result<()> {
    if would_overwrite_source(dest, source) {
        return Err(MediaError::WouldOverwriteSource(dest.to_path_buf()));
    }
    if allow_overwrite {
        return std::fs::rename(temp, dest).map_err(|e| io_error(dest, e));
    }
    match std::fs::hard_link(temp, dest) {
        Ok(()) => {
            let _ = std::fs::remove_file(temp);
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(MediaError::NameConflict(dest.to_path_buf()))
        }
        // File systems without hard links (FAT, some network shares): check, then rename.
        Err(_) => {
            if dest.symlink_metadata().is_ok() {
                return Err(MediaError::NameConflict(dest.to_path_buf()));
            }
            std::fs::rename(temp, dest).map_err(|e| io_error(dest, e))
        }
    }
}

/// A file system error at `path`, with a full disk reported as such.
pub(crate) fn io_error(path: &Path, e: std::io::Error) -> MediaError {
    if is_disk_full(&e) {
        MediaError::DiskFull(path.to_path_buf())
    } else {
        MediaError::io(path, e)
    }
}

fn is_disk_full(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::StorageFull
}

mod process {
    /// Whether a process with this id is running. A process this user may not inspect counts as
    /// running, so its files are never touched.
    #[cfg(unix)]
    pub fn is_running(pid: u32) -> bool {
        let Ok(pid) = libc::pid_t::try_from(pid) else {
            return false;
        };
        // SAFETY: signal 0 performs only the existence and permission check; nothing is sent.
        let result = unsafe { libc::kill(pid, 0) };
        result == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }

    #[cfg(windows)]
    pub fn is_running(pid: u32) -> bool {
        use windows_sys::Win32::Foundation::{CloseHandle, ERROR_ACCESS_DENIED, GetLastError};
        use windows_sys::Win32::System::Threading::{
            GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        const STILL_ACTIVE: u32 = 259;
        // SAFETY: plain Win32 calls with a valid out pointer; the handle is closed before return.
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return GetLastError() == ERROR_ACCESS_DENIED;
            }
            let mut code = 0u32;
            let ok = GetExitCodeProcess(handle, &mut code) != 0;
            CloseHandle(handle);
            !ok || code == STILL_ACTIVE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moving_into_place_never_replaces_without_permission() {
        let dir = tempfile::tempdir().unwrap();
        let temp = dir.path().join("t.part");
        let dest = dir.path().join("out.mp3");
        let source = dir.path().join("source.mp3");
        std::fs::write(&temp, b"new").unwrap();
        std::fs::write(&dest, b"existing").unwrap();
        assert!(matches!(
            move_into_place(&temp, &dest, false, &source),
            Err(MediaError::NameConflict(_))
        ));
        assert_eq!(std::fs::read(&dest).unwrap(), b"existing");
        move_into_place(&temp, &dest, true, &source).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"new");
        assert!(!temp.exists());
    }

    #[test]
    fn moving_into_place_creates_a_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let temp = dir.path().join("t.part");
        let dest = dir.path().join("out.mp3");
        std::fs::write(&temp, b"new").unwrap();
        move_into_place(&temp, &dest, false, &dir.path().join("source.mp3")).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"new");
        assert!(!temp.exists());
    }

    #[test]
    fn the_source_is_never_replaced_even_when_allowed() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("Clip.mkv");
        std::fs::write(&source, b"source").unwrap();
        let temp = dir.path().join("t.part");
        std::fs::write(&temp, b"new").unwrap();
        let same_file_other_text = dir.path().join(".").join("Clip.mkv");
        for dest in [
            source.clone(),
            dir.path().join("clip.MKV"),
            same_file_other_text,
        ] {
            for allow in [false, true] {
                assert!(
                    matches!(
                        move_into_place(&temp, &dest, allow, &source),
                        Err(MediaError::WouldOverwriteSource(_))
                    ),
                    "{} allow={allow}",
                    dest.display()
                );
            }
        }
        assert_eq!(std::fs::read(&source).unwrap(), b"source");
    }

    #[test]
    fn recognises_the_source_by_name_or_by_file() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("concert.mp3");
        std::fs::write(&source, b"source").unwrap();
        assert!(would_overwrite_source(
            &dir.path().join("CONCERT.mp3"),
            &source
        ));
        assert!(!would_overwrite_source(
            &dir.path().join("concert 1.mp3"),
            &source
        ));
        let other = tempfile::tempdir().unwrap();
        assert!(!would_overwrite_source(
            &other.path().join("concert.mp3"),
            &source
        ));
    }

    #[test]
    fn temporary_names_are_unique_and_hidden() {
        let a = TempFiles::new(Path::new("out"));
        let b = TempFiles::new(Path::new("out"));
        assert_ne!(a.path("cut", 1), b.path("cut", 1));
        assert_ne!(a.path("cut", 1), a.path("tagged", 1));
        let name = a.path("cut", 1);
        let name = name.file_name().unwrap().to_string_lossy();
        assert!(
            name.starts_with(".dtk-") && name.ends_with(".part"),
            "{name}"
        );
        assert_eq!(temp_owner(&name), Some(std::process::id()));
    }

    #[test]
    fn the_segment_pattern_escapes_percent_signs() {
        let temps = TempFiles::new(Path::new("100% hits"));
        let pattern = temps.pattern("cut").to_string_lossy().into_owned();
        assert!(pattern.starts_with("100%% hits"), "{pattern}");
        let seventh = temps.path("cut", 7);
        let seventh = seventh.file_name().unwrap().to_string_lossy();
        assert_eq!(
            seventh.replace("00007", "%05d"),
            Path::new(&pattern).file_name().unwrap().to_string_lossy()
        );
    }

    #[tokio::test]
    async fn removing_deletes_only_this_runs_files() {
        let dir = tempfile::tempdir().unwrap();
        let temps = TempFiles::new(dir.path());
        let other = TempFiles::new(dir.path());
        for path in [
            temps.path("cut", 1),
            temps.path("tagged", 1),
            other.path("cut", 1),
        ] {
            std::fs::write(path, b"x").unwrap();
        }
        temps.remove().await;
        assert!(!temps.path("cut", 1).exists());
        assert!(!temps.path("tagged", 1).exists());
        assert!(other.path("cut", 1).exists());
    }

    /// Writes `path` and dates its last change `ago` in the past.
    fn write_dated(path: &Path, ago: Duration) {
        std::fs::write(path, b"x").unwrap();
        let file = std::fs::File::options().write(true).open(path).unwrap();
        file.set_modified(std::time::SystemTime::now() - ago)
            .unwrap();
    }

    #[test]
    fn sweeping_removes_only_unwritten_files_of_processes_that_ended() {
        let dir = tempfile::tempdir().unwrap();
        let old = STALE_AFTER + Duration::from_secs(60);
        // Process ids are below 2^22 on Linux and multiples of 4 on Windows, so these do not run.
        let dead = dir.path().join(".dtk-4194303-0000abcd-0-cut-00001.part");
        // Another computer's run in a shared folder: an id not running here, still being written.
        let elsewhere = dir.path().join(".dtk-4194303-0000abce-0-cut-00001.part");
        let mine = TempFiles::new(dir.path()).path("cut", 1);
        let user_file = dir.path().join("holiday.mp4");
        write_dated(&dead, old);
        write_dated(&elsewhere, Duration::from_secs(5));
        write_dated(&mine, old);
        write_dated(&user_file, old);
        sweep_stale_temps(dir.path());
        assert!(!dead.exists());
        assert!(elsewhere.exists());
        assert!(mine.exists());
        assert!(user_file.exists());
    }

    #[test]
    fn only_temporary_names_have_an_owner() {
        assert_eq!(temp_owner(".dtk-42-0000abcd-3-cut-00001.part"), Some(42));
        assert_eq!(temp_owner(".dtk-42-0000abcd-3-cut-00001.mp3"), None);
        assert_eq!(temp_owner("dtk-42-x.part"), None);
        assert_eq!(temp_owner(".dtk-probe.part"), None);
    }

    #[test]
    fn an_unwritable_folder_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing");
        assert!(matches!(
            check_writable(&missing),
            Err(MediaError::OutputFolderNotWritable(_))
        ));
        assert!(check_writable(dir.path()).is_ok());
    }
}
