//! Peaks stream through constant memory: computing peaks for a two-hour file must not allocate
//! anything close to the size of its decoded audio. Its own test binary, because it installs a
//! counting allocator.

// Integration tests may panic on unexpected results; the ban on unwrap and expect is for library code.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod support;

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use media_core::{AudioInput, CancellationToken, compute_peaks, peaks::PEAK_SAMPLE_RATE, probe};
use support::long_fixture::repeat_frames;
use support::{ffmpeg, fixture};

struct Counting;

static CURRENT: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        // SAFETY: forwards to the system allocator with the caller's layout.
        let ptr = unsafe { System.alloc(layout) };
        if !ptr.is_null() {
            let now = CURRENT.fetch_add(layout.size(), Ordering::Relaxed) + layout.size();
            PEAK.fetch_max(now, Ordering::Relaxed);
        }
        ptr
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: `ptr` was allocated by `alloc` above with the same layout.
        unsafe { System.dealloc(ptr, layout) };
        CURRENT.fetch_sub(layout.size(), Ordering::Relaxed);
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

#[tokio::test(flavor = "multi_thread")]
async fn peaks_for_a_two_hour_file_use_constant_memory() {
    let Some(ff) = ffmpeg() else { return };
    let work = tempfile::tempdir().unwrap();
    let long = repeat_frames(
        &fixture("cbr-44k-stereo-tagged.mp3"),
        7_200.0,
        &work.path().join("two-hours.mp3"),
    );
    let cancel = CancellationToken::new();
    let info = probe(&ff, &long, &cancel).await.unwrap();

    let decoded_bytes = (info.duration_secs * f64::from(PEAK_SAMPLE_RATE)) as usize * 2;
    let baseline = CURRENT.load(Ordering::Relaxed);
    PEAK.store(baseline, Ordering::Relaxed);
    let started = Instant::now();
    let peaks = compute_peaks(
        &ff,
        &long,
        &AudioInput::mp3(),
        info.duration_secs,
        4_000,
        &cancel,
    )
    .await
    .unwrap();
    let grew = PEAK.load(Ordering::Relaxed).saturating_sub(baseline);
    eprintln!(
        "peaks for {:.0} s of audio in {:.1?}; peak allocation growth {} KiB (decoded audio would be {} KiB)",
        info.duration_secs,
        started.elapsed(),
        grew / 1024,
        decoded_bytes / 1024
    );
    assert!(
        (3_999..=4_001).contains(&peaks.peaks.len()),
        "{} peaks",
        peaks.peaks.len()
    );
    assert!(grew < 4 * 1024 * 1024, "memory grew by {grew} bytes");
    assert!(grew * 10 < decoded_bytes);
}
