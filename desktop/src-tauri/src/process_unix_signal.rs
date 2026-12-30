use std::sync::atomic::{AtomicI32, Ordering};
use std::thread;

static SIGNAL_PIPE_WRITE_FD: AtomicI32 = AtomicI32::new(-1);

/// Async-signal-safe POSIX signal handler: ONLY writes 1 byte to the non-blocking
/// self-pipe. Never allocates, locks, logs, or calls non-signal-safe APIs.
extern "C" fn handle_termination_signal(sig: libc::c_int) {
    let fd = SIGNAL_PIPE_WRITE_FD.load(Ordering::Relaxed);
    if fd >= 0 {
        let byte = (sig & 0xff) as u8;
        // SAFETY: `write(2)` is guaranteed async-signal-safe by POSIX.1-2008.
        unsafe {
            let _ = libc::write(fd, (&byte as *const u8).cast::<libc::c_void>(), 1);
        }
    }
}

/// Registers POSIX `SIGTERM` and `SIGINT` handlers backed by an async-signal-safe
/// self-pipe (`FD_CLOEXEC` + non-blocking write end). When an external `kill -TERM`
/// or `SIGINT` arrives, a dedicated background thread wakes up and invokes `on_terminate`
/// so the desktop shell can gracefully clean up its sidecar process group before exiting.
pub fn install_termination_watcher(
    on_terminate: impl FnOnce(i32) + Send + 'static,
) -> Result<(), String> {
    let mut fds = [0 as libc::c_int; 2];
    // SAFETY: `fds` is a valid 2-element array for `pipe(2)`.
    if unsafe { libc::pipe(fds.as_mut_ptr()) } != 0 {
        return Err(format!(
            "创建信号监听管道失败: {}",
            std::io::Error::last_os_error()
        ));
    }
    let read_fd = fds[0];
    let write_fd = fds[1];

    // Ensure neither pipe endpoint leaks into spawned sidecar children.
    set_cloexec(read_fd);
    set_cloexec(write_fd);
    set_nonblocking(write_fd);

    if SIGNAL_PIPE_WRITE_FD
        .compare_exchange(-1, write_fd, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        unsafe {
            let _ = libc::close(read_fd);
            let _ = libc::close(write_fd);
        }
        return Ok(());
    }

    if let Err(err) = register_signal(libc::SIGTERM).and_then(|()| register_signal(libc::SIGINT)) {
        SIGNAL_PIPE_WRITE_FD.store(-1, Ordering::SeqCst);
        unsafe {
            let _ = libc::close(read_fd);
            let _ = libc::close(write_fd);
        }
        return Err(err);
    }

    thread::Builder::new()
        .name("musedesk-sig-watcher".to_string())
        .spawn(move || {
            let mut byte = 0u8;
            loop {
                // SAFETY: `read_fd` is owned exclusively by this watcher thread.
                let n = unsafe {
                    libc::read(read_fd, (&mut byte as *mut u8).cast::<libc::c_void>(), 1)
                };
                if n > 0 {
                    unsafe {
                        let _ = libc::close(read_fd);
                    }
                    on_terminate(i32::from(byte));
                    return;
                }
                if n == 0 {
                    unsafe {
                        let _ = libc::close(read_fd);
                    }
                    return;
                }
                let err = std::io::Error::last_os_error();
                if err.raw_os_error() != Some(libc::EINTR) {
                    unsafe {
                        let _ = libc::close(read_fd);
                    }
                    return;
                }
            }
        })
        .map_err(|e| format!("启动信号监听线程失败: {e}"))?;

    Ok(())
}

fn register_signal(sig: libc::c_int) -> Result<(), String> {
    // SAFETY: `sigaction` struct is zero-initialized and populated with a valid C handler.
    unsafe {
        let mut action: libc::sigaction = std::mem::zeroed();
        action.sa_sigaction = handle_termination_signal as *const () as usize;
        action.sa_flags = libc::SA_RESTART;
        libc::sigemptyset(&mut action.sa_mask);
        if libc::sigaction(sig, &action, std::ptr::null_mut()) != 0 {
            return Err(format!(
                "注册信号 {sig} 处理器失败: {}",
                std::io::Error::last_os_error()
            ));
        }
    }
    Ok(())
}

fn set_cloexec(fd: libc::c_int) {
    unsafe {
        let flags = libc::fcntl(fd, libc::F_GETFD);
        if flags >= 0 {
            let _ = libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
        }
    }
}

fn set_nonblocking(fd: libc::c_int) {
    unsafe {
        let flags = libc::fcntl(fd, libc::F_GETFL);
        if flags >= 0 {
            let _ = libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK);
        }
    }
}
