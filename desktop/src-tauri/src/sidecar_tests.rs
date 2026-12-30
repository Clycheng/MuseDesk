use crate::config;
use crate::sidecar::SidecarManager;
use crate::sidecar_state::NodeStatusKind;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::io::AsRawFd;
use std::thread;
use std::time::Duration;
use tempfile::tempdir;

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

    // Stop must refuse to kill external holder.
    assert!(mgr.stop().is_err());

    // Clean shutdown must leave our test process untouched.
    mgr.shutdown();
    drop(f);
}

#[test]
fn spawns_captures_logs_and_stops_cleanly_without_orphans() {
    let dir = tempdir().unwrap();
    fs::write(
        dir.path().join("node.json"),
        r#"{"serverUrl":"https://musedesk.cc","hostId":"h1","deviceToken":"tok","hostName":"TestMac"}"#,
    )
    .unwrap();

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

    let mut gpid: Option<i32> = None;
    for _ in 0..40 {
        if let Ok(raw) = fs::read_to_string(&grandchild_file) {
            if let Ok(pid) = raw.trim().parse::<i32>() {
                gpid = Some(pid);
                break;
            }
        }
        thread::sleep(Duration::from_millis(25));
    }
    let gpid = gpid.expect("fake sidecar should write grandchild pid");

    thread::sleep(Duration::from_millis(100));
    let logs = mgr.logs();
    assert!(logs.iter().any(|l| l.line.contains("sidecar started home=")));

    mgr.shutdown();
    thread::sleep(Duration::from_millis(100));
    let alive = unsafe { libc::kill(gpid, 0) == 0 };
    assert!(!alive, "grandchild {gpid} must be terminated on shutdown");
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
        .pair("https://musedesk.cc", "ABCD1234", Some("PairedMac"))
        .unwrap();
    assert_eq!(snap.status, NodeStatusKind::Running);
    assert!(snap.paired);
    assert_eq!(snap.host_id.as_deref(), Some("host_paired"));
    assert!(snap.pid.is_some());

    mgr.shutdown();
}
