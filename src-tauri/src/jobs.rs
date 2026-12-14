//! Cancellable long-running jobs. The frontend creates each job's id, so it can cancel a job even
//! before the command that runs it has started: such a cancel leaves a short-lived tombstone, and
//! a job that registers under a tombstoned id starts cancelled.

use std::collections::HashMap;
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
        let mut slots = self.slots();
        expire_tombstones(&mut slots, Instant::now());
        let token = CancellationToken::new();
        match slots.get(id) {
            Some(Slot::Running(_)) => {
                return Err(AppError::invalid_argument(format!(
                    "job {id} is already running"
                )));
            }
            Some(Slot::Cancelled(_)) => token.cancel(),
            None => {}
        }
        slots.insert(id.to_owned(), Slot::Running(token.clone()));
        Ok(JobGuard {
            registry: self,
            id: id.to_owned(),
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

    /// Cancels every running job, for app exit.
    pub fn cancel_all(&self) {
        for slot in self.slots().values() {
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
    fn cancel_all_cancels_every_running_job_and_waits_for_them() {
        let jobs = JobRegistry::default();
        let a = jobs.start("a").unwrap();
        let b = jobs.start("b").unwrap();
        jobs.cancel_all();
        assert!(a.token.is_cancelled() && b.token.is_cancelled());
        assert!(!jobs.wait_until_idle(Duration::from_millis(50)));
        drop((a, b));
        assert!(jobs.wait_until_idle(Duration::from_millis(50)));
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
