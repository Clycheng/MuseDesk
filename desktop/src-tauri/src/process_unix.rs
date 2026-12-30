use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::Read;
use std::os::unix::io::AsRawFd;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LockHolder {
    pub pid: u32,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub host_id: String,
    #[serde(default)]
    pub started_at: i64,
}

pub struct ManagedProcess {
    child: Child,
    pgid: i32,
    terminated: bool,
}

impl ManagedProcess {
    /// Spawns `cmd` in its own POSIX process group (`pgid == pid`) so that all
    /// descendant processes (e.g. `mcp-memory`) can be terminated cleanly as a unit.
    pub fn spawn(cmd: &mut Command) -> Result<Self, String> {
        // SAFETY: `setpgid(0, 0)` is async-signal-safe per POSIX and only sets
        // the child's own process group ID before `exec`.
        unsafe {
            cmd.pre_exec(|| {
                if libc::setpgid(0, 0) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = cmd
            .spawn()
            .map_err(|e| format!("启动 sidecar 进程失败: {e}"))?;
        let pgid = child.id() as i32;
        Ok(Self {
            child,
            pgid,
            terminated: false,
        })
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn take_stdout(&mut self) -> Option<std::process::ChildStdout> {
        self.child.stdout.take()
    }

    pub fn take_stderr(&mut self) -> Option<std::process::ChildStderr> {
        self.child.stderr.take()
    }

    pub fn try_wait(&mut self) -> std::io::Result<Option<std::process::ExitStatus>> {
        let status = self.child.try_wait()?;
        if status.is_some() {
            self.terminated = true;
        }
        Ok(status)
    }

    /// Gracefully stops the entire process group:
    /// sends `SIGTERM` to `-pgid`, waits up to `timeout` (e.g. 5s) so `musedesk-node`
    /// can flush SQLite WAL and release `node.lock`, then escalates to `SIGKILL` on `-pgid`.
    pub fn stop_gracefully(&mut self, timeout: Duration) {
        if self.terminated {
            return;
        }
        if let Ok(Some(_)) = self.child.try_wait() {
            self.terminated = true;
            // Ensure any lingering grandchildren in the group are also cleaned up.
            send_group_signal(self.pgid, libc::SIGTERM);
            return;
        }

        send_group_signal(self.pgid, libc::SIGTERM);

        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            match self.child.try_wait() {
                Ok(Some(_)) => {
                    self.terminated = true;
                    // Re-signal group with SIGKILL if any detached grandchild ignored SIGTERM.
                    send_group_signal(self.pgid, libc::SIGKILL);
                    return;
                }
                Ok(None) => thread::sleep(Duration::from_millis(50)),
                Err(_) => break,
            }
        }

        send_group_signal(self.pgid, libc::SIGKILL);
        let _ = self.child.kill();
        let _ = self.child.wait();
        self.terminated = true;
    }
}

impl Drop for ManagedProcess {
    fn drop(&mut self) {
        if !self.terminated {
            self.stop_gracefully(Duration::from_secs(2));
        }
    }
}

fn send_group_signal(pgid: i32, sig: i32) {
    if pgid <= 0 {
        return;
    }
    // SAFETY: sending a signal to negative pgid targets the process group created by setpgid(0, 0).
    unsafe {
        let _ = libc::kill(-pgid, sig);
    }
}

/// Non-destructive probe of `<base_dir>/node.lock` mirroring Go's `config.ProbeInstanceLock`.
/// Never creates, truncates, or removes `node.lock`, and never signals the holder.
pub fn probe_instance_lock(base_dir: &Path) -> Option<LockHolder> {
    let lock_path = base_dir.join("node.lock");
    if !lock_path.exists() {
        return None;
    }
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .open(&lock_path)
        .ok()?;
    let fd = file.as_raw_fd();

    // SAFETY: `fd` is a valid open file descriptor owned by `file`.
    let rc = unsafe { libc::flock(fd, libc::LOCK_EX | libc::LOCK_NB) };
    if rc == 0 {
        // Lock was free; immediately release without mutating the file.
        unsafe {
            let _ = libc::flock(fd, libc::LOCK_UN);
        }
        return None;
    }

    let err = std::io::Error::last_os_error();
    let code = err.raw_os_error().unwrap_or_default();
    if code == libc::EWOULDBLOCK || code == libc::EAGAIN {
        let holder = read_lock_meta(&lock_path).unwrap_or(LockHolder {
            pid: 0,
            command: "unknown".to_string(),
            host_id: String::new(),
            started_at: 0,
        });
        return Some(holder);
    }
    None
}

fn read_lock_meta(lock_path: &Path) -> Option<LockHolder> {
    let mut file = File::open(lock_path).ok()?;
    let mut buf = Vec::with_capacity(512);
    file.by_ref().take(4096).read_to_end(&mut buf).ok()?;
    let meta: LockHolder = serde_json::from_slice(&buf).ok()?;
    if meta.pid == 0 {
        return None;
    }
    Some(meta)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::process::Stdio;
    use tempfile::tempdir;

    #[test]
    fn stops_process_group_without_leaving_grandchildren() {
        let dir = tempdir().unwrap();
        let child_pid_file = dir.path().join("grandchild.pid");
        let script = format!(
            "sleep 60 & echo $! > \"{}\"; wait",
            child_pid_file.display()
        );
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c")
            .arg(script)
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let mut proc = ManagedProcess::spawn(&mut cmd).unwrap();

        let mut grandchild_pid: Option<i32> = None;
        for _ in 0..40 {
            if let Ok(raw) = std::fs::read_to_string(&child_pid_file) {
                if let Ok(pid) = raw.trim().parse::<i32>() {
                    grandchild_pid = Some(pid);
                    break;
                }
            }
            thread::sleep(Duration::from_millis(25));
        }
        let gpid = grandchild_pid.expect("grandchild pid should be recorded");

        proc.stop_gracefully(Duration::from_millis(500));
        thread::sleep(Duration::from_millis(100));

        // Verify grandchild is gone (`kill(pid, 0)` returns ESRCH).
        let alive = unsafe { libc::kill(gpid, 0) == 0 };
        assert!(!alive, "grandchild process {gpid} should not survive group stop");
    }

    #[test]
    fn probes_external_flock_without_modifying_lock() {
        let dir = tempdir().unwrap();
        assert!(probe_instance_lock(dir.path()).is_none());

        let lock_path = dir.path().join("node.lock");
        let mut f = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(true)
            .open(&lock_path)
            .unwrap();
        let rc = unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
        assert_eq!(rc, 0);

        let meta = format!(
            r#"{{"pid":{},"command":"start","hostId":"host_test","startedAt":1700000000000}}"#,
            std::process::id()
        );
        f.write_all(meta.as_bytes()).unwrap();
        f.flush().unwrap();

        // Note: on Unix, flock is per-open-file-description, so opening a second fd
        // in the same process still contends with `f` and observes EWOULDBLOCK.
        let detected = probe_instance_lock(dir.path()).expect("should detect active lock");
        assert_eq!(detected.pid, std::process::id());
        assert_eq!(detected.host_id, "host_test");

        // Mirror Go's `InstanceLock::Release`: explicitly unlock before close so
        // any concurrently-forking test thread cannot transiently keep the flock
        // alive during fork->exec.
        let unlock_rc = unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_UN) };
        assert_eq!(unlock_rc, 0);
        drop(f);
        assert!(probe_instance_lock(dir.path()).is_none());
    }
}
