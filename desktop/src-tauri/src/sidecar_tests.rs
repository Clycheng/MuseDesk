use crate::config;
use crate::sidecar::SidecarManager;
use crate::sidecar_state::NodeStatusKind;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::io::AsRawFd;
use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};
use tempfile::tempdir;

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

fn wait_until_log_contains(mgr: &SidecarManager, needle: &str, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if mgr.logs().iter().any(|l| l.line.contains(needle)) {
            return true;
        }
        thread::sleep(Duration::from_millis(25));
    }
    mgr.logs().iter().any(|l| l.line.contains(needle))
}

fn write_binding(dir: &Path) {
    fs::write(
        dir.join("node.json"),
        r#"{"serverUrl":"https://musedesk.cc","hostId":"h1","deviceToken":"tok","hostName":"TestMac"}"#,
    )
    .unwrap();
}

#[test]
fn enters_external_running_and_refuses_to_kill_external_holder() {
    let dir = tempdir().unwrap();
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
    writeln!(
        f,
        r#"{{"pid":{},"command":"start","hostId":"ext_host","startedAt":1700000000000}}"#,
        std::process::id()
    )
    .unwrap();
    f.flush().unwrap();

    let mgr = SidecarManager::new(
        dir.path().to_path_buf(),
        config::DEFAULT_SERVER_URL.to_string(),
    );
    let snap = mgr.start().unwrap();
    assert_eq!(snap.status, NodeStatusKind::ExternalRunning);
    assert_eq!(snap.external_pid, Some(std::process::id()));
    assert!(snap.pid.is_none());
    assert!(mgr.stop().is_err());

    mgr.shutdown();
    let _ = unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_UN) };
    drop(f);
}

#[test]
fn spawns_captures_logs_and_stops_cleanly_without_orphans() {
    let dir = tempdir().unwrap();
    write_binding(dir.path());

    let fake_bin = dir.path().join("fake-sidecar.sh");
    let grandchild_file = dir.path().join("child.pid");
    fs::write(
        &fake_bin,
        format!(
            "#!/bin/sh\necho \"sidecar started home=$MUSEDESK_HOME\"\nsleep 60 &\necho $! > \"{}\"\nwait\n",
            grandchild_file.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&fake_bin, fs::Permissions::from_mode(0o755)).unwrap();

    let mgr = SidecarManager::with_sidecar_override(
        dir.path().to_path_buf(),
        config::DEFAULT_SERVER_URL.to_string(),
        fake_bin,
    );
    let snap = mgr.start().unwrap();
    assert_eq!(snap.status, NodeStatusKind::Running);
    assert!(snap.pid.is_some());

    let gpid = wait_for_pid_file(&grandchild_file, Duration::from_secs(4));
    assert!(wait_until_log_contains(&mgr, "sidecar started home=", Duration::from_secs(2)));

    mgr.shutdown();
    assert!(
        wait_until_pid_dead(gpid, Duration::from_secs(2)),
        "grandchild {gpid} must be terminated on shutdown"
    );
}

#[test]
fn start_failure_rolls_back_from_starting_to_crashed() {
    let dir = tempdir().unwrap();
    write_binding(dir.path());

    let missing_bin = dir.path().join("does-not-exist-sidecar");
    let mgr = SidecarManager::with_sidecar_override(
        dir.path().to_path_buf(),
        config::DEFAULT_SERVER_URL.to_string(),
        missing_bin,
    );

    let err = mgr.start().unwrap_err();
    assert!(!err.is_empty());
    let snap = mgr.snapshot();
    assert_eq!(snap.status, NodeStatusKind::Crashed);
    assert!(snap.last_error.is_some());
}

#[test]
fn rejects_concurrent_control_ops_while_pairing_is_in_progress() {
    let dir = tempdir().unwrap();
    let fake_bin = dir.path().join("slow-pair.sh");
    let marker = dir.path().join("pair-started");
    fs::write(
        &fake_bin,
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"pair\" ]; then\n  touch \"{}\"\n  sleep 0.6\n  cat > \"$MUSEDESK_HOME/node.json\" <<'JSON'\n{{\"serverUrl\":\"https://musedesk.cc\",\"hostId\":\"h_conc\",\"deviceToken\":\"tok\",\"hostName\":\"SlowMac\"}}\nJSON\n  exit 0\nfi\nsleep 60\n",
            marker.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&fake_bin, fs::Permissions::from_mode(0o755)).unwrap();

    let mgr = SidecarManager::with_sidecar_override(
        dir.path().to_path_buf(),
        config::DEFAULT_SERVER_URL.to_string(),
        fake_bin,
    );
    let mgr_clone = std::sync::Arc::clone(&mgr);
    let handle = thread::spawn(move || {
        mgr_clone.pair("https://musedesk.cc", "ABCD1234", Some("SlowMac"), false)
    });

    let deadline = Instant::now() + Duration::from_secs(4);
    while !marker.exists() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(20));
    }
    assert!(marker.exists(), "pair command should have started");

    assert!(mgr.start().is_err());
    assert!(mgr.stop().is_err());
    assert!(mgr.restart().is_err());

    let snap = handle.join().unwrap().unwrap();
    assert_eq!(snap.status, NodeStatusKind::Running);
    assert_eq!(snap.host_id.as_deref(), Some("h_conc"));
    mgr.shutdown();
}

#[test]
fn already_paired_requires_force_and_failed_repair_restores_running_node() {
    let dir = tempdir().unwrap();
    write_binding(dir.path());

    let fake_bin = dir.path().join("strict-pair.sh");
    fs::write(
        &fake_bin,
        r#"#!/bin/sh
if [ "$1" = "pair" ]; then
  echo "line1: cross-account blocked (HTTP 409)" >&2
  echo "line2: run musedesk-node unbind first" >&2
  exit 1
fi
echo "daemon alive"
sleep 60
"#,
    )
    .unwrap();
    fs::set_permissions(&fake_bin, fs::Permissions::from_mode(0o755)).unwrap();

    let mgr = SidecarManager::with_sidecar_override(
        dir.path().to_path_buf(),
        config::DEFAULT_SERVER_URL.to_string(),
        fake_bin,
    );
    let running = mgr.start().unwrap();
    assert_eq!(running.status, NodeStatusKind::Running);
    let orig_pid = running.pid.unwrap();

    // Without force=true, must refuse WITHOUT stopping the running daemon.
    let err_no_force = mgr
        .pair("https://musedesk.cc", "ABCD1234", None, false)
        .unwrap_err();
    assert!(err_no_force.contains("同账号重新配对"));
    assert_eq!(mgr.snapshot().pid, Some(orig_pid));

    // With force=true, CLI fails with multi-line stderr -> full lines returned AND daemon restored.
    let err_failed = mgr
        .pair("https://musedesk.cc", "ABCD1234", None, true)
        .unwrap_err();
    assert!(err_failed.contains("line1: cross-account blocked"));
    assert!(err_failed.contains("line2: run musedesk-node unbind first"));
    assert_eq!(mgr.snapshot().status, NodeStatusKind::Running);
    assert!(mgr.snapshot().pid.is_some());

    mgr.shutdown();
}

#[test]
fn pairs_using_no_start_and_auto_starts_daemon() {
    let dir = tempdir().unwrap();
    let fake_bin = dir.path().join("fake-pair-node.sh");
    fs::write(
        &fake_bin,
        r#"#!/bin/sh
if [ "$1" = "pair" ]; then
  cat > "$MUSEDESK_HOME/node.json" <<'JSON'
{"serverUrl":"https://musedesk.cc","hostId":"host_paired","deviceToken":"secret_tok","hostName":"PairedMac"}
JSON
  echo "paired ok"
  exit 0
fi
echo "daemon running"
sleep 60
"#,
    )
    .unwrap();
    fs::set_permissions(&fake_bin, fs::Permissions::from_mode(0o755)).unwrap();

    let mgr = SidecarManager::with_sidecar_override(
        dir.path().to_path_buf(),
        config::DEFAULT_SERVER_URL.to_string(),
        fake_bin,
    );
    assert_eq!(mgr.snapshot().status, NodeStatusKind::NotPaired);

    let snap = mgr
        .pair("https://musedesk.cc", "ABCD1234", Some("PairedMac"), false)
        .unwrap();
    assert_eq!(snap.status, NodeStatusKind::Running);
    assert!(snap.paired);
    assert_eq!(snap.host_id.as_deref(), Some("host_paired"));
    assert!(snap.pid.is_some());

    mgr.shutdown();
}

#[test]
fn apply_engine_reload_restarts_managed_and_protects_external() {
    let dir = tempdir().unwrap();
    write_binding(dir.path());

    let fake_bin = dir.path().join("reload-sidecar.sh");
    fs::write(&fake_bin, "#!/bin/sh\nsleep 60\n").unwrap();
    fs::set_permissions(&fake_bin, fs::Permissions::from_mode(0o755)).unwrap();

    let mgr = SidecarManager::with_sidecar_override(
        dir.path().to_path_buf(),
        config::DEFAULT_SERVER_URL.to_string(),
        fake_bin,
    );

    // Stopped -> not_running.
    let (action_stopped, _) = crate::commands::apply_engine_reload(&mgr);
    assert_eq!(action_stopped, "not_running");

    // Running -> restarted with a brand new PID.
    let first_pid = mgr.start().unwrap().pid.unwrap();
    let (action_running, _) = crate::commands::apply_engine_reload(&mgr);
    assert_eq!(action_running, "restarted");
    let second_pid = mgr.snapshot().pid.unwrap();
    assert_ne!(first_pid, second_pid);
    mgr.shutdown();

    // ExternalRunning -> external_restart_required (never kills external holder).
    let ext_dir = tempdir().unwrap();
    let lock_path = ext_dir.path().join("node.lock");
    let mut f = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(true)
        .open(&lock_path)
        .unwrap();
    assert_eq!(
        unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    writeln!(
        f,
        r#"{{"pid":{},"command":"start","hostId":"ext","startedAt":1700000000000}}"#,
        std::process::id()
    )
    .unwrap();
    f.flush().unwrap();

    let ext_mgr = SidecarManager::new(
        ext_dir.path().to_path_buf(),
        config::DEFAULT_SERVER_URL.to_string(),
    );
    assert_eq!(ext_mgr.start().unwrap().status, NodeStatusKind::ExternalRunning);
    let (action_ext, _) = crate::commands::apply_engine_reload(&ext_mgr);
    assert_eq!(action_ext, "external_restart_required");

    ext_mgr.shutdown();
    let _ = unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_UN) };
}
