use crate::config::{self, NodeBindingInfo};
use crate::process::{self, ManagedProcess};
use crate::sidecar_state::{
    BackoffTracker, LogEntry, LogRingBuffer, NodeStatusKind, NodeStatusSnapshot,
    LOG_BUFFER_CAPACITY,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const GRACEFUL_STOP_TIMEOUT: Duration = Duration::from_secs(5);

pub trait SidecarListener: Send + Sync {
    fn on_status(&self, snapshot: &NodeStatusSnapshot);
    fn on_log(&self, entry: &LogEntry);
}

struct NoopListener;
impl SidecarListener for NoopListener {
    fn on_status(&self, _snapshot: &NodeStatusSnapshot) {}
    fn on_log(&self, _entry: &LogEntry) {}
}

pub(crate) struct SupervisorInner {
    pub(crate) status: NodeStatusKind,
    pub(crate) generation: u64,
    pub(crate) child: Option<ManagedProcess>,
    pub(crate) started_at: Option<Instant>,
    pub(crate) external_pid: Option<u32>,
    pub(crate) retry_in_secs: Option<u64>,
    pub(crate) last_error: Option<String>,
    pub(crate) backoff: BackoffTracker,
    pub(crate) logs: LogRingBuffer,
    pub(crate) server_url: String,
    pub(crate) binding: Option<NodeBindingInfo>,
}

pub struct SidecarManager {
    pub(crate) musedesk_home: PathBuf,
    #[cfg(test)]
    sidecar_override: Option<PathBuf>,
    pub(crate) shutdown_flag: AtomicBool,
    pub(crate) pairing_in_progress: AtomicBool,
    inner: Mutex<SupervisorInner>,
    listener: Mutex<Arc<dyn SidecarListener>>,
}

impl SidecarManager {
    pub fn new(musedesk_home: PathBuf, initial_server_url: String) -> Arc<Self> {
        Self::build(musedesk_home, initial_server_url)
    }

    #[cfg(test)]
    pub fn with_sidecar_override(
        musedesk_home: PathBuf,
        initial_server_url: String,
        sidecar_bin: PathBuf,
    ) -> Arc<Self> {
        let mut mgr = Self::build_raw(musedesk_home, initial_server_url);
        mgr.sidecar_override = Some(sidecar_bin);
        Arc::new(mgr)
    }

    fn build(musedesk_home: PathBuf, initial_server_url: String) -> Arc<Self> {
        Arc::new(Self::build_raw(musedesk_home, initial_server_url))
    }

    fn build_raw(musedesk_home: PathBuf, initial_server_url: String) -> Self {
        let binding = config::read_node_binding(&musedesk_home);
        let initial_status = if binding.is_some() {
            NodeStatusKind::Stopped
        } else {
            NodeStatusKind::NotPaired
        };
        Self {
            musedesk_home,
            #[cfg(test)]
            sidecar_override: None,
            shutdown_flag: AtomicBool::new(false),
            pairing_in_progress: AtomicBool::new(false),
            inner: Mutex::new(SupervisorInner {
                status: initial_status,
                generation: 0,
                child: None,
                started_at: None,
                external_pid: None,
                retry_in_secs: None,
                last_error: None,
                backoff: BackoffTracker::new(),
                logs: LogRingBuffer::new(LOG_BUFFER_CAPACITY),
                server_url: initial_server_url,
                binding,
            }),
            listener: Mutex::new(Arc::new(NoopListener)),
        }
    }

    pub fn set_listener(&self, listener: Arc<dyn SidecarListener>) {
        if let Ok(mut slot) = self.listener.lock() {
            *slot = listener;
        }
    }

    pub fn musedesk_home(&self) -> &Path {
        &self.musedesk_home
    }

    pub fn update_server_url(&self, canonical_url: String) {
        let snap = {
            let mut guard = self.lock_inner();
            guard.server_url = canonical_url;
            self.build_snapshot_locked(&guard)
        };
        self.emit_status(&snap);
    }

    pub fn snapshot(&self) -> NodeStatusSnapshot {
        let guard = self.lock_inner();
        self.build_snapshot_locked(&guard)
    }

    pub fn logs(&self) -> Vec<LogEntry> {
        self.lock_inner().logs.snapshot()
    }

    pub fn clear_logs(&self) {
        self.lock_inner().logs.clear();
    }

    pub fn push_system_log(&self, message: impl Into<String>) {
        self.push_log_line("system", message.into());
    }

    pub(crate) fn push_log_line(&self, stream: &str, line: String) {
        let entry = {
            let mut guard = self.lock_inner();
            guard.logs.push(stream, line)
        };
        self.emit_log(&entry);
    }

    pub(crate) fn lock_inner(&self) -> std::sync::MutexGuard<'_, SupervisorInner> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn ensure_not_pairing(&self) -> Result<(), String> {
        if self.pairing_in_progress.load(Ordering::SeqCst) {
            return Err("正在执行设备配对，请等待配对完成后再操作节点".to_string());
        }
        Ok(())
    }

    /// Starts the sidecar (or enters `ExternalRunning` / `NotPaired` safely).
    pub fn start(self: &Arc<Self>) -> Result<NodeStatusSnapshot, String> {
        self.ensure_not_pairing()?;
        self.start_internal()
    }

    pub(crate) fn start_internal(self: &Arc<Self>) -> Result<NodeStatusSnapshot, String> {
        if self.shutdown_flag.load(Ordering::SeqCst) {
            return Ok(self.snapshot());
        }
        if self.lock_inner().child.is_some() {
            return Ok(self.snapshot());
        }

        if let Some(holder) = process::probe_instance_lock(&self.musedesk_home) {
            let (gen, snap) = {
                let mut guard = self.lock_inner();
                guard.generation += 1;
                guard.status = NodeStatusKind::ExternalRunning;
                guard.external_pid = Some(holder.pid);
                guard.retry_in_secs = None;
                guard.last_error = None;
                guard.binding = config::read_node_binding(&self.musedesk_home);
                (guard.generation, self.build_snapshot_locked(&guard))
            };
            self.push_system_log(format!(
                "检测到外部 musedesk-node 进程正在运行 (PID {})，桌面端进入只读共存模式且不会终止该进程",
                holder.pid
            ));
            self.emit_status(&snap);
            self.spawn_external_watcher(gen);
            return Ok(snap);
        }

        let binding = config::read_node_binding(&self.musedesk_home);
        if binding.is_none() {
            let snap = {
                let mut guard = self.lock_inner();
                guard.generation += 1;
                guard.status = NodeStatusKind::NotPaired;
                guard.external_pid = None;
                guard.retry_in_secs = None;
                guard.last_error = None;
                guard.binding = None;
                self.build_snapshot_locked(&guard)
            };
            self.emit_status(&snap);
            return Ok(snap);
        }

        let gen = {
            let mut guard = self.lock_inner();
            guard.generation += 1;
            guard.binding = binding;
            guard.external_pid = None;
            guard.retry_in_secs = None;
            guard.last_error = None;
            guard.backoff.reset();
            guard.status = NodeStatusKind::Starting;
            guard.generation
        };
        self.emit_status(&self.snapshot());

        if let Err(err) = self.spawn_managed_child(gen) {
            let snap = {
                let mut guard = self.lock_inner();
                if guard.generation == gen {
                    guard.status = NodeStatusKind::Crashed;
                    guard.retry_in_secs = None;
                    guard.last_error = Some(err.clone());
                }
                self.build_snapshot_locked(&guard)
            };
            self.push_system_log(err.clone());
            self.emit_status(&snap);
            return Err(err);
        }
        Ok(self.snapshot())
    }

    /// Stops only the desktop-managed sidecar; refuses to kill external processes.
    pub fn stop(self: &Arc<Self>) -> Result<NodeStatusSnapshot, String> {
        self.ensure_not_pairing()?;
        self.stop_internal()
    }

    pub(crate) fn stop_internal(self: &Arc<Self>) -> Result<NodeStatusSnapshot, String> {
        let is_external = self.lock_inner().status == NodeStatusKind::ExternalRunning;
        if is_external {
            if let Some(holder) = process::probe_instance_lock(&self.musedesk_home) {
                return Err(format!(
                    "检测到外部 musedesk-node (PID {}) 正在运行，桌面端不会强行终止外部进程；请先手动停止后再操作",
                    holder.pid
                ));
            }
        }

        let child_to_stop = {
            let mut guard = self.lock_inner();
            guard.generation += 1;
            guard.retry_in_secs = None;
            guard.started_at = None;
            guard.external_pid = None;
            guard.child.take()
        };

        if let Some(mut proc) = child_to_stop {
            self.push_system_log(format!("正在优雅停止本地节点进程组 (PID {})…", proc.pid()));
            proc.stop_gracefully(GRACEFUL_STOP_TIMEOUT);
        }

        let snap = {
            let mut guard = self.lock_inner();
            guard.binding = config::read_node_binding(&self.musedesk_home);
            guard.status = if guard.binding.is_some() {
                NodeStatusKind::Stopped
            } else {
                NodeStatusKind::NotPaired
            };
            self.build_snapshot_locked(&guard)
        };
        self.push_system_log("本地节点已停止");
        self.emit_status(&snap);
        Ok(snap)
    }

    pub fn restart(self: &Arc<Self>) -> Result<NodeStatusSnapshot, String> {
        self.ensure_not_pairing()?;
        self.stop_internal()?;
        self.start_internal()
    }

    /// Graceful shutdown invoked on explicit app exit. Never terminates external processes.
    pub fn shutdown(self: &Arc<Self>) {
        if self.shutdown_flag.swap(true, Ordering::SeqCst) {
            return;
        }
        let child_to_stop = {
            let mut guard = self.lock_inner();
            guard.generation += 1;
            guard.retry_in_secs = None;
            guard.started_at = None;
            guard.child.take()
        };
        if let Some(mut proc) = child_to_stop {
            proc.stop_gracefully(GRACEFUL_STOP_TIMEOUT);
        }
    }

    /// Resolves the sidecar binary.
    /// In release builds, ONLY loads the bundled `musedesk-node[.exe]` adjacent to `current_exe()`
    /// so no host build paths are embedded and env overrides cannot hijack the executable.
    pub fn resolve_sidecar_binary(&self) -> Result<PathBuf, String> {
        #[cfg(test)]
        if let Some(ref custom) = self.sidecar_override {
            if custom.is_file() {
                return Ok(custom.clone());
            }
            return Err(format!("测试指定的 sidecar 不存在: {}", custom.display()));
        }

        #[cfg(any(debug_assertions, test))]
        if let Ok(env_bin) = std::env::var("MUSEDESK_SIDECAR_BIN") {
            let candidate = PathBuf::from(env_bin.trim());
            if candidate.is_file() {
                return Ok(candidate);
            }
        }

        let ext = if cfg!(windows) { ".exe" } else { "" };

        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                let bundled = dir.join(format!("musedesk-node{ext}"));
                if bundled.is_file() {
                    return Ok(bundled);
                }
                #[cfg(any(debug_assertions, test))]
                if let Some(triple) = option_env!("MUSEDESK_TARGET_TRIPLE") {
                    let suffixed = dir.join(format!("musedesk-node-{triple}{ext}"));
                    if suffixed.is_file() {
                        return Ok(suffixed);
                    }
                }
            }
        }

        #[cfg(any(debug_assertions, test))]
        if let (Some(manifest_dir), Some(triple)) = (
            option_env!("CARGO_MANIFEST_DIR"),
            option_env!("MUSEDESK_TARGET_TRIPLE"),
        ) {
            let dev_bin = Path::new(manifest_dir)
                .join("binaries")
                .join(format!("musedesk-node-{triple}{ext}"));
            if dev_bin.is_file() {
                return Ok(dev_bin);
            }
        }

        Err("未找到内嵌 musedesk-node 二进制文件，请重新安装桌面客户端或先运行 npm run build:sidecar".to_string())
    }

    pub(crate) fn build_snapshot_locked(&self, guard: &SupervisorInner) -> NodeStatusSnapshot {
        NodeStatusSnapshot {
            status: guard.status,
            paired: guard.binding.is_some(),
            pid: guard.child.as_ref().map(ManagedProcess::pid),
            external_pid: guard.external_pid,
            musedesk_home: self.musedesk_home.display().to_string(),
            server_url: guard.server_url.clone(),
            host_id: guard.binding.as_ref().map(|b| b.host_id.clone()),
            host_name: guard.binding.as_ref().map(|b| b.host_name.clone()),
            retry_in_secs: guard.retry_in_secs,
            circuit_broken: guard.backoff.is_circuit_broken(),
            last_error: guard.last_error.clone(),
            uptime_secs: guard.started_at.map(|t| t.elapsed().as_secs()).unwrap_or(0),
            sidecar_path: self
                .resolve_sidecar_binary()
                .ok()
                .map(|p| p.display().to_string()),
        }
    }

    pub(crate) fn emit_status(&self, snapshot: &NodeStatusSnapshot) {
        if let Ok(listener) = self.listener.lock() {
            listener.on_status(snapshot);
        }
    }

    fn emit_log(&self, entry: &LogEntry) {
        if let Ok(listener) = self.listener.lock() {
            listener.on_log(entry);
        }
    }
}
