//! Cancellable long-running jobs. The frontend creates each job's id, so it can cancel a job even
//! before the command that runs it has started: such a cancel leaves a short-lived tombstone, and
//! a job that registers under a tombstoned id starts cancelled.
//!
//! Every FFmpeg process runs inside a job, so the app can stop them all when it exits. Work the
//! frontend does not cancel itself, such as probing a file, runs as an internal job.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use media_core::CancellationToken;

use crate::error::AppError;

/// How long a cancel for a not-yet-started job is remembered.
const TOMBSTONE_TTL: Duration = Duration::from_secs(60);
const MAX_ID_LEN: usize = 64;

enum Slot {
    Running(CancellationToken),
    Cancelled(Instant),
}

#[derive(Default)]
pub struct JobRegistry {
    slots: Mutex<HashMap<String, Slot>>,
    /// Set when the app exits: every job, running or new, is cancelled.
    closed: AtomicBool,
    next_internal: AtomicU64,
}

/// A registered job. Dropping it, however the job ends, removes it from the registry.
pub struct JobGuard<'a> {
    registry: &'a JobRegistry,
    id: String,
    pub token: CancellationToken,
}

impl Drop for JobGuard<'_> {
    fn drop(&mut self) {
        self.registry.slots().remove(&self.id);
    }
}

impl JobRegistry {
    fn slots(&self) -> MutexGuard<'_, HashMap<String, Slot>> {
        // A panic while holding the lock cannot leave the map inconsistent; keep using it.
        self.slots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Registers job `id`. Call this before any await in the command, so a cancel that races the
    /// start is never lost.
    pub fn start(&self, id: &str) -> Result<JobGuard<'_>, AppError> {
        validate_id(id)?;
        self.register(id.to_owned())
    }

    /// Registers a job the frontend does not know about, such as a probe. Its id cannot clash
    /// with a frontend id, which never contains `#`.
    pub fn start_internal(&self) -> JobGuard<'_> {
        loop {
            let n = self.next_internal.fetch_add(1, Ordering::Relaxed);
            if let Ok(guard) = self.register(format!("#{n}")) {
                return guard;
            }
        }
    }

    fn register(&self, id: String) -> Result<JobGuard<'_>, AppError> {
        let mut slots = self.slots();
        expire_tombstones(&mut slots, Instant::now());
        let token = CancellationToken::new();
        match slots.get(&id) {
            Some(Slot::Running(_)) => {
                return Err(AppError::invalid_argument(format!(
                    "job {id} is already running"
                )));
            }
            Some(Slot::Cancelled(_)) => token.cancel(),
            None => {}
        }
        if self.closed.load(Ordering::SeqCst) {
            token.cancel();
        }
        slots.insert(id.clone(), Slot::Running(token.clone()));
        Ok(JobGuard {
            registry: self,
            id,
            token,
        })
    }

    /// Cancels job `id`, or remembers the cancel if the job has not started yet.
    pub fn cancel(&self, id: &str) -> Result<(), AppError> {
        validate_id(id)?;
        let mut slots = self.slots();
        let now = Instant::now();
        expire_tombstones(&mut slots, now);
        match slots.get(id) {
            Some(Slot::Running(token)) => token.cancel(),
            _ => {
                slots.insert(id.to_owned(), Slot::Cancelled(now));
            }
        }
        Ok(())
    }

    /// Cancels every running job, and every job that starts from now on, for app exit.
    pub fn close(&self) {
        let slots = self.slots();
        self.closed.store(true, Ordering::SeqCst);
        for slot in slots.values() {
            if let Slot::Running(token) = slot {
                token.cancel();
            }
        }
    }

    pub fn running(&self) -> usize {
        self.slots()
            .values()
            .filter(|s| matches!(s, Slot::Running(_)))
            .count()
    }

    /// Waits until no job is running, up to `limit`. Returns whether all jobs ended.
    pub fn wait_until_idle(&self, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        while self.running() > 0 {
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        true
    }
}

fn expire_tombstones(slots: &mut HashMap<String, Slot>, now: Instant) {
    slots.retain(|_, slot| match slot {
        Slot::Cancelled(at) => now.duration_since(*at) < TOMBSTONE_TTL,
        Slot::Running(_) => true,
    });
}

fn validate_id(id: &str) -> Result<(), AppError> {
    let valid = !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if valid {
        Ok(())
    } else {
        Err(AppError::invalid_argument("invalid job id"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_job_is_removed_when_its_guard_drops() {
        let jobs = JobRegistry::default();
        {
            let guard = jobs.start("peaks-1").unwrap();
            assert!(!guard.token.is_cancelled());
            assert_eq!(jobs.running(), 1);
        }
        assert_eq!(jobs.running(), 0);
        assert!(jobs.start("peaks-1").is_ok(), "the id can be reused");
    }

    #[test]
    fn cancel_reaches_a_running_job() {
        let jobs = JobRegistry::default();
        let guard = jobs.start("split-1").unwrap();
        jobs.cancel("split-1").unwrap();
        assert!(guard.token.is_cancelled());
    }

    #[test]
    fn a_cancel_before_start_makes_the_job_start_cancelled() {
        let jobs = JobRegistry::default();
        jobs.cancel("split-2").unwrap();
        let guard = jobs.start("split-2").unwrap();
        assert!(guard.token.is_cancelled());
    }

    #[test]
    fn a_duplicate_running_id_is_refused() {
        let jobs = JobRegistry::default();
        let _guard = jobs.start("silence-1").unwrap();
        assert!(jobs.start("silence-1").is_err());
    }

    #[test]
    fn old_tombstones_expire() {
        let mut slots = HashMap::new();
        let now = Instant::now();
        slots.insert("fresh".to_owned(), Slot::Cancelled(now));
        slots.insert(
            "running".to_owned(),
            Slot::Running(CancellationToken::new()),
        );
        expire_tombstones(&mut slots, now + TOMBSTONE_TTL + Duration::from_secs(1));
        assert!(!slots.contains_key("fresh"));
        assert!(slots.contains_key("running"));
    }

    #[test]
    fn close_cancels_every_running_job_and_waits_for_them() {
        let jobs = JobRegistry::default();
        let a = jobs.start("a").unwrap();
        let b = jobs.start_internal();
        jobs.close();
        assert!(a.token.is_cancelled() && b.token.is_cancelled());
        assert!(!jobs.wait_until_idle(Duration::from_millis(50)));
        drop((a, b));
        assert!(jobs.wait_until_idle(Duration::from_millis(50)));
    }

    #[test]
    fn a_job_started_after_close_starts_cancelled() {
        let jobs = JobRegistry::default();
        jobs.close();
        assert!(jobs.start("late").unwrap().token.is_cancelled());
        assert!(jobs.start_internal().token.is_cancelled());
    }

    #[test]
    fn internal_jobs_are_registered_with_ids_the_frontend_cannot_use() {
        let jobs = JobRegistry::default();
        let a = jobs.start_internal();
        let b = jobs.start_internal();
        assert_eq!(jobs.running(), 2);
        assert_ne!(a.id, b.id);
        assert!(jobs.cancel(&a.id).is_err(), "the frontend cannot name it");
        drop((a, b));
        assert_eq!(jobs.running(), 0);
    }

    #[test]
    fn rejects_unusable_ids() {
        let jobs = JobRegistry::default();
        for id in ["", "has space", "slash/", &"x".repeat(65)] {
            assert!(jobs.start(id).is_err(), "{id:?}");
            assert!(jobs.cancel(id).is_err(), "{id:?}");
        }
    }
}
