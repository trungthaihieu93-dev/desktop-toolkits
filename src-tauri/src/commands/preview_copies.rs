//! The video splitter's preview copies: small WebM files the webview can play when it cannot play
//! the source. They live in the app's cache folder, in one folder per running app,
//! `previews/<pid>-<start>/`, which holds a locked `.lock` file for as long as the app runs.
//!
//! - The webview gets an opaque id for each copy and can discard a copy only by that id. The path
//!   is checked again before deleting: it must be a file directly inside this app's folder.
//! - At start-up the app removes folders whose lock is free, so their app has ended; folders of
//!   other running instances keep their lock and are left alone.
//! - On exit the app removes its own folder, after the jobs that write into it have stopped.

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::error::{AppError, ErrorCode};

const LOCK_FILE: &str = ".lock";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewCopy {
    /// What the webview passes back to discard the copy.
    pub id: String,
    /// Where the webview plays the copy from.
    pub path: String,
}

/// This app's folder, created on first use, with its lock held.
struct Session {
    dir: PathBuf,
    _lock: File,
}

#[derive(Default)]
struct State {
    session: Option<Session>,
    copies: HashMap<String, PathBuf>,
    next_id: u64,
}

pub struct PreviewCopies {
    /// `previews` in the app's cache folder; `None` if the system has no cache folder.
    root: Option<PathBuf>,
    /// This app's folder name: `<pid>-<start in milliseconds>`.
    name: String,
    state: Mutex<State>,
}

impl PreviewCopies {
    pub fn new(root: Option<PathBuf>) -> Self {
        let start = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or_default();
        Self {
            root,
            name: format!("{}-{start}", std::process::id()),
            state: Mutex::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// This app's folder, created and locked on first use.
    pub fn folder(&self) -> Result<PathBuf, AppError> {
        let mut state = self.lock();
        if let Some(session) = &state.session {
            return Ok(session.dir.clone());
        }
        let root = self.root.as_ref().ok_or_else(|| {
            AppError::new(
                ErrorCode::FolderNotWritable,
                "The app's cache folder could not be found.",
            )
        })?;
        let dir = root.join(&self.name);
        let not_writable = |e: std::io::Error| {
            AppError::new(
                ErrorCode::FolderNotWritable,
                "The preview folder could not be created.",
            )
            .with_detail(format!("{}: {e}", dir.display()))
        };
        std::fs::create_dir_all(&dir).map_err(not_writable)?;
        let lock = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.join(LOCK_FILE))
            .map_err(not_writable)?;
        lock.try_lock().map_err(|e| {
            AppError::new(
                ErrorCode::Internal,
                "The preview folder could not be locked.",
            )
            .with_detail(e.to_string())
        })?;
        state.session = Some(Session {
            dir: dir.clone(),
            _lock: lock,
        });
        Ok(dir)
    }

    /// Records a copy written into this app's folder and returns its id. A copy at the same path
    /// replaced the earlier one, whose id is dropped.
    pub fn register(&self, path: &Path) -> Result<PreviewCopy, AppError> {
        self.check_inside_folder(path)?;
        let mut state = self.lock();
        state.copies.retain(|_, p| p != path);
        state.next_id += 1;
        let id = format!("preview-{}", state.next_id);
        state.copies.insert(id.clone(), path.to_path_buf());
        Ok(PreviewCopy {
            id,
            path: path.display().to_string(),
        })
    }

    /// Deletes the copy with this id. Nothing else can be deleted through it.
    pub fn discard(&self, id: &str) -> Result<(), AppError> {
        let path = self
            .lock()
            .copies
            .remove(id)
            .ok_or_else(|| AppError::invalid_argument("unknown preview copy"))?;
        self.check_inside_folder(&path)?;
        remove_with_retry(&path).map_err(|e| {
            AppError::new(
                ErrorCode::Internal,
                "The preview copy could not be deleted.",
            )
            .with_detail(e.to_string())
        })
    }

    /// Fails unless `path` resolves to a file directly inside this app's folder, other than the
    /// lock file.
    fn check_inside_folder(&self, path: &Path) -> Result<(), AppError> {
        let refuse = || AppError::invalid_argument("not a preview copy of this app");
        let dir = self
            .lock()
            .session
            .as_ref()
            .map(|s| s.dir.clone())
            .ok_or_else(refuse)?;
        let (Ok(dir), Ok(path)) = (dir.canonicalize(), path.canonicalize()) else {
            return Err(refuse());
        };
        let is_copy = path.parent() == Some(dir.as_path())
            && path.is_file()
            && path.file_name().is_some_and(|n| n != LOCK_FILE);
        if is_copy { Ok(()) } else { Err(refuse()) }
    }

    /// Removes this app's folder and every copy in it. Call it after the jobs that write there
    /// have stopped.
    pub fn remove_all(&self) {
        let session = {
            let mut state = self.lock();
            state.copies.clear();
            state.session.take()
        };
        if let Some(Session { dir, _lock }) = session {
            // Release the lock first: Windows cannot delete a file that is open without sharing.
            drop(_lock);
            for attempt in 0..10 {
                match std::fs::remove_dir_all(&dir) {
                    Ok(()) => return,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
                    // A process that was just stopped may still hold a file briefly on Windows.
                    Err(_) => std::thread::sleep(Duration::from_millis(50 * (attempt + 1))),
                }
            }
        }
    }

    /// Removes the folders of apps that have ended: those whose lock is free. Folders without a
    /// lock file may belong to an app that is creating them, and are left alone.
    pub fn sweep(&self) {
        let Some(root) = &self.root else { return };
        let Ok(entries) = std::fs::read_dir(root) else {
            return;
        };
        for entry in entries.filter_map(|e| e.ok()) {
            let dir = entry.path();
            if entry.file_name() == self.name.as_str() || !dir.is_dir() {
                continue;
            }
            let Ok(lock) = OpenOptions::new().write(true).open(dir.join(LOCK_FILE)) else {
                continue;
            };
            if lock.try_lock().is_ok() {
                drop(lock);
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
    }

    #[cfg(test)]
    fn insert_unchecked(&self, path: &Path) -> String {
        let mut state = self.lock();
        state.next_id += 1;
        let id = format!("preview-{}", state.next_id);
        state.copies.insert(id.clone(), path.to_path_buf());
        id
    }
}

fn remove_with_retry(path: &Path) -> std::io::Result<()> {
    let mut last = Ok(());
    for attempt in 0..10 {
        match std::fs::remove_file(path) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => last = Err(e),
        }
        std::thread::sleep(Duration::from_millis(20 * (attempt + 1)));
    }
    last
}

#[cfg(test)]
mod tests {
    use super::*;

    fn copies(root: &Path) -> PreviewCopies {
        PreviewCopies::new(Some(root.to_path_buf()))
    }

    fn copy_in(previews: &PreviewCopies, name: &str) -> PathBuf {
        let path = previews.folder().unwrap().join(name);
        std::fs::write(&path, b"webm").unwrap();
        path
    }

    #[test]
    fn copies_get_opaque_ids_and_are_discarded_by_id() {
        let root = tempfile::tempdir().unwrap();
        let previews = copies(root.path());
        let path = copy_in(&previews, "clip preview.webm");
        let copy = previews.register(&path).unwrap();
        assert!(copy.id.starts_with("preview-"));
        assert!(
            !copy.id.contains("clip"),
            "the id says nothing about the path"
        );
        assert_eq!(PathBuf::from(&copy.path), path);

        previews.discard(&copy.id).unwrap();
        assert!(!path.exists());
        assert_eq!(
            previews.discard(&copy.id).unwrap_err().code,
            ErrorCode::InvalidArgument,
            "an id works once"
        );
    }

    #[test]
    fn ids_that_were_never_given_out_are_refused() {
        let root = tempfile::tempdir().unwrap();
        let previews = copies(root.path());
        let path = copy_in(&previews, "a.webm");
        previews.register(&path).unwrap();
        for id in ["", "preview-99", "../a.webm", path.to_str().unwrap()] {
            assert_eq!(
                previews.discard(id).unwrap_err().code,
                ErrorCode::InvalidArgument
            );
        }
        assert!(path.exists());
    }

    #[test]
    fn only_files_inside_this_apps_folder_are_deleted() {
        let root = tempfile::tempdir().unwrap();
        let previews = copies(root.path());
        let folder = previews.folder().unwrap();
        let outside = root.path().join("user file.webm");
        std::fs::write(&outside, b"keep me").unwrap();
        assert!(previews.register(&outside).is_err());

        // Even an entry that pointed outside, or at the lock, could not delete it.
        for path in [
            outside.clone(),
            folder.join(LOCK_FILE),
            folder.join("..").join("user file.webm"),
        ] {
            let id = previews.insert_unchecked(&path);
            assert_eq!(
                previews.discard(&id).unwrap_err().code,
                ErrorCode::InvalidArgument
            );
        }
        assert_eq!(std::fs::read(&outside).unwrap(), b"keep me");
        assert!(folder.join(LOCK_FILE).exists());
    }

    #[test]
    fn a_new_copy_of_the_same_file_replaces_the_old_id() {
        let root = tempfile::tempdir().unwrap();
        let previews = copies(root.path());
        let path = copy_in(&previews, "a.webm");
        let first = previews.register(&path).unwrap();
        let second = previews.register(&path).unwrap();
        assert_ne!(first.id, second.id);
        assert!(previews.discard(&first.id).is_err());
        assert!(path.exists());
        previews.discard(&second.id).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn the_sweep_removes_only_folders_whose_lock_is_free() {
        let root = tempfile::tempdir().unwrap();
        // Another running instance: its folder is locked.
        let running = PreviewCopies {
            name: "1-1".into(),
            ..copies(root.path())
        };
        let running_copy = copy_in(&running, "running.webm");
        // An instance that ended: the lock file is there, but nobody holds it.
        let ended = root.path().join("2-2");
        std::fs::create_dir(&ended).unwrap();
        std::fs::write(ended.join(LOCK_FILE), b"").unwrap();
        std::fs::write(ended.join("old.webm"), b"webm").unwrap();
        // A folder still being created has no lock yet.
        let creating = root.path().join("3-3");
        std::fs::create_dir(&creating).unwrap();

        let me = copies(root.path());
        let mine = copy_in(&me, "mine.webm");
        me.sweep();

        assert!(running_copy.exists());
        assert!(!ended.exists());
        assert!(creating.exists());
        assert!(mine.exists());
    }

    #[test]
    fn remove_all_deletes_this_apps_folder() {
        let root = tempfile::tempdir().unwrap();
        let previews = copies(root.path());
        let path = copy_in(&previews, "a.webm");
        let copy = previews.register(&path).unwrap();
        let folder = previews.folder().unwrap();
        previews.remove_all();
        assert!(!folder.exists());
        assert!(previews.discard(&copy.id).is_err());
        // Removing again, or without a folder, does nothing.
        previews.remove_all();
        copies(root.path()).remove_all();
    }

    #[test]
    fn without_a_cache_folder_no_copy_can_be_made() {
        let previews = PreviewCopies::new(None);
        assert_eq!(
            previews.folder().unwrap_err().code,
            ErrorCode::FolderNotWritable
        );
        previews.sweep();
        previews.remove_all();
    }
}
