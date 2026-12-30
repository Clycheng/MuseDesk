use crate::diagnostics_redact::redact_sensitive_text;
use crate::engines::ApiEnginesSummary;
use crate::maintenance::MaintenanceReport;
use crate::sidecar_state::{LogEntry, NodeStatusSnapshot};
use crate::tenants::LocalTenantsSummary;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsExportResult {
    pub file_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub log_count: usize,
    pub generated_at_ms: i64,
}

/// Builds a fully redacted plain-text diagnostic report.
/// Hard red line: NEVER reads `node.db`, raw `node.json`, or any tenant file contents.
#[allow(clippy::too_many_arguments)]
pub fn build_diagnostics_report(
    app_version: &str,
    snapshot: &NodeStatusSnapshot,
    logs: &[LogEntry],
    engines: Result<&ApiEnginesSummary, &str>,
    maintenance: Result<&MaintenanceReport, &str>,
    tenants: Result<&LocalTenantsSummary, &str>,
    generated_at_ms: i64,
) -> String {
    let mut out = String::with_capacity(4096);
    out.push_str("=== MuseDesk Desktop Diagnostics Report (Redacted) ===\n");
    out.push_str(&format!("generatedAtMs: {generated_at_ms}\n"));
    out.push_str(&format!("appVersion: {app_version}\n"));
    out.push_str(&format!(
        "platform: {}/{}\n",
        std::env::consts::OS,
        std::env::consts::ARCH
    ));
    out.push_str(&format!("musedeskHome: {}\n\n", snapshot.musedesk_home));

    out.push_str("[Node Status]\n");
    out.push_str(&format!("status: {:?}\n", snapshot.status));
    out.push_str(&format!("paired: {}\n", snapshot.paired));
    out.push_str(&format!("pid: {:?}\n", snapshot.pid));
    out.push_str(&format!("externalPid: {:?}\n", snapshot.external_pid));
    out.push_str(&format!("serverUrl: {}\n", snapshot.server_url));
    out.push_str(&format!("hostId: {}\n", snapshot.host_id.as_deref().unwrap_or("-")));
    out.push_str(&format!("hostName: {}\n", snapshot.host_name.as_deref().unwrap_or("-")));
    out.push_str(&format!("uptimeSecs: {}\n", snapshot.uptime_secs));
    out.push_str(&format!("circuitBroken: {}\n", snapshot.circuit_broken));
    out.push_str(&format!("retryInSecs: {:?}\n", snapshot.retry_in_secs));
    out.push_str(&format!(
        "lastError: {}\n\n",
        snapshot.last_error.as_deref().unwrap_or("-")
    ));

    out.push_str("[API Engines Summary]\n");
    match engines {
        Ok(summary) => {
            out.push_str(&format!(
                "pureApiEngines: {}, readyForTenants: {}, otherEngines: {}\n",
                summary.engines.len(),
                summary.ready_count,
                summary.other_engine_count
            ));
            for e in &summary.engines {
                out.push_str(&format!(
                    "- id={} provider={} kind={} model={} enabled={} ready={} hasKey={} envMissing={} baseUrl={}\n",
                    e.id, e.provider, e.kind, e.model, e.enabled, e.ready_for_tenants,
                    e.has_api_key, e.env_var_missing, e.base_url
                ));
            }
        }
        Err(err) => out.push_str(&format!("unavailable: {err}\n")),
    }
    out.push('\n');

    out.push_str("[Storage & Maintenance]\n");
    match maintenance {
        Ok(m) => {
            out.push_str(&format!(
                "managedBytes: {}, reclaimableBytes: {}, autoEnabled: {}, lastRunAt: {}\n",
                m.managed_bytes, m.total_reclaimable_bytes, m.config.auto_enabled, m.last_run_at
            ));
            out.push_str(&format!(
                "disk: totalBytes={} freeBytes={} freePercent={:.1}% lowDiskAlert={}\n",
                m.disk.total_bytes, m.disk.free_bytes, m.disk.free_percent, m.disk.low_disk_alert
            ));
        }
        Err(err) => out.push_str(&format!("unavailable: {err}\n")),
    }
    out.push('\n');

    out.push_str("[Local Tenants Metadata]\n");
    match tenants {
        Ok(t) => out.push_str(&format!(
            "tenantCount: {}, totalBytes: {}\n",
            t.total_count, t.total_bytes
        )),
        Err(err) => out.push_str(&format!("unavailable: {err}\n")),
    }
    out.push('\n');

    out.push_str(&format!("[Recent Logs (count={})]\n", logs.len()));
    for entry in logs {
        out.push_str(&format!(
            "#{} [{}] [{}] {}\n",
            entry.seq, entry.ts_ms, entry.stream, entry.line
        ));
    }

    redact_sensitive_text(&out)
}

/// Writes the redacted diagnostic report to user Downloads (fallback `$TMPDIR/musedesk-diagnostics`).
pub fn export_diagnostics_file(
    preferred_dir: Option<&Path>,
    report_text: &str,
    log_count: usize,
    generated_at_ms: i64,
) -> Result<DiagnosticsExportResult, String> {
    let dir = resolve_export_dir(preferred_dir)?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建诊断报告导出目录失败: {e}"))?;

    let secs = (generated_at_ms / 1000).max(0);
    let mut target: Option<(PathBuf, String)> = None;
    for attempt in 0..100u32 {
        let name = if attempt == 0 {
            format!("musedesk-diagnostics-{secs}.txt")
        } else {
            format!("musedesk-diagnostics-{secs}-{attempt}.txt")
        };
        let candidate = dir.join(&name);
        if !candidate.exists() {
            target = Some((candidate, name));
            break;
        }
    }
    let (file_path, file_name) =
        target.ok_or_else(|| "无法生成唯一诊断报告文件名".to_string())?;

    let redacted = redact_sensitive_text(report_text);
    let bytes = redacted.as_bytes();

    let mut open_opts = OpenOptions::new();
    open_opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open_opts.mode(0o600);
    }

    let mut file = open_opts
        .open(&file_path)
        .map_err(|e| format!("创建诊断报告文件失败: {e}"))?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|e| {
            let _ = fs::remove_file(&file_path);
            format!("写入诊断报告失败: {e}")
        })?;

    Ok(DiagnosticsExportResult {
        file_path: file_path.display().to_string(),
        file_name,
        size_bytes: bytes.len() as u64,
        log_count,
        generated_at_ms,
    })
}

fn resolve_export_dir(preferred: Option<&Path>) -> Result<PathBuf, String> {
    if let Some(dir) = preferred {
        return Ok(dir.to_path_buf());
    }
    if let Some(dl) = dirs::download_dir() {
        if dl.is_dir() {
            return Ok(dl);
        }
    }
    Ok(std::env::temp_dir().join("musedesk-diagnostics"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar_state::NodeStatusKind;
    use tempfile::tempdir;

    #[test]
    fn exports_diagnostic_file_without_reading_node_db_or_tenant_contents() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("node.db"), "SECRET_SQLITE_CHAT_CONTENT").unwrap();
        fs::write(
            dir.path().join("node.json"),
            r#"{"hostId":"h1","deviceToken":"SECRET_DEVICE_TOKEN_XYZ","privateKeyHex":"SECRET_PRIV_HEX"}"#,
        )
        .unwrap();
        let tenant_dir = dir.path().join("data").join("tenants").join("t_secret");
        fs::create_dir_all(&tenant_dir).unwrap();
        fs::write(tenant_dir.join("chat.txt"), "PRIVATE_TENANT_CHAT_BODY").unwrap();

        let snap = NodeStatusSnapshot {
            status: NodeStatusKind::Running,
            paired: true,
            pid: Some(4242),
            external_pid: None,
            musedesk_home: dir.path().display().to_string(),
            server_url: "https://musedesk.cc".to_string(),
            host_id: Some("h1".to_string()),
            host_name: Some("小明的 MacBook 电脑".to_string()),
            retry_in_secs: None,
            circuit_broken: false,
            last_error: Some("本地节点启动失败：Bearer tok_secret_12345".to_string()),
            uptime_secs: 120,
            sidecar_path: None,
        };
        let logs = vec![
            LogEntry {
                seq: 1,
                ts_ms: 1000,
                stream: "system".to_string(),
                line: "本地节点已启动 🚀 (PID 4242)".to_string(),
            },
            LogEntry {
                seq: 2,
                ts_ms: 1001,
                stream: "stderr".to_string(),
                line: "告警 key=sk-live-secret999999 deviceToken=tok_abc987".to_string(),
            },
        ];
        let engines_summary = crate::engines::list_api_engines(dir.path()).unwrap();
        let tenants_summary = crate::tenants::scan_local_tenants(dir.path()).unwrap();

        let report = build_diagnostics_report(
            "0.6.52",
            &snap,
            &logs,
            Ok(&engines_summary),
            Err("offline"),
            Ok(&tenants_summary),
            1_700_000_000_000,
        );
        let export_dir = tempdir().unwrap();
        let exported =
            export_diagnostics_file(Some(export_dir.path()), &report, logs.len(), 1_700_000_000_000)
                .unwrap();

        let content = fs::read_to_string(&exported.file_path).unwrap();
        assert!(content.contains("appVersion: 0.6.52"));
        assert!(content.contains("tenantCount: 1"));
        for secret in [
            "SECRET_SQLITE_CHAT_CONTENT",
            "SECRET_DEVICE_TOKEN_XYZ",
            "SECRET_PRIV_HEX",
            "PRIVATE_TENANT_CHAT_BODY",
            "tok_secret_12345",
            "sk-live-secret999999",
            "tok_abc987",
        ] {
            assert!(!content.contains(secret), "leaked `{secret}`");
        }
    }
}
