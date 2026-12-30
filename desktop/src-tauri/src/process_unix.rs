use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::io::AsRawFd;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command};
use std::thread;
use std::time::{Duration, Instant};

const POST_CRASH_GRACE: Duration = Duration::from_millis(300);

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
    reaped: bool,
    group_cleaned: bool,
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
            reaped: false,
            group_cleaned: false,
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

    /// Checks whether the leader process exited. If it has exited (e.g. crashed),
    /// immediately sweeps any surviving grandchildren in `-pgid` so crashes never
    /// leak orphan processes.
    pub fn try_wait(&mut self) -> std::io::Result<Option<std::process::ExitStatus>> {
        let status = self.child.try_wait()?;
        if status.is_some() {
            self.reaped = true;
            self.cleanup_process_group(POST_CRASH_GRACE);
        }
        Ok(status)
    }

    /// Gracefully stops the entire process group:
    /// sends `SIGTERM` to `-pgid`, waits up to `timeout` (e.g. 5s) so `musedesk-node`
    /// can flush SQLite WAL and release `node.lock`, then escalates to `SIGKILL` on `-pgid`.
    pub fn stop_gracefully(&mut self, timeout: Duration) {
        self.cleanup_process_group(timeout);
    }

    fn cleanup_process_group(&mut self, timeout: Duration) {
        if self.group_cleaned {
            return;
        }

        if !self.reaped {
            if let Ok(Some(_)) = self.child.try_wait() {
                self.reaped = true;
            }
        }

        send_group_signal(self.pgid, libc::SIGTERM);

        if !self.reaped {
            let deadline = Instant::now() + timeout;
            while Instant::now() < deadline {
                match self.child.try_wait() {
                    Ok(Some(_)) => {
                        self.reaped = true;
                        break;
                    }
                    Ok(None) => thread::sleep(Duration::from_millis(50)),
                    Err(_) => break,
                }
            }
        }

        // Wait briefly for remaining members of `-pgid` to exit after SIGTERM before SIGKILL.
        let desc_grace = timeout.min(POST_CRASH_GRACE);
        let desc_deadline = Instant::now() + desc_grace;
        while group_has_alive_members(self.pgid) && Instant::now() < desc_deadline {
            thread::sleep(Duration::from_millis(25));
        }

        if group_has_alive_members(self.pgid) {
            send_group_signal(self.pgid, libc::SIGKILL);
        }

        if !self.reaped {
            let _ = self.child.kill();
            let _ = self.child.wait();
            self.reaped = true;
        }

        self.group_cleaned = true;
    }
}

impl Drop for ManagedProcess {
    fn drop(&mut self) {
        if !self.group_cleaned {
            self.cleanup_process_group(Duration::from_secs(2));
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

fn group_has_alive_members(pgid: i32) -> bool {
    if pgid <= 0 {
        return false;
    }
    // SAFETY: `kill(-pgid, 0)` probes whether any process in `pgid` still exists.
    unsafe { libc::kill(-pgid, 0) == 0 }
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
    let file = File::open(lock_path).ok()?;
    let mut buf = Vec::with_capacity(512);
    file.take(4096).read_to_end(&mut buf).ok()?;
    let meta: LockHolder = serde_json::from_slice(&buf).ok()?;
    if meta.pid == 0 {
        return None;
    }
    Some(meta)
}

/// Per-`MUSEDESK_HOME` exclusive lock (`<base_dir>/desktop.lock`) used when the
/// desktop client runs against an explicit isolated home override so QA/dev and
/// multi-profile instances do not collide with a default `/Applications/MuseDesk.app`.
pub struct DesktopInstanceLock {
    file: File,
}

impl DesktopInstanceLock {
    pub fn acquire(base_dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(base_dir).map_err(|e| format!("创建桌面实例锁目录失败: {e}"))?;
        let lock_path = base_dir.join("desktop.lock");
        let mut file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .mode(0o600)
            .open(&lock_path)
            .map_err(|e| format!("打开桌面实例锁失败: {e}"))?;
        let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
        if rc != 0 {
            return Err(format!(
                "该数据目录已有另一个 MuseDesk 桌面实例运行中 ({})",
                lock_path.display()
            ));
        }
        let _ = file.set_len(0);
        let _ = writeln!(file, "{}", std::process::id());
        let _ = file.flush();
        Ok(Self { file })
    }
}

impl Drop for DesktopInstanceLock {
    fn drop(&mut self) {
        unsafe {
            let _ = libc::flock(self.file.as_raw_fd(), libc::LOCK_UN);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::process::Stdio;
    use tempfile::tempdir;

    fn wait_for_pid_file(path: &Path, timeout: Duration) -> i32 {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if let Ok(raw) = std::fs::read_to_string(path) {
                if let Ok(pid) = raw.trim().parse::<i32>() {
                    return pid;
                }
            }
            thread::sleep(Duration::from_millis(25));
        }
        panic!("timed out waiting for pid file {}", path.display());
    }

    fn wait_until_pid_dead(pid: i32, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            let alive = unsafe { libc::kill(pid, 0) == 0 };
            if !alive {
                return true;
            }
            thread::sleep(Duration::from_millis(25));
        }
        unsafe { libc::kill(pid, 0) != 0 }
    }

    #[test]
    fn stops_process_group_without_leaving_grandchildren() {
        let dir = tempdir().unwrap();
        let child_pid_file = dir.path().join("grandchild.pid");
        let script = format!("sleep 60 & echo $! > \"{}\"; wait", child_pid_file.display());
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c")
            .arg(script)
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let mut proc = ManagedProcess::spawn(&mut cmd).unwrap();
        let gpid = wait_for_pid_file(&child_pid_file, Duration::from_secs(4));

        proc.stop_gracefully(Duration::from_millis(500));
        assert!(
            wait_until_pid_dead(gpid, Duration::from_secs(2)),
            "grandchild process {gpid} should not survive group stop"
        );
    }

    #[test]
    fn sweeps_grandchildren_when_leader_crashes() {
        let dir = tempdir().unwrap();
        let child_pid_file = dir.path().join("crash-grandchild.pid");
        // Leader spawns a long-lived child and immediately crashes with exit 1.
        let script = format!("sleep 60 & echo $! > \"{}\"; exit 1", child_pid_file.display());
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c")
            .arg(script)
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let mut proc = ManagedProcess::spawn(&mut cmd).unwrap();
        let gpid = wait_for_pid_file(&child_pid_file, Duration::from_secs(4));

        let deadline = Instant::now() + Duration::from_secs(4);
        let mut exited = false;
        while Instant::now() < deadline {
            if let Ok(Some(st)) = proc.try_wait() {
                assert_eq!(st.code(), Some(1));
                exited = true;
                break;
            }
            thread::sleep(Duration::from_millis(25));
        }
        assert!(exited, "leader should exit with code 1");
        drop(proc);

        assert!(
            wait_until_pid_dead(gpid, Duration::from_secs(2)),
            "grandchild {gpid} must be reaped after leader crash"
        );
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

        let detected = probe_instance_lock(dir.path()).expect("should detect active lock");
        assert_eq!(detected.pid, std::process::id());
        assert_eq!(detected.host_id, "host_test");

        let unlock_rc = unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_UN) };
        assert_eq!(unlock_rc, 0);
        drop(f);
        assert!(probe_instance_lock(dir.path()).is_none());
    }

    #[test]
    fn isolates_desktop_instance_lock_per_home_dir() {
        let dir_a = tempdir().unwrap();
        let dir_b = tempdir().unwrap();

        let lock_a = DesktopInstanceLock::acquire(dir_a.path()).expect("first lock should succeed");
        assert!(DesktopInstanceLock::acquire(dir_a.path()).is_err());

        let _lock_b = DesktopInstanceLock::acquire(dir_b.path())
            .expect("distinct home dir must not conflict");

        drop(lock_a);
        assert!(DesktopInstanceLock::acquire(dir_a.path()).is_ok());
    }
}
