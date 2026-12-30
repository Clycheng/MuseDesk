use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const LOG_BUFFER_CAPACITY: usize = 200;
pub const BACKOFF_DELAYS_SECS: [u64; 5] = [1, 2, 4, 8, 30];
pub const CIRCUIT_WINDOW_SECS: u64 = 300;
pub const CIRCUIT_MAX_CRASHES: usize = 5;
pub const STABLE_UPTIME_RESET_SECS: u64 = 60;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NodeStatusKind {
    NotPaired,
    Starting,
    Running,
    ExternalRunning,
    Crashed,
    Stopped,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub seq: u64,
    pub ts_ms: u64,
    pub stream: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NodeStatusSnapshot {
    pub status: NodeStatusKind,
    pub paired: bool,
    pub pid: Option<u32>,
    pub external_pid: Option<u32>,
    pub musedesk_home: String,
    pub server_url: String,
    pub host_id: Option<String>,
    pub host_name: Option<String>,
    pub retry_in_secs: Option<u64>,
    pub circuit_broken: bool,
    pub last_error: Option<String>,
    pub uptime_secs: u64,
    pub sidecar_path: Option<String>,
}

#[derive(Debug)]
pub struct LogRingBuffer {
    entries: VecDeque<LogEntry>,
    capacity: usize,
    next_seq: u64,
}

impl LogRingBuffer {
    pub fn new(capacity: usize) -> Self {
        Self {
            entries: VecDeque::with_capacity(capacity.max(1)),
            capacity: capacity.max(1),
            next_seq: 1,
        }
    }

    pub fn push(&mut self, stream: &str, line: String) -> LogEntry {
        let entry = LogEntry {
            seq: self.next_seq,
            ts_ms: now_epoch_ms(),
            stream: stream.to_string(),
            line,
        };
        self.next_seq += 1;
        if self.entries.len() >= self.capacity {
            self.entries.pop_front();
        }
        self.entries.push_back(entry.clone());
        entry
    }

    pub fn snapshot(&self) -> Vec<LogEntry> {
        self.entries.iter().cloned().collect()
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }
}

#[derive(Debug, Default)]
pub struct BackoffTracker {
    consecutive_failures: usize,
    recent_crashes: VecDeque<Instant>,
    circuit_broken: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CrashDecision {
    RetryAfter(Duration),
    CircuitBroken,
}

impl BackoffTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset(&mut self) {
        self.consecutive_failures = 0;
        self.recent_crashes.clear();
        self.circuit_broken = false;
    }

    pub fn is_circuit_broken(&self) -> bool {
        self.circuit_broken
    }

    /// Records a crash at `now` after the process ran for `ran_for`.
    /// Resets exponential streak if the process stayed healthy >= 60s.
    /// Trips circuit breaker if >= 5 crashes occur within a rolling 5-minute window.
    pub fn record_crash(&mut self, now: Instant, ran_for: Duration) -> CrashDecision {
        if ran_for >= Duration::from_secs(STABLE_UPTIME_RESET_SECS) {
            self.consecutive_failures = 0;
        }

        let window = Duration::from_secs(CIRCUIT_WINDOW_SECS);
        while let Some(front) = self.recent_crashes.front() {
            if now.saturating_duration_since(*front) >= window {
                self.recent_crashes.pop_front();
            } else {
                break;
            }
        }

        self.recent_crashes.push_back(now);
        if self.recent_crashes.len() >= CIRCUIT_MAX_CRASHES {
            self.circuit_broken = true;
            return CrashDecision::CircuitBroken;
        }

        let idx = self
            .consecutive_failures
            .min(BACKOFF_DELAYS_SECS.len() - 1);
        let delay = Duration::from_secs(BACKOFF_DELAYS_SECS[idx]);
        self.consecutive_failures += 1;
        CrashDecision::RetryAfter(delay)
    }
}

pub fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Validates user-entered pairing code to prevent CLI argument injection.
pub fn validate_pairing_code(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.len() < 4 || trimmed.len() > 32 {
        return Err("配对码长度应为 4–32 位（通常为 8 位字符）".to_string());
    }
    if trimmed.starts_with('-') {
        return Err("配对码格式无效".to_string());
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("配对码仅支持字母、数字或短横线".to_string());
    }
    Ok(trimmed.to_string())
}

/// Validates optional host display name before passing as `--name`.
pub fn validate_host_name(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(val) = raw else {
        return Ok(None);
    };
    let trimmed = val.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.starts_with('-') {
        return Err("主机名称不能以 \"-\" 开头".to_string());
    }
    if trimmed.chars().count() > 64 {
        return Err("主机名称不能超过 64 个字符".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("主机名称不能包含控制字符".to_string());
    }
    Ok(Some(trimmed.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_follows_exponential_schedule_and_trips_circuit_breaker() {
        let mut tracker = BackoffTracker::new();
        let t0 = Instant::now();

        assert_eq!(
            tracker.record_crash(t0, Duration::from_secs(2)),
            CrashDecision::RetryAfter(Duration::from_secs(1))
        );
        assert_eq!(
            tracker.record_crash(t0 + Duration::from_secs(5), Duration::from_secs(2)),
            CrashDecision::RetryAfter(Duration::from_secs(2))
        );
        assert_eq!(
            tracker.record_crash(t0 + Duration::from_secs(10), Duration::from_secs(2)),
            CrashDecision::RetryAfter(Duration::from_secs(4))
        );
        assert_eq!(
            tracker.record_crash(t0 + Duration::from_secs(20), Duration::from_secs(2)),
            CrashDecision::RetryAfter(Duration::from_secs(8))
        );
        assert_eq!(
            tracker.record_crash(t0 + Duration::from_secs(30), Duration::from_secs(2)),
            CrashDecision::CircuitBroken
        );
        assert!(tracker.is_circuit_broken());

        tracker.reset();
        assert!(!tracker.is_circuit_broken());
        assert_eq!(
            tracker.record_crash(t0 + Duration::from_secs(40), Duration::from_secs(2)),
            CrashDecision::RetryAfter(Duration::from_secs(1))
        );
    }

    #[test]
    fn backoff_resets_streak_after_stable_uptime_and_expires_old_window() {
        let mut tracker = BackoffTracker::new();
        let t0 = Instant::now();

        assert_eq!(
            tracker.record_crash(t0, Duration::from_secs(2)),
            CrashDecision::RetryAfter(Duration::from_secs(1))
        );
        assert_eq!(
            tracker.record_crash(t0 + Duration::from_secs(10), Duration::from_secs(2)),
            CrashDecision::RetryAfter(Duration::from_secs(2))
        );
        // Process ran stably for 90s -> consecutive streak resets to 1s.
        assert_eq!(
            tracker.record_crash(t0 + Duration::from_secs(110), Duration::from_secs(90)),
            CrashDecision::RetryAfter(Duration::from_secs(1))
        );

        // After 5+ minutes, old crashes expire from the rolling window.
        let t_later = t0 + Duration::from_secs(500);
        assert_eq!(
            tracker.record_crash(t_later, Duration::from_secs(2)),
            CrashDecision::RetryAfter(Duration::from_secs(2))
        );
        assert!(!tracker.is_circuit_broken());
    }

    #[test]
    fn log_ring_buffer_caps_at_200_entries() {
        let mut ring = LogRingBuffer::new(LOG_BUFFER_CAPACITY);
        for i in 1..=250 {
            ring.push("stdout", format!("line-{i}"));
        }
        let entries = ring.snapshot();
        assert_eq!(entries.len(), LOG_BUFFER_CAPACITY);
        assert_eq!(entries.first().unwrap().line, "line-51");
        assert_eq!(entries.last().unwrap().line, "line-250");
        assert_eq!(entries.last().unwrap().seq, 250);
    }

    #[test]
    fn validates_pairing_code_and_host_name() {
        assert_eq!(validate_pairing_code(" AB12CD34 ").unwrap(), "AB12CD34");
        assert!(validate_pairing_code("ab").is_err());
        assert!(validate_pairing_code("--force").is_err());
        assert!(validate_pairing_code("ABCD 1234").is_err());

        assert_eq!(
            validate_host_name(Some(" My Mac ")).unwrap().as_deref(),
            Some("My Mac")
        );
        assert_eq!(validate_host_name(Some("   ")).unwrap(), None);
        assert!(validate_host_name(Some("--evil")).is_err());
    }
}
