use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::Read;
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
    terminated: bool,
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

    /// Terminates the entire Win32 Job Object (including all descendants) and waits
    /// up to `timeout` for the process handle to exit cleanly.
    pub fn stop_gracefully(&mut self, timeout: Duration) {
        if !self.terminated {
            if !self.job_handle.is_null() {
                unsafe {
                    let _ = TerminateJobObject(self.job_handle, 0);
                }
            }
            let deadline = Instant::now() + timeout;
            while Instant::now() < deadline {
                match self.child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) => thread::sleep(Duration::from_millis(50)),
                    Err(_) => break,
                }
            }
            let _ = self.child.kill();
            let _ = self.child.wait();
            self.terminated = true;
        }
        self.close_job();
    }

    fn close_job(&mut self) {
        if !self.job_handle.is_null() {
            unsafe {
                let _ = CloseHandle(self.job_handle);
            }
            self.job_handle = std::ptr::null_mut();
        }
    }
}

impl Drop for ManagedProcess {
    fn drop(&mut self) {
        if !self.terminated {
            self.stop_gracefully(Duration::from_secs(2));
        } else {
            self.close_job();
        }
    }
}

/// Non-destructive probe of `<base_dir>/node.lock` mirroring Go's `lock_windows.go`.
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
