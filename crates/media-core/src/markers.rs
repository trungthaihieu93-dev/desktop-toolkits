//! Marker generators for fixed intervals and equal parts. Times are in seconds; snapping to MP3
//! frames happens when the split plan is built.

use crate::error::{MediaError, Result};

/// Most equal parts the splitter offers.
pub const MAX_EQUAL_PARTS: u32 = 999;

/// Markers every `interval_secs`: at 1×, 2×, … the interval, strictly before the end.
pub fn interval_markers(duration_secs: f64, interval_secs: f64) -> Result<Vec<f64>> {
    if !(interval_secs.is_finite() && interval_secs > 0.0) {
        return Err(MediaError::InvalidSettings(
            "the interval must be longer than 0 seconds".into(),
        ));
    }
    if interval_secs >= duration_secs {
        return Err(MediaError::InvalidSettings(
            "the interval must be shorter than the file".into(),
        ));
    }
    let count = ((duration_secs / interval_secs).ceil() as u64).saturating_sub(1);
    Ok((1..=count)
        .map(|k| k as f64 * interval_secs)
        .filter(|&t| t < duration_secs)
        .collect())
}

/// Markers dividing the file into `parts` equal parts.
pub fn equal_part_markers(duration_secs: f64, parts: u32) -> Result<Vec<f64>> {
    if !(2..=MAX_EQUAL_PARTS).contains(&parts) {
        return Err(MediaError::InvalidSettings(format!(
            "the number of parts must be between 2 and {MAX_EQUAL_PARTS}"
        )));
    }
    let part = duration_secs / f64::from(parts);
    Ok((1..parts).map(|k| f64::from(k) * part).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interval_leaves_a_shorter_last_segment() {
        assert_eq!(
            interval_markers(25.0 * 60.0, 600.0).unwrap(),
            vec![600.0, 1200.0]
        );
    }

    #[test]
    fn interval_dividing_the_file_exactly_adds_no_marker_at_the_end() {
        assert_eq!(interval_markers(30.0, 10.0).unwrap(), vec![10.0, 20.0]);
    }

    #[test]
    fn equal_parts_divide_the_duration() {
        assert_eq!(
            equal_part_markers(1_800.0, 3).unwrap(),
            vec![600.0, 1_200.0]
        );
        assert_eq!(equal_part_markers(10.0, 2).unwrap(), vec![5.0]);
    }

    #[test]
    fn rejects_unusable_settings() {
        assert!(interval_markers(10.0, 0.0).is_err());
        assert!(interval_markers(10.0, f64::INFINITY).is_err());
        assert!(interval_markers(10.0, 10.0).is_err());
        assert!(equal_part_markers(10.0, 1).is_err());
        assert!(equal_part_markers(10.0, MAX_EQUAL_PARTS + 1).is_err());
    }
}
