use crate::process::ManagedProcess;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const MAINTENANCE_CMD_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_OUTPUT_BYTES: u64 = 2 * 1024 * 1024;
pub const LOW_DISK_NOTICE_COOLDOWN_MS: i64 = 24 * 60 * 60 * 1000;

fn deserialize_null_vec<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Option::<Vec<T>>::deserialize(deserializer)?.unwrap_or_default())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceConfig {
    pub auto_enabled: bool,
    pub interval_hours: i32,
    #[serde(rename = "idleSessionTTLMinutes")]
    pub idle_session_ttl_minutes: i32,
    #[serde(rename = "worktreeTTLDays")]
    pub worktree_ttl_days: i32,
    #[serde(rename = "artifactTTLDays")]
    pub artifact_ttl_days: i32,
    pub opt_in_dev_caches: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiskPartitionStatus {
    pub path: String,
    pub total_bytes: i64,
    pub free_bytes: i64,
    pub free_percent: f64,
    pub low_disk_alert: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceItem {
    pub path: String,
    pub size_bytes: i64,
    pub action: String,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceCategoryReport {
    pub layer: String,
    pub id: String,
    pub label: String,
    pub safe_auto: bool,
    pub item_count: i32,
    pub reclaimable_bytes: i64,
    pub freed_bytes: i64,
    pub skipped_count: i32,
    #[serde(default, deserialize_with = "deserialize_null_vec")]
    pub items: Vec<MaintenanceItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceReport {
    pub mode: String,
    pub generated_at: i64,
    pub managed_bytes: i64,
    pub total_reclaimable_bytes: i64,
    pub total_freed_bytes: i64,
    pub disk: DiskPartitionStatus,
    pub config: MaintenanceConfig,
    #[serde(default, deserialize_with = "deserialize_null_vec")]
    pub categories: Vec<MaintenanceCategoryReport>,
    pub last_run_at: i64,
    #[serde(default)]
    pub last_audit_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MaintenanceStatusPayload {
    pub report: MaintenanceReport,
    pub should_show_low_disk_notice: bool,
    pub last_low_disk_notice_at: i64,
}

/// Strictly whitelisted offline `musedesk-node maintenance` subcommands.
/// L4 personal dev caches are ONLY ever passed to `DryRun` (read-only preview), never `Clean`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MaintenanceSubcommand {
    Status,
    DryRun { include_dev_caches: bool },
    Clean,
    SetAuto(bool),
}

impl MaintenanceSubcommand {
    fn to_args(self) -> Vec<String> {
        match self {
            Self::Status => vec![
                "maintenance".to_string(),
                "status".to_string(),
                "--json".to_string(),
            ],
            Self::DryRun { include_dev_caches } => {
                let mut args = vec![
                    "maintenance".to_string(),
                    "dry-run".to_string(),
                    "--json".to_string(),
                ];
                if include_dev_caches {
                    args.push("--include-dev-caches".to_string());
                }
                args
            }
            Self::Clean => vec![
                "maintenance".to_string(),
                "clean".to_string(),
                "--json".to_string(),
            ],
            Self::SetAuto(enabled) => vec![
                "maintenance".to_string(),
                "config".to_string(),
                format!("--auto={enabled}"),
                "--json".to_string(),
            ],
        }
    }
}

pub fn should_show_low_disk_notice(
    report: &MaintenanceReport,
    last_notice_at_ms: i64,
    now_ms: i64,
) -> bool {
    if !report.disk.low_disk_alert {
        return false;
    }
    if last_notice_at_ms <= 0 {
        return true;
    }
    now_ms.saturating_sub(last_notice_at_ms) >= LOW_DISK_NOTICE_COOLDOWN_MS
}

pub fn run_maintenance_report(
    sidecar_bin: &Path,
    musedesk_home: &Path,
    action: MaintenanceSubcommand,
) -> Result<MaintenanceReport, String> {
    let stdout = exec_maintenance_cli(sidecar_bin, musedesk_home, action, MAINTENANCE_CMD_TIMEOUT)?;
    serde_json::from_slice(&stdout).map_err(|e| format!("解析存储管家报告失败: {e}"))
}

pub fn run_maintenance_set_auto(
    sidecar_bin: &Path,
    musedesk_home: &Path,
    enabled: bool,
) -> Result<MaintenanceConfig, String> {
    let stdout = exec_maintenance_cli(
        sidecar_bin,
        musedesk_home,
        MaintenanceSubcommand::SetAuto(enabled),
        MAINTENANCE_CMD_TIMEOUT,
    )?;
    serde_json::from_slice(&stdout).map_err(|e| format!("解析自动优化配置失败: {e}"))
}

fn exec_maintenance_cli(
    sidecar_bin: &Path,
    musedesk_home: &Path,
    action: MaintenanceSubcommand,
    timeout: Duration,
) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new(sidecar_bin);
    cmd.args(action.to_args())
        .env("MUSEDESK_HOME", musedesk_home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut proc = ManagedProcess::spawn(&mut cmd)?;
    let stdout_handle = proc.take_stdout().map(spawn_bytes_reader);
    let stderr_handle = proc.take_stderr().map(spawn_bytes_reader);

    let deadline = Instant::now() + timeout;
    let mut exit_status = None;
    while Instant::now() < deadline {
        match proc.try_wait() {
            Ok(Some(st)) => {
                exit_status = Some(st);
                break;
            }
            Ok(None) => thread::sleep(Duration::from_millis(40)),
            Err(e) => {
                proc.stop_gracefully(Duration::from_secs(2));
                return Err(format!("等待存储维护命令退出失败: {e}"));
            }
        }
    }

    let Some(status) = exit_status else {
        proc.stop_gracefully(Duration::from_secs(2));
        return Err("存储维护检查超时（15s），请稍后重试".to_string());
    };

    let stdout_bytes = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr_bytes = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if !status.success() {
        let stderr_text = String::from_utf8_lossy(&stderr_bytes).trim().to_string();
        let detail = if stderr_text.is_empty() {
            format!("退出码 {:?}", status.code())
        } else {
            stderr_text.lines().take(4).collect::<Vec<_>>().join(" | ")
        };
        return Err(format!("存储维护命令执行失败: {detail}"));
    }

    Ok(stdout_bytes)
}

fn spawn_bytes_reader<R: Read + Send + 'static>(reader: R) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = reader.take(MAX_OUTPUT_BYTES).read_to_end(&mut buf);
        buf
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_report(low_disk: bool) -> MaintenanceReport {
        MaintenanceReport {
            mode: "status".to_string(),
            generated_at: 1_700_000_000_000,
            managed_bytes: 1024,
            total_reclaimable_bytes: 512,
            total_freed_bytes: 0,
            disk: DiskPartitionStatus {
                path: "/tmp".to_string(),
                total_bytes: 100_000,
                free_bytes: 10_000,
                free_percent: 10.0,
                low_disk_alert: low_disk,
            },
            config: MaintenanceConfig {
                auto_enabled: true,
                interval_hours: 24,
                idle_session_ttl_minutes: 30,
                worktree_ttl_days: 7,
                artifact_ttl_days: 7,
                opt_in_dev_caches: false,
            },
            categories: Vec::new(),
            last_run_at: 0,
            last_audit_summary: String::new(),
        }
    }

    #[test]
    fn throttles_low_disk_notice_for_24_hours() {
        let now = 2_000_000_000_000i64;
        assert!(!should_show_low_disk_notice(&sample_report(false), 0, now));
        assert!(should_show_low_disk_notice(&sample_report(true), 0, now));
        assert!(!should_show_low_disk_notice(
            &sample_report(true),
            now - 12 * 3600 * 1000,
            now
        ));
        assert!(should_show_low_disk_notice(
            &sample_report(true),
            now - 25 * 3600 * 1000,
            now
        ));
    }

    #[test]
    fn deserializes_real_go_json_with_null_slices_and_ttl_casing() {
        let go_json = br#"{
          "mode": "status",
          "generatedAt": 1798643796543,
          "managedBytes": 24,
          "totalReclaimableBytes": 0,
          "totalFreedBytes": 0,
          "disk": {
            "path": "/tmp/test",
            "totalBytes": 494384795648,
            "freeBytes": 122572394496,
            "freePercent": 24.8,
            "lowDiskAlert": false
          },
          "config": {
            "autoEnabled": true,
            "intervalHours": 24,
            "idleSessionTTLMinutes": 30,
            "worktreeTTLDays": 7,
            "artifactTTLDays": 7,
            "optInDevCaches": false
          },
          "categories": null,
          "lastRunAt": 0
        }"#;
        let parsed: MaintenanceReport = serde_json::from_slice(go_json).unwrap();
        assert_eq!(parsed.config.idle_session_ttl_minutes, 30);
        assert_eq!(parsed.config.worktree_ttl_days, 7);
        assert_eq!(parsed.config.artifact_ttl_days, 7);
        assert!(parsed.categories.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn invokes_whitelisted_cli_args_and_handles_timeout() {
        use std::fs;
        use std::os::unix::fs::PermissionsExt;
        use tempfile::tempdir;

        let dir = tempdir().unwrap();
        let args_log = dir.path().join("args.log");
        let fake = dir.path().join("fake-node.sh");
        let report_json = serde_json::to_string(&sample_report(false)).unwrap();
        let cfg_json = serde_json::to_string(&sample_report(false).config).unwrap();

        fs::write(
            &fake,
            format!(
                "#!/bin/sh\necho \"$*\" >> \"{}\"\nif [ \"$2\" = \"config\" ]; then\n  printf '%s' '{}'\nelse\n  printf '%s' '{}'\nfi\n",
                args_log.display(),
                cfg_json,
                report_json
            ),
        )
        .unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();

        let r = run_maintenance_report(
            &fake,
            dir.path(),
            MaintenanceSubcommand::DryRun {
                include_dev_caches: true,
            },
        )
        .unwrap();
        assert_eq!(r.managed_bytes, 1024);

        let cfg = run_maintenance_set_auto(&fake, dir.path(), false).unwrap();
        assert!(cfg.auto_enabled);

        let recorded = fs::read_to_string(&args_log).unwrap();
        assert!(recorded.contains("maintenance dry-run --json --include-dev-caches"));
        assert!(recorded.contains("maintenance config --auto=false --json"));

        // Timeout test: hung script must be terminated cleanly.
        let slow = dir.path().join("slow-node.sh");
        fs::write(&slow, "#!/bin/sh\nsleep 30\n").unwrap();
        fs::set_permissions(&slow, fs::Permissions::from_mode(0o755)).unwrap();
        let err = exec_maintenance_cli(
            &slow,
            dir.path(),
            MaintenanceSubcommand::Status,
            Duration::from_millis(200),
        )
        .unwrap_err();
        assert!(err.contains("超时"));
    }
}
