//! Parsing FFmpeg's `-progress pipe:1` output: blocks of `key=value` lines, each ending with
//! `progress=continue` or `progress=end`.

/// Tracks the output position reported by `-progress`.
#[derive(Debug, Default)]
pub(crate) struct ProgressClock {
    out_time_secs: Option<f64>,
}

impl ProgressClock {
    /// Feeds one stdout line. Returns the latest output time in seconds when a block ends.
    pub fn feed(&mut self, line: &str) -> Option<f64> {
        let (key, value) = line.split_once('=')?;
        match key.trim() {
            // `out_time_ms` is also microseconds, for historical reasons.
            "out_time_us" | "out_time_ms" => {
                if let Ok(us) = value.trim().parse::<i64>() {
                    self.out_time_secs = Some(us as f64 / 1_000_000.0);
                }
                None
            }
            "out_time" => {
                if let Some(secs) = parse_clock(value.trim()) {
                    self.out_time_secs = Some(secs);
                }
                None
            }
            "progress" => self.out_time_secs,
            _ => None,
        }
    }
}

/// Parses `HH:MM:SS.ffffff`, as used by FFmpeg in logs and progress output.
pub(crate) fn parse_clock(text: &str) -> Option<f64> {
    let mut parts = text.split(':');
    let h: f64 = parts.next()?.trim_start_matches('-').parse().ok()?;
    let m: f64 = parts.next()?.parse().ok()?;
    let s: f64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(h * 3600.0 + m * 60.0 + s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_time_at_the_end_of_each_block() {
        let mut clock = ProgressClock::default();
        let block = [
            "bitrate=N/A",
            "total_size=1024",
            "out_time_us=1500000",
            "out_time_ms=1500000",
            "out_time=00:00:01.500000",
            "speed=N/A",
        ];
        for line in block {
            assert_eq!(clock.feed(line), None);
        }
        assert_eq!(clock.feed("progress=continue"), Some(1.5));
        clock.feed("out_time_us=2000000");
        assert_eq!(clock.feed("progress=end"), Some(2.0));
    }

    #[test]
    fn ignores_unknown_and_unset_values() {
        let mut clock = ProgressClock::default();
        assert_eq!(clock.feed("out_time_us=N/A"), None);
        assert_eq!(clock.feed("progress=continue"), None);
        assert_eq!(clock.feed("not a key value line"), None);
    }

    #[test]
    fn parses_clock_strings() {
        assert_eq!(parse_clock("01:02:03.5"), Some(3723.5));
        assert_eq!(parse_clock("00:00:08.00"), Some(8.0));
        assert_eq!(parse_clock("N/A"), None);
        assert_eq!(parse_clock("1:2"), None);
    }
}
