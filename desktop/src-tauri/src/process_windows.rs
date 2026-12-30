use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command};
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_LOCK_VIOLATION, ERROR_SHARING_VIOLATION, HANDLE,
};
use windows_sys::Win32::Storage::FileSystem::{
    LockFileEx, UnlockFileEx, LOCKFILE_EXCLUSIVE_LOCK, LOCKFILE_FAIL_IMMEDIATELY,
};
use windows_sys::Win32::System::IO::OVERLAPPED;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

/// Mirrors Go's `node/internal/config/lock_windows.go`: locks 1 byte at 1 GiB
/// so contending readers can inspect JSON metadata at offset 0 without hitting
/// `ERROR_LOCK_VIOLATION`.
const WINDOWS_LOCK_OFFSET: u32 = 0x4000_0000;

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
    job_handle: HANDLE,
    reaped: bool,
    job_cleaned: bool,
}

// SAFETY: Win32 Job Object HANDLEs can be used/closed safely from any thread when
// synchronized by external `&mut self` / Mutex ownership.
unsafe impl Send for ManagedProcess {}

impl ManagedProcess {
    /// Spawns `cmd` with `CREATE_NO_WINDOW` and binds it to an anonymous Win32
    /// Job Object configured with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` so the
    /// entire child process tree is killed by the OS kernel even on crashes.
    pub fn spawn(cmd: &mut Command) -> Result<Self, String> {
        cmd.creation_flags(CREATE_NO_WINDOW);

        // SAFETY: Win32 API calls with valid pointers and null security attributes.
        let job_handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if job_handle.is_null() {
            return Err(format!(
                "创建 Windows Job Object 失败 (err={})",
                unsafe { GetLastError() }
            ));
        }

        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

        let ok = unsafe {
            SetInformationJobObject(
                job_handle,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            unsafe {
                CloseHandle(job_handle);
            }
            return Err(format!("配置 Windows Job Object 失败 (err={err})"));
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                unsafe {
                    CloseHandle(job_handle);
                }
                return Err(format!("启动 sidecar 进程失败: {e}"));
            }
        };

        let assigned = unsafe { AssignProcessToJobObject(job_handle, child.as_raw_handle()) };
        if assigned == 0 {
            let err = unsafe { GetLastError() };
            let _ = child.kill();
            let _ = child.wait();
            unsafe {
                CloseHandle(job_handle);
            }
            return Err(format!("绑定进程到 Windows Job Object 失败 (err={err})"));
        }

        Ok(Self {
            child,
            job_handle,
            reaped: false,
            job_cleaned: false,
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
            self.reaped = true;
            // Leader exited; terminate job to sweep any lingering child processes.
            self.terminate_and_close_job();
        }
        Ok(status)
    }

    /// Terminates the entire Win32 Job Object (including all descendants) and waits
    /// up to `timeout` for the process handle to exit cleanly.
    pub fn stop_gracefully(&mut self, timeout: Duration) {
        self.terminate_and_close_job();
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
            if !self.reaped {
                let _ = self.child.kill();
                let _ = self.child.wait();
                self.reaped = true;
            }
        }
    }

    fn terminate_and_close_job(&mut self) {
        if !self.job_cleaned && !self.job_handle.is_null() {
            unsafe {
                let _ = TerminateJobObject(self.job_handle, 0);
                let _ = CloseHandle(self.job_handle);
            }
            self.job_handle = std::ptr::null_mut();
            self.job_cleaned = true;
        }
    }
}

impl Drop for ManagedProcess {
    fn drop(&mut self) {
        if !self.reaped || !self.job_cleaned {
            self.stop_gracefully(Duration::from_secs(2));
        }
    }
}

/// Non-destructive probe of `<base_dir>/node.lock` mirroring Go's `lock_windows.go`.
pub fn probe_instance_lock(base_dir: &Path) -> Option<LockHolder> {
    let lock_path = base_dir.join("node.lock");
    if !lock_path.exists() {
        return None;
    }
    let file = match OpenOptions::new().read(true).write(true).open(&lock_path) {
        Ok(f) => f,
        Err(err) => {
            let code = err.raw_os_error().map(|c| c as u32).unwrap_or_default();
            if code == ERROR_SHARING_VIOLATION || code == ERROR_LOCK_VIOLATION {
                return Some(read_lock_meta(&lock_path).unwrap_or_else(unknown_holder));
            }
            return None;
        }
    };
    let handle = file.as_raw_handle();

    let mut overlapped: OVERLAPPED = unsafe { std::mem::zeroed() };
    overlapped.Anonymous.Anonymous.Offset = WINDOWS_LOCK_OFFSET;

    let locked = unsafe {
        LockFileEx(
            handle,
            LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,
            0,
            1,
            0,
            &mut overlapped,
        )
    };
    if locked != 0 {
        unsafe {
            let _ = UnlockFileEx(handle, 0, 1, 0, &mut overlapped);
        }
        return None;
    }

    let err = unsafe { GetLastError() };
    if err == ERROR_LOCK_VIOLATION || err == ERROR_SHARING_VIOLATION {
        return Some(read_lock_meta(&lock_path).unwrap_or_else(unknown_holder));
    }
    None
}

fn unknown_holder() -> LockHolder {
    LockHolder {
        pid: 0,
        command: "unknown".to_string(),
        host_id: String::new(),
        started_at: 0,
    }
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

/// Per-`MUSEDESK_HOME` exclusive lock (`<base_dir>/desktop.lock`) for isolated
/// home overrides on Windows.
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
            .open(&lock_path)
            .map_err(|e| format!("打开桌面实例锁失败: {e}"))?;
        let mut overlapped: OVERLAPPED = unsafe { std::mem::zeroed() };
        overlapped.Anonymous.Anonymous.Offset = WINDOWS_LOCK_OFFSET;
        let locked = unsafe {
            LockFileEx(
                file.as_raw_handle(),
                LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,
                0,
                1,
                0,
                &mut overlapped,
            )
        };
        if locked == 0 {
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
        let mut overlapped: OVERLAPPED = unsafe { std::mem::zeroed() };
        overlapped.Anonymous.Anonymous.Offset = WINDOWS_LOCK_OFFSET;
        unsafe {
            let _ = UnlockFileEx(self.file.as_raw_handle(), 0, 1, 0, &mut overlapped);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::process::Stdio;
    use tempfile::tempdir;

    #[test]
    fn probes_windows_1gib_offset_lock_and_reads_metadata() {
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

        let meta = format!(
            r#"{{"pid":{},"command":"start","hostId":"win_host","startedAt":1700000000000}}"#,
            std::process::id()
        );
        f.write_all(meta.as_bytes()).unwrap();
        f.flush().unwrap();

        let mut overlapped: OVERLAPPED = unsafe { std::mem::zeroed() };
        overlapped.Anonymous.Anonymous.Offset = WINDOWS_LOCK_OFFSET;
        let locked = unsafe {
            LockFileEx(
                f.as_raw_handle(),
                LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,
                0,
                1,
                0,
                &mut overlapped,
            )
        };
        assert_ne!(locked, 0, "LockFileEx should acquire lock");

        let detected = probe_instance_lock(dir.path()).expect("should detect active Windows lock");
        assert_eq!(detected.pid, std::process::id());
        assert_eq!(detected.host_id, "win_host");

        unsafe {
            let _ = UnlockFileEx(f.as_raw_handle(), 0, 1, 0, &mut overlapped);
        }
        drop(f);
        assert!(probe_instance_lock(dir.path()).is_none());
    }

    #[test]
    fn terminates_managed_process_via_job_object() {
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "ping -n 30 127.0.0.1 >nul"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let mut proc = ManagedProcess::spawn(&mut cmd).expect("spawn under Job Object");
        assert!(proc.try_wait().unwrap().is_none());
        proc.stop_gracefully(Duration::from_secs(2));
        assert!(proc.reaped);
        assert!(proc.job_cleaned);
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
