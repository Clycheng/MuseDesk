use crate::config;
use crate::process::{self, ManagedProcess};
use crate::sidecar::SidecarManager;
use crate::sidecar_state::{CrashDecision, NodeStatusKind};
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

const EXTERNAL_POLL_INTERVAL: Duration = Duration::from_secs(3);

impl SidecarManager {
    pub(crate) fn spawn_managed_child(self: &Arc<Self>, expected_gen: u64) -> Result<(), String> {
        let bin = self.resolve_sidecar_binary()?;
        let mut cmd = Command::new(&bin);
        cmd.arg("start")
            .env("MUSEDESK_HOME", &self.musedesk_home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut proc = ManagedProcess::spawn(&mut cmd)?;
        let pid = proc.pid();
        let stdout = proc.take_stdout();
        let stderr = proc.take_stderr();

        let snap = {
            let mut guard = self.lock_inner();
            if guard.generation != expected_gen || self.shutdown_flag.load(Ordering::SeqCst) {
                drop(guard);
                proc.stop_gracefully(Duration::from_secs(2));
                return Ok(());
            }
            guard.child = Some(proc);
            guard.started_at = Some(Instant::now());
            guard.status = NodeStatusKind::Running;
            guard.retry_in_secs = None;
            guard.last_error = None;
            self.build_snapshot_locked(&guard)
        };

        self.push_system_log(format!(
            "本地节点已启动 (PID {pid}, MUSEDESK_HOME={})",
            self.musedesk_home.display()
        ));
        self.emit_status(&snap);

        if let Some(out) = stdout {
            self.spawn_log_reader("stdout", out);
        }
        if let Some(err) = stderr {
            self.spawn_log_reader("stderr", err);
        }
        self.spawn_exit_monitor(expected_gen);
        Ok(())
    }

    fn spawn_log_reader<R: std::io::Read + Send + 'static>(
        self: &Arc<Self>,
        stream: &'static str,
        reader: R,
    ) {
        let mgr = Arc::clone(self);
        thread::spawn(move || {
            for line in BufReader::new(reader).lines().map_while(Result::ok) {
                mgr.push_log_line(stream, line);
            }
        });
    }

    fn spawn_exit_monitor(self: &Arc<Self>, expected_gen: u64) {
        let mgr = Arc::clone(self);
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(250));
            if mgr.shutdown_flag.load(Ordering::SeqCst) {
                return;
            }
            let exit_outcome = {
                let mut guard = mgr.lock_inner();
                if guard.generation != expected_gen {
                    return;
                }
                let Some(child) = guard.child.as_mut() else {
                    return;
                };
                match child.try_wait() {
                    Ok(Some(status)) => {
                        let ran_for = guard.started_at.map(|t| t.elapsed()).unwrap_or_default();
                        guard.child = None;
                        guard.started_at = None;
                        Some((status, ran_for))
                    }
                    Ok(None) => None,
                    Err(err) => {
                        guard.child = None;
                        guard.started_at = None;
                        guard.status = NodeStatusKind::Crashed;
                        guard.retry_in_secs = None;
                        guard.last_error = Some(format!("监控本地节点进程状态失败: {err}"));
                        let snap = mgr.build_snapshot_locked(&guard);
                        drop(guard);
                        mgr.push_system_log(format!("监控本地节点进程状态失败: {err}"));
                        mgr.emit_status(&snap);
                        return;
                    }
                }
            };
            let Some((status, ran_for)) = exit_outcome else {
                continue;
            };
            mgr.handle_child_exit(expected_gen, status, ran_for);
            return;
        });
    }

    fn handle_child_exit(
        self: &Arc<Self>,
        expected_gen: u64,
        status: std::process::ExitStatus,
        ran_for: Duration,
    ) {
        if let Some(holder) = process::probe_instance_lock(&self.musedesk_home) {
            let snap = {
                let mut guard = self.lock_inner();
                if guard.generation != expected_gen {
                    return;
                }
                guard.status = NodeStatusKind::ExternalRunning;
                guard.external_pid = Some(holder.pid);
                guard.last_error = None;
                guard.retry_in_secs = None;
                self.build_snapshot_locked(&guard)
            };
            self.push_system_log(format!(
                "检测到外部 musedesk-node (PID {}) 已接管锁，切入只读共存模式",
                holder.pid
            ));
            self.emit_status(&snap);
            self.spawn_external_watcher(expected_gen);
            return;
        }

        let err_msg = format!("本地节点异常退出（退出码 {:?}）", status.code());
        let (decision, snap) = {
            let mut guard = self.lock_inner();
            if guard.generation != expected_gen {
                return;
            }
            let decision = guard.backoff.record_crash(Instant::now(), ran_for);
            guard.status = NodeStatusKind::Crashed;
            match decision {
                CrashDecision::RetryAfter(delay) => {
                    guard.retry_in_secs = Some(delay.as_secs());
                    guard.last_error = Some(format!("{err_msg}，{} 秒后自动重试", delay.as_secs()));
                }
                CrashDecision::CircuitBroken => {
                    guard.retry_in_secs = None;
                    guard.last_error = Some(
                        "5 分钟内连续异常退出 5 次，已触发熔断停止自动重启；请查看日志并点击「重启本地节点」"
                            .to_string(),
                    );
                }
            }
            (decision, self.build_snapshot_locked(&guard))
        };

        self.push_system_log(snap.last_error.clone().unwrap_or(err_msg));
        self.emit_status(&snap);

        let CrashDecision::RetryAfter(delay) = decision else {
            return;
        };

        let wake_at = Instant::now() + delay;
        while Instant::now() < wake_at {
            thread::sleep(Duration::from_millis(200));
            if self.shutdown_flag.load(Ordering::SeqCst)
                || self.lock_inner().generation != expected_gen
            {
                return;
            }
        }

        {
            let mut guard = self.lock_inner();
            if guard.generation != expected_gen {
                return;
            }
            guard.status = NodeStatusKind::Starting;
            guard.retry_in_secs = None;
        }
        self.emit_status(&self.snapshot());

        if let Err(err) = self.spawn_managed_child(expected_gen) {
            let snap = {
                let mut guard = self.lock_inner();
                if guard.generation != expected_gen {
                    return;
                }
                guard.status = NodeStatusKind::Crashed;
                guard.last_error = Some(err.clone());
                self.build_snapshot_locked(&guard)
            };
            self.push_system_log(err);
            self.emit_status(&snap);
        }
    }

    pub(crate) fn spawn_external_watcher(self: &Arc<Self>, expected_gen: u64) {
        let mgr = Arc::clone(self);
        thread::spawn(move || loop {
            thread::sleep(EXTERNAL_POLL_INTERVAL);
            if mgr.shutdown_flag.load(Ordering::SeqCst) {
                return;
            }
            {
                let guard = mgr.lock_inner();
                if guard.generation != expected_gen
                    || guard.status != NodeStatusKind::ExternalRunning
                {
                    return;
                }
            }
            if process::probe_instance_lock(&mgr.musedesk_home).is_none() {
                let snap = {
                    let mut guard = mgr.lock_inner();
                    if guard.generation != expected_gen {
                        return;
                    }
                    guard.external_pid = None;
                    guard.binding = config::read_node_binding(&mgr.musedesk_home);
                    guard.status = if guard.binding.is_some() {
                        NodeStatusKind::Stopped
                    } else {
                        NodeStatusKind::NotPaired
                    };
                    mgr.build_snapshot_locked(&guard)
                };
                mgr.push_system_log("外部 musedesk-node 进程已退出，现在可由桌面端接管启动");
                mgr.emit_status(&snap);
                return;
            }
        });
    }
}
