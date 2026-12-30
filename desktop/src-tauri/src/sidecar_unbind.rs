use crate::config;
use crate::process::{self, ManagedProcess};
use crate::sidecar::SidecarManager;
use crate::sidecar_state::{NodeStatusKind, NodeStatusSnapshot};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

const UNBIND_COMMAND_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_ERROR_LINES: usize = 8;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UnbindResult {
    pub snapshot: NodeStatusSnapshot,
    pub archived_path: Option<String>,
    pub local_only: bool,
    pub message: String,
}

/// Strictly whitelisted CLI arguments for `musedesk-node unbind` (zero shell interpolation).
pub(crate) fn build_unbind_args(archive_data: bool, local_only: bool) -> Vec<&'static str> {
    let mut args = vec!["unbind", "--yes"];
    if archive_data {
        args.push("--archive-data");
    }
    if local_only {
        args.push("--local-only");
    }
    args
}

pub(crate) fn extract_archived_path(stdout_lines: &[String]) -> Option<String> {
    for line in stdout_lines {
        if let Some(rest) = line.trim().strip_prefix("Archived local data to ") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

impl SidecarManager {
    /// Gracefully stops the desktop-managed sidecar, runs `musedesk-node unbind --yes`
    /// (with optional `--archive-data` / `--local-only`), and transitions cleanly to `NotPaired`.
    ///
    /// Hard safety invariants:
    /// - Mutually exclusive with `pair()`, `start()`, `stop()`, and `restart()`.
    /// - NEVER kills an externally owned `musedesk-node` (`ExternalRunning`).
    /// - If unbind fails while `node.json` still exists and the node was previously running,
    ///   automatically restarts the managed daemon so the user stays online.
    pub fn unbind(
        self: &Arc<Self>,
        archive_data: bool,
        local_only: bool,
    ) -> Result<UnbindResult, String> {
        if self
            .pairing_in_progress
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("正在执行设备配对或解绑，请稍候完成后再试".to_string());
        }
        struct LifecycleGuard<'a>(&'a std::sync::atomic::AtomicBool);
        impl Drop for LifecycleGuard<'_> {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _guard = LifecycleGuard(&self.pairing_in_progress);

        if let Some(holder) = process::probe_instance_lock(&self.musedesk_home) {
            let own_pid = self.lock_inner().child.as_ref().map(ManagedProcess::pid);
            if own_pid != Some(holder.pid) {
                return Err(format!(
                    "检测到外部 musedesk-node (PID {}) 正在运行，桌面端严禁强行终止外部进程；请先手动停止外部节点后再执行解绑",
                    holder.pid
                ));
            }
        }

        if config::read_node_binding(&self.musedesk_home).is_none() {
            let snap = self.refresh_not_paired_state();
            return Ok(UnbindResult {
                snapshot: snap,
                archived_path: None,
                local_only,
                message: "当前设备未处于配对状态，无需解绑".to_string(),
            });
        }

        let was_running = self.lock_inner().child.is_some();
        if was_running {
            self.stop_internal()?;
        }

        if let Some(holder) = process::probe_instance_lock(&self.musedesk_home) {
            return Err(format!(
                "检测到外部 musedesk-node (PID {}) 仍持有数据锁，已中止解绑；请先停止外部进程后再试",
                holder.pid
            ));
        }

        let outcome = self.execute_unbind_command(archive_data, local_only);
        let stdout_lines = match outcome {
            Ok(lines) => lines,
            Err(err) => {
                if was_running && config::read_node_binding(&self.musedesk_home).is_some() {
                    self.push_system_log("解绑未完成，正在自动恢复原有本地节点运行…");
                    let _ = self.start_internal();
                }
                return Err(err);
            }
        };

        let archived_path = extract_archived_path(&stdout_lines);
        let snap = self.refresh_not_paired_state();
        let message = match (&archived_path, local_only) {
            (Some(path), true) => {
                format!("已离线清除本地绑定并将原数据归档至 {path}，现在可以配对新账号")
            }
            (Some(path), false) => {
                format!("已解绑本机节点并将原数据归档至 {path}，现在可以配对新账号")
            }
            (None, true) => "已离线清除本地绑定（本地数据保留），现在可以配对新账号".to_string(),
            (None, false) => "已解绑本机节点（本地数据保留），现在可以配对新账号".to_string(),
        };
        self.push_system_log(message.clone());

        Ok(UnbindResult {
            snapshot: snap,
            archived_path,
            local_only,
            message,
        })
    }

    fn refresh_not_paired_state(&self) -> NodeStatusSnapshot {
        let snap = {
            let mut guard = self.lock_inner();
            guard.generation += 1;
            guard.binding = config::read_node_binding(&self.musedesk_home);
            guard.external_pid = None;
            guard.retry_in_secs = None;
            guard.last_error = None;
            guard.backoff.reset();
            guard.status = if guard.binding.is_some() {
                NodeStatusKind::Stopped
            } else {
                NodeStatusKind::NotPaired
            };
            self.build_snapshot_locked(&guard)
        };
        self.emit_status(&snap);
        snap
    }

    fn execute_unbind_command(
        self: &Arc<Self>,
        archive_data: bool,
        local_only: bool,
    ) -> Result<Vec<String>, String> {
        let bin = self.resolve_sidecar_binary()?;
        self.push_system_log(format!(
            "开始解绑本机节点 (archiveData={archive_data}, localOnly={local_only})…"
        ));

        let mut cmd = Command::new(&bin);
        cmd.args(build_unbind_args(archive_data, local_only))
            .env("MUSEDESK_HOME", &self.musedesk_home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut proc = ManagedProcess::spawn(&mut cmd)?;
        let stdout_handle = proc.take_stdout().map(spawn_collector);
        let stderr_handle = proc.take_stderr().map(spawn_collector);

        let deadline = Instant::now() + UNBIND_COMMAND_TIMEOUT;
        let mut exit_status = None;
        while Instant::now() < deadline {
            match proc.try_wait() {
                Ok(Some(st)) => {
                    exit_status = Some(st);
                    break;
                }
                Ok(None) => thread::sleep(Duration::from_millis(80)),
                Err(e) => {
                    proc.stop_gracefully(Duration::from_secs(2));
                    return Err(format!("等待解绑进程退出失败: {e}"));
                }
            }
        }

        let Some(status) = exit_status else {
            proc.stop_gracefully(Duration::from_secs(2));
            return Err("解绑超时（20s），若服务端不可达可勾选「离线仅清除本地绑定」后重试".to_string());
        };

        let stdout_lines = stdout_handle.and_then(|h| h.join().ok()).unwrap_or_default();
        let stderr_lines = stderr_handle.and_then(|h| h.join().ok()).unwrap_or_default();
        for line in &stdout_lines {
            self.push_log_line("stdout", line.clone());
        }
        for line in &stderr_lines {
            self.push_log_line("stderr", line.clone());
        }

        if !status.success() {
            let source = if stderr_lines.iter().any(|l| !l.trim().is_empty()) {
                &stderr_lines
            } else {
                &stdout_lines
            };
            let detail: Vec<&str> = source
                .iter()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .take(MAX_ERROR_LINES)
                .collect();
            let reason = if detail.is_empty() {
                format!("退出码 {:?}", status.code())
            } else {
                detail.join("\n")
            };
            let hint = if !local_only {
                "（如无法连接原服务端，可勾选「离线仅清除本地绑定」重试）"
            } else {
                ""
            };
            return Err(format!("节点解绑失败：{reason}{hint}"));
        }

        Ok(stdout_lines)
    }
}

fn spawn_collector<R: std::io::Read + Send + 'static>(
    reader: R,
) -> thread::JoinHandle<Vec<String>> {
    thread::spawn(move || {
        BufReader::new(reader)
            .lines()
            .map_while(Result::ok)
            .take(200)
            .collect()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_whitelisted_unbind_args_and_parses_archive_path() {
        assert_eq!(build_unbind_args(false, false), vec!["unbind", "--yes"]);
        assert_eq!(build_unbind_args(true, false), vec!["unbind", "--yes", "--archive-data"]);
        assert_eq!(
            build_unbind_args(true, true),
            vec!["unbind", "--yes", "--archive-data", "--local-only"]
        );
        let lines = vec!["Archived local data to /tmp/home/archive/20261230-h1".to_string()];
        assert_eq!(extract_archived_path(&lines).as_deref(), Some("/tmp/home/archive/20261230-h1"));
    }

    #[cfg(unix)]
    #[test]
    fn unbinds_managed_node_recovers_on_failure_and_never_kills_external() {
        use std::fs;
        use std::os::unix::fs::PermissionsExt;
        use tempfile::tempdir;

        let dir = tempdir().unwrap();
        let node_json = dir.path().join("node.json");
        let args_log = dir.path().join("unbind_args.log");
        let fail_flag = dir.path().join("fail.flag");
        let fake = dir.path().join("fake-node.sh");
        fs::write(&node_json, r#"{"serverUrl":"https://musedesk.cc","hostId":"h1","deviceToken":"t1"}"#).unwrap();
        fs::write(
            &fake,
            format!(
                "#!/bin/sh\nif [ \"$1\" = \"start\" ]; then while true; do sleep 1; done; fi\nif [ \"$1\" = \"unbind\" ]; then\n  echo \"$*\" >> \"{}\"\n  if [ -f \"{}\" ]; then echo \"remote 503 error\" >&2; exit 1; fi\n  rm -f \"{}\"\n  echo \"Archived local data to {}/archive/test-run\"\nfi\n",
                args_log.display(), fail_flag.display(), node_json.display(), dir.path().display(),
            ),
        ).unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();

        let mgr = SidecarManager::with_sidecar_override(dir.path().to_path_buf(), "https://musedesk.cc".into(), fake);
        mgr.start().unwrap();
        assert_eq!(mgr.snapshot().status, NodeStatusKind::Running);

        fs::write(&fail_flag, "1").unwrap();
        assert!(mgr.unbind(false, false).unwrap_err().contains("remote 503 error"));
        assert_eq!(mgr.snapshot().status, NodeStatusKind::Running);

        fs::remove_file(&fail_flag).unwrap();
        let res = mgr.unbind(true, true).unwrap();
        assert_eq!(res.snapshot.status, NodeStatusKind::NotPaired);
        assert!(res.archived_path.as_deref().unwrap().ends_with("archive/test-run"));
        assert!(fs::read_to_string(&args_log).unwrap().contains("unbind --yes --archive-data --local-only"));

        fs::write(&node_json, r#"{"serverUrl":"https://musedesk.cc","hostId":"h2","deviceToken":"t2"}"#).unwrap();
        let lock_path = dir.path().join("node.lock");
        let mut locker = Command::new("python3")
            .arg("-c")
            .arg(format!(
                "import fcntl,json,os,time; f=open({:?},'w'); fcntl.flock(f.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB); f.write(json.dumps({{'pid':os.getpid(),'command':'start'}})); f.flush(); time.sleep(30)",
                lock_path.display().to_string()
            ))
            .spawn().unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline && process::probe_instance_lock(dir.path()).is_none() {
            thread::sleep(Duration::from_millis(50));
        }
        assert!(mgr.unbind(false, true).unwrap_err().contains("外部 musedesk-node"));
        assert!(locker.try_wait().unwrap().is_none(), "external locker must stay alive");
        let _ = locker.kill();
        let _ = locker.wait();
        mgr.shutdown();
    }
}
