//! Probed details of the files the tools opened, reused while a file is unchanged, so previews
//! and plans do not read it again. Shared by every tool: the MP3 splitter caches MP3 details,
//! the video tools cache media details and, for videos, the frame table, which only Rust holds.
//! Plans and cuts read the frame table from here; they never take frame times from the webview.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::SystemTime;

use media_core::frames::MAX_FRAMES;
use media_core::{AudioInfo, CancellationToken, Ffmpeg, FrameTable, MediaInfo, probe, probe_media};

use crate::error::{AppError, ErrorCode};

/// Files kept at most.
const ENTRY_LIMIT: usize = 16;
/// Frames kept at most across all frame tables, about 120 MB. Any one table fits.
const FRAME_BUDGET: usize = 2 * MAX_FRAMES;

/// How a file was opened: as an MP3 by the MP3 splitter (audio engine), or as any media by the
/// video tools (video engine).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SourceKind {
    Mp3,
    Media,
}

/// What identifies a file's content cheaply: its size and modification time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Fingerprint {
    len: u64,
    modified: Option<SystemTime>,
}

pub fn fingerprint(path: &Path) -> Result<Fingerprint, AppError> {
    let meta = std::fs::metadata(path)
        .map_err(|_| AppError::new(ErrorCode::FileNotFound, "The file was not found."))?;
    Ok(Fingerprint {
        len: meta.len(),
        modified: meta.modified().ok(),
    })
}

pub fn frame_table_not_ready() -> AppError {
    AppError::new(
        ErrorCode::FrameTableNotReady,
        "The video's frames have not been read yet. Open the file again.",
    )
}

#[derive(Debug, Clone)]
enum Probed {
    Mp3(AudioInfo),
    Media(MediaInfo),
}

struct Entry {
    fingerprint: Fingerprint,
    probed: Probed,
    frames: Option<Arc<FrameTable>>,
    /// When the entry was last used, for evicting the least recently used first.
    used: u64,
}

type Key = (PathBuf, SourceKind);

#[derive(Default)]
struct Entries {
    map: HashMap<Key, Entry>,
    clock: u64,
}

#[derive(Default)]
pub struct MediaCache {
    entries: Mutex<Entries>,
}

impl MediaCache {
    fn lock(&self) -> MutexGuard<'_, Entries> {
        // A panic while holding the lock cannot leave the map inconsistent; keep using it.
        self.entries.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The details of an MP3, probing it if it is new or changed.
    pub async fn info(
        &self,
        ff: &Ffmpeg,
        path: &Path,
        cancel: &CancellationToken,
    ) -> Result<AudioInfo, AppError> {
        let current = fingerprint(path)?;
        if let Some(Probed::Mp3(info)) = self.lookup(path, SourceKind::Mp3, current) {
            return Ok(info);
        }
        let info = probe(ff, path, cancel).await?;
        self.insert(path, SourceKind::Mp3, current, Probed::Mp3(info.clone()));
        Ok(info)
    }

    /// The details of any media file, probing it if it is new or changed.
    pub async fn media_info(
        &self,
        ff: &Ffmpeg,
        path: &Path,
        cancel: &CancellationToken,
    ) -> Result<(MediaInfo, Fingerprint), AppError> {
        let current = fingerprint(path)?;
        if let Some(Probed::Media(info)) = self.lookup(path, SourceKind::Media, current) {
            return Ok((info, current));
        }
        let info = probe_media(ff, path, cancel).await?;
        self.insert(
            path,
            SourceKind::Media,
            current,
            Probed::Media(info.clone()),
        );
        Ok((info, current))
    }

    /// The details and frame table of a video whose frames were read and which has not changed
    /// since, or `frameTableNotReady`.
    pub fn frames(&self, path: &Path) -> Result<(MediaInfo, Arc<FrameTable>), AppError> {
        let current = fingerprint(path)?;
        let mut entries = self.lock();
        entries.clock += 1;
        let clock = entries.clock;
        match entries
            .map
            .get_mut(&(path.to_path_buf(), SourceKind::Media))
        {
            Some(Entry {
                fingerprint,
                probed: Probed::Media(info),
                frames: Some(table),
                used,
            }) if *fingerprint == current => {
                *used = clock;
                Ok((info.clone(), table.clone()))
            }
            _ => Err(frame_table_not_ready()),
        }
    }

    /// Keeps `table` with the details of `path`, if the file is still the one probed as `seen`.
    pub fn store_frames(
        &self,
        path: &Path,
        seen: Fingerprint,
        table: FrameTable,
    ) -> Result<Arc<FrameTable>, AppError> {
        let changed = || {
            AppError::new(
                ErrorCode::FrameTableNotReady,
                "The file changed while its frames were read. Open it again.",
            )
        };
        if fingerprint(path)? != seen {
            return Err(changed());
        }
        let key = (path.to_path_buf(), SourceKind::Media);
        let table = Arc::new(table);
        let mut entries = self.lock();
        entries.clock += 1;
        let clock = entries.clock;
        match entries.map.get_mut(&key) {
            Some(entry) if entry.fingerprint == seen => {
                entry.frames = Some(table.clone());
                entry.used = clock;
            }
            _ => return Err(changed()),
        }
        evict(&mut entries, &key);
        Ok(table)
    }

    fn lookup(&self, path: &Path, kind: SourceKind, current: Fingerprint) -> Option<Probed> {
        let mut entries = self.lock();
        entries.clock += 1;
        let clock = entries.clock;
        let entry = entries.map.get_mut(&(path.to_path_buf(), kind))?;
        if entry.fingerprint != current {
            return None;
        }
        entry.used = clock;
        Some(entry.probed.clone())
    }

    fn insert(&self, path: &Path, kind: SourceKind, current: Fingerprint, probed: Probed) {
        let key = (path.to_path_buf(), kind);
        let mut entries = self.lock();
        entries.clock += 1;
        let used = entries.clock;
        entries.map.insert(
            key.clone(),
            Entry {
                fingerprint: current,
                probed,
                frames: None,
                used,
            },
        );
        evict(&mut entries, &key);
    }

    #[cfg(test)]
    fn insert_media(&self, path: &Path, info: MediaInfo) -> Fingerprint {
        let current = fingerprint(path).unwrap();
        self.insert(path, SourceKind::Media, current, Probed::Media(info));
        current
    }
}

/// Removes the least recently used entries other than `keep` until the cache holds at most
/// [`ENTRY_LIMIT`] files and [`FRAME_BUDGET`] frames.
fn evict(entries: &mut Entries, keep: &Key) {
    evict_within(entries, keep, ENTRY_LIMIT, FRAME_BUDGET);
}

fn evict_within(entries: &mut Entries, keep: &Key, entry_limit: usize, frame_budget: usize) {
    loop {
        let frames: usize = entries
            .map
            .values()
            .filter_map(|e| e.frames.as_ref())
            .map(|t| t.len())
            .sum();
        if entries.map.len() <= entry_limit && frames <= frame_budget {
            return;
        }
        let oldest = entries
            .map
            .iter()
            .filter(|(key, _)| *key != keep)
            .min_by_key(|(_, entry)| entry.used)
            .map(|(key, _)| key.clone());
        match oldest {
            Some(key) => entries.map.remove(&key),
            None => return,
        };
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use media_core::{Container, Tags, VideoStream};

    /// A table of `frames` frames at 25 fps with a keyframe every 5 frames.
    pub fn table(frames: usize) -> FrameTable {
        let mut listing = vec!["#tb 0: 1/1000".to_owned()];
        for i in 0..frames {
            let flags = if i % 5 == 0 { "" } else { ", F=0x0" };
            listing.push(format!("0, {0}, {0}, 40, 100, 0x1{flags}", i * 40));
        }
        FrameTable::from_framecrc(listing.iter().map(String::as_str)).unwrap()
    }

    pub fn video_info(path: &Path) -> MediaInfo {
        MediaInfo {
            path: path.to_path_buf(),
            container: Container::Mkv,
            demuxer: "matroska".into(),
            duration_secs: Some(1.0),
            bitrate_kbps: None,
            video: Some(VideoStream {
                index: 0,
                codec: "h264".into(),
                profile: None,
                width: 640,
                height: 360,
                pixel_format: Some("yuv420p".into()),
                bit_depth: 8,
                frame_rate: Some(25.0),
            }),
            audio: Vec::new(),
            other_stream_count: 0,
            tags: Tags::default(),
            has_cover_art: false,
            cover_art_stream: None,
        }
    }

    fn file(dir: &Path, name: &str) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, name).unwrap();
        path
    }

    #[test]
    fn a_frame_table_is_available_once_stored_and_until_the_file_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(dir.path(), "a.mkv");
        let cache = MediaCache::default();
        assert_eq!(
            cache.frames(&path).unwrap_err().code,
            ErrorCode::FrameTableNotReady,
            "nothing probed yet"
        );
        let seen = cache.insert_media(&path, video_info(&path));
        assert_eq!(
            cache.frames(&path).unwrap_err().code,
            ErrorCode::FrameTableNotReady,
            "probed, frames not read"
        );
        cache.store_frames(&path, seen, table(10)).unwrap();
        let (info, frames) = cache.frames(&path).unwrap();
        assert_eq!(info.path, path);
        assert_eq!(frames.len(), 10);

        std::fs::write(&path, "changed content").unwrap();
        assert_eq!(
            cache.frames(&path).unwrap_err().code,
            ErrorCode::FrameTableNotReady
        );
    }

    #[test]
    fn a_table_read_from_a_file_that_changed_meanwhile_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(dir.path(), "a.mkv");
        let cache = MediaCache::default();
        let seen = cache.insert_media(&path, video_info(&path));
        std::fs::write(&path, "changed content").unwrap();
        assert_eq!(
            cache.store_frames(&path, seen, table(10)).unwrap_err().code,
            ErrorCode::FrameTableNotReady
        );
    }

    #[test]
    fn the_same_file_opened_by_two_tools_is_cached_separately() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(dir.path(), "a.mp3");
        let cache = MediaCache::default();
        let current = cache.insert_media(&path, video_info(&path));
        assert!(cache.lookup(&path, SourceKind::Mp3, current).is_none());
        assert!(cache.lookup(&path, SourceKind::Media, current).is_some());
    }

    #[test]
    fn eviction_drops_the_least_recently_used_files_one_at_a_time() {
        let dir = tempfile::tempdir().unwrap();
        let cache = MediaCache::default();
        let paths: Vec<PathBuf> = (0..=ENTRY_LIMIT)
            .map(|i| file(dir.path(), &format!("{i}.mkv")))
            .collect();
        for path in &paths[..ENTRY_LIMIT] {
            cache.insert_media(path, video_info(path));
        }
        // Using the first file makes the second the least recently used.
        let first = fingerprint(&paths[0]).unwrap();
        assert!(cache.lookup(&paths[0], SourceKind::Media, first).is_some());
        cache.insert_media(&paths[ENTRY_LIMIT], video_info(&paths[ENTRY_LIMIT]));

        let entries = cache.lock();
        assert_eq!(entries.map.len(), ENTRY_LIMIT);
        let has = |p: &PathBuf| entries.map.contains_key(&(p.clone(), SourceKind::Media));
        assert!(has(&paths[0]) && has(&paths[ENTRY_LIMIT]));
        assert!(!has(&paths[1]));
    }

    #[test]
    fn eviction_counts_frame_tables_by_size() {
        let dir = tempfile::tempdir().unwrap();
        let mut entries = Entries::default();
        let frames = Arc::new(table(10));
        for (i, name) in ["old.mkv", "mid.mkv", "new.mkv"].iter().enumerate() {
            let path = file(dir.path(), name);
            entries.map.insert(
                (path.clone(), SourceKind::Media),
                Entry {
                    fingerprint: fingerprint(&path).unwrap(),
                    probed: Probed::Media(video_info(&path)),
                    frames: Some(frames.clone()),
                    used: i as u64,
                },
            );
        }
        // Three tables of 10 frames over a budget of 29: only the oldest goes, not everything.
        let keep = (dir.path().join("new.mkv"), SourceKind::Media);
        evict_within(&mut entries, &keep, ENTRY_LIMIT, 29);
        assert_eq!(entries.map.len(), 2);
        let key = |name: &str| (dir.path().join(name), SourceKind::Media);
        assert!(!entries.map.contains_key(&key("old.mkv")));
        assert!(entries.map.contains_key(&key("mid.mkv")));
    }
}
