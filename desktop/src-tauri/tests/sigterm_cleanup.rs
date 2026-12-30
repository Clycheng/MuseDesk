#![cfg(unix)]

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use tempfile::tempdir;

const HELPER_ENV: &str = "MUSEDESK_SIGTERM_HELPER_HOME";

fn wait_for_pid_file(path: &Path, timeout: Duration) -> i32 {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(raw) = fs::read_to_string(path) {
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
        if unsafe { libc::kill(pid, 0) != 0 } {
            return true;
        }
        thread::sleep(Duration::from_millis(25));
    }
    unsafe { libc::kill(pid, 0) != 0 }
}

/// Real external `kill -TERM` integration test for AC-5:
/// Spawns this test binary in helper mode, installs the POSIX self-pipe SIGTERM watcher,
/// starts a sidecar that spawns a `sleep 60` grandchild, then delivers an external `SIGTERM`
/// and verifies both parent exits cleanly within 6s and the grandchild is dead (0 orphans).
#[test]
fn external_sigterm_exits_cleanly_and_leaves_zero_sidecar_orphans() {
    if let Ok(home_str) = std::env::var(HELPER_ENV) {
        run_sigterm_helper(Path::new(&home_str));
        return;
    }

    let dir = tempdir().unwrap();
    let grandchild_pid_file = dir.path().join("grandchild.pid");
    let ready_marker = dir.path().join("helper.ready");
    let exe = std::env::current_exe().unwrap();

    let mut child = Command::new(exe)
        .arg("--exact")
        .arg("external_sigterm_exits_cleanly_and_leaves_zero_sidecar_orphans")
        .arg("--nocapture")
        .env(HELPER_ENV, dir.path())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn helper test process");

    let ready_deadline = Instant::now() + Duration::from_secs(6);
    while !ready_marker.exists() && Instant::now() < ready_deadline {
        thread::sleep(Duration::from_millis(25));
    }
    assert!(ready_marker.exists(), "helper did not become ready in time");
    let gpid = wait_for_pid_file(&grandchild_pid_file, Duration::from_secs(4));

    // Deliver external bare SIGTERM to the helper process.
    let rc = unsafe { libc::kill(child.id() as i32, libc::SIGTERM) };
    assert_eq!(rc, 0, "failed to send SIGTERM to helper");

    let exit_deadline = Instant::now() + Duration::from_secs(6);
    let mut status = None;
    while Instant::now() < exit_deadline {
        if let Some(st) = child.try_wait().unwrap() {
            status = Some(st);
            break;
        }
        thread::sleep(Duration::from_millis(25));
    }
    let st = match status {
        Some(st) => st,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            panic!("helper process must exit within 6s after SIGTERM");
        }
    };
    assert!(
        st.success(),
        "helper process should exit cleanly via self-pipe handler, got {st:?}"
    );
    assert!(
        wait_until_pid_dead(gpid, Duration::from_secs(2)),
        "sidecar grandchild {gpid} must be terminated on external SIGTERM"
    );
}

fn run_sigterm_helper(home: &Path) {
    fs::write(
        home.join("node.json"),
        r#"{"serverUrl":"https://musedesk.cc","hostId":"h_sig","deviceToken":"tok","hostName":"SigMac"}"#,
    )
    .unwrap();

    let fake_bin = home.join("fake-sidecar.sh");
    let grandchild_pid_file = home.join("grandchild.pid");
    fs::write(
        &fake_bin,
        format!(
            "#!/bin/sh\nsleep 60 &\necho $! > \"{}\"\nwait\n",
            grandchild_pid_file.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&fake_bin, fs::Permissions::from_mode(0o755)).unwrap();

    std::env::set_var("MUSEDESK_SIDECAR_BIN", &fake_bin);
    let mgr = musedesk_desktop_lib::new_sidecar_for_integration(home.to_path_buf());
    mgr.start().expect("start fake sidecar");

    let mgr_for_sig = Arc::clone(&mgr);
    musedesk_desktop_lib::install_unix_termination_watcher(move |_sig| {
        mgr_for_sig.shutdown();
        std::process::exit(0);
    })
    .expect("install termination watcher");

    fs::write(home.join("helper.ready"), b"ok").unwrap();
    // Wait until external SIGTERM triggers cleanup and exit(0).
    thread::sleep(Duration::from_secs(30));
    mgr.shutdown();
    std::process::exit(2);
}
