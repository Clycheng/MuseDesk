use crate::config;
use crate::process::{self, ManagedProcess};
use crate::sidecar::SidecarManager;
use crate::sidecar_state::{validate_host_name, validate_pairing_code, NodeStatusSnapshot};
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

const PAIR_COMMAND_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_ERROR_LINES: usize = 8;

impl SidecarManager {
    /// Runs `musedesk-node pair --server <url> --code <code> --no-start` (plus `--force`
    /// only when explicitly confirmed for same-account in-place re-pairing), persists
    /// the validated server URL, and automatically starts the managed daemon.
    ///
    /// If the node was running before pairing and pairing fails, the prior daemon is
    /// automatically restarted so a failed re-pair never leaves a healthy node stopped.
    pub fn pair(
        self: &Arc<Self>,
        raw_server_url: &str,
        raw_code: &str,
        raw_host_name: Option<&str>,
        force: bool,
    ) -> Result<NodeStatusSnapshot, String> {
        let server_url = config::validate_server_url(raw_server_url)?;
        let code = validate_pairing_code(raw_code)?;
        let host_name = validate_host_name(raw_host_name)?;

        let already_paired = config::read_node_binding(&self.musedesk_home).is_some();
        if already_paired && !force {
            return Err(
                "当前设备已完成配对。如需同账号原地重新绑定，请勾选确认「同账号重新配对」；如需切换其他账号，请先在终端执行 musedesk-node unbind 解绑后再配对"
                    .to_string(),
            );
        }

        if self
            .pairing_in_progress
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("配对正在进行中，请稍候完成后再试".to_string());
        }
        struct PairingGuard<'a>(&'a std::sync::atomic::AtomicBool);
        impl Drop for PairingGuard<'_> {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _pairing_guard = PairingGuard(&self.pairing_in_progress);

        if let Some(holder) = process::probe_instance_lock(&self.musedesk_home) {
            let own_pid = self.lock_inner().child.as_ref().map(ManagedProcess::pid);
            if own_pid != Some(holder.pid) {
                return Err(format!(
                    "检测到外部 musedesk-node (PID {}) 正在使用同一数据目录，请先停止外部进程或切换隔离目录后再配对",
                    holder.pid
                ));
            }
        }

        let was_running = self.lock_inner().child.is_some();
        if was_running {
            let _ = self.stop_internal();
        }

        let outcome = self.execute_pair_command(&server_url, &code, host_name.as_deref(), force);
        if let Err(err) = outcome {
            if was_running && config::read_node_binding(&self.musedesk_home).is_some() {
                self.push_system_log("配对未完成，正在自动恢复原有本地节点运行…");
                let _ = self.start_internal();
            }
            return Err(err);
        }

        let mut desktop_cfg = config::load_desktop_config(&self.musedesk_home);
        desktop_cfg.server_url = server_url.clone();
        let _ = config::save_desktop_config(&self.musedesk_home, &desktop_cfg);
        self.update_server_url(server_url);

        self.push_system_log("节点配对成功，正在自动启动本地节点…");
        self.start_internal()
    }

    fn execute_pair_command(
        self: &Arc<Self>,
        server_url: &str,
        code: &str,
        host_name: Option<&str>,
        force: bool,
    ) -> Result<(), String> {
        let bin = self.resolve_sidecar_binary()?;
        self.push_system_log(format!("开始向 {server_url} 配对本机节点…"));

        let mut cmd = Command::new(&bin);
        cmd.arg("pair")
            .arg("--server")
            .arg(server_url)
            .arg("--code")
            .arg(code)
            .arg("--no-start")
            .env("MUSEDESK_HOME", &self.musedesk_home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if force {
            cmd.arg("--force");
        }
        if let Some(name) = host_name {
            cmd.arg("--name").arg(name);
        }

        let mut proc = ManagedProcess::spawn(&mut cmd)?;
        let stdout_handle = proc.take_stdout().map(spawn_collector_thread);
        let stderr_handle = proc.take_stderr().map(spawn_collector_thread);

        let deadline = Instant::now() + PAIR_COMMAND_TIMEOUT;
        let mut exit_status = None;
        while Instant::now() < deadline {
            match proc.try_wait() {
                Ok(Some(st)) => {
                    exit_status = Some(st);
                    break;
                }
                Ok(None) => thread::sleep(Duration::from_millis(100)),
                Err(e) => {
                    proc.stop_gracefully(Duration::from_secs(2));
                    return Err(format!("等待配对进程退出失败: {e}"));
                }
            }
        }

        let Some(status) = exit_status else {
            proc.stop_gracefully(Duration::from_secs(2));
            return Err("配对超时（30s），请检查网络或服务端地址后重试".to_string());
        };

        let stdout_lines = stdout_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();
        let stderr_lines = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();

        for line in &stdout_lines {
            self.push_log_line("stdout", line.clone());
        }
        for line in &stderr_lines {
            self.push_log_line("stderr", line.clone());
        }

        if !status.success() {
            let detail = summarize_cli_error(&stderr_lines, &stdout_lines, status.code());
            return Err(format!("节点配对失败：{detail}"));
        }
        Ok(())
    }
}

fn summarize_cli_error(stderr: &[String], stdout: &[String], code: Option<i32>) -> String {
    let source = if stderr.iter().any(|l| !l.trim().is_empty()) {
        stderr
    } else {
        stdout
    };
    let lines: Vec<&str> = source
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .take(MAX_ERROR_LINES)
        .collect();
    if lines.is_empty() {
        format!("退出码 {code:?}")
    } else {
        lines.join("\n")
    }
}

fn spawn_collector_thread<R: std::io::Read + Send + 'static>(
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
