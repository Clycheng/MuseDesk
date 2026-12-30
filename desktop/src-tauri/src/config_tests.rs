use crate::config::*;
use std::fs;
use tempfile::tempdir;
use url::Url;

#[test]
fn validates_allowed_server_urls() {
    for (input, expected) in [
        ("https://musedesk.cc", "https://musedesk.cc"),
        ("https://MuseDesk.CC/app/chat?x=1", "https://musedesk.cc"),
        (
            "https://relay.example.com:8443/",
            "https://relay.example.com:8443",
        ),
        ("http://127.0.0.1:8787", "http://127.0.0.1:8787"),
        ("http://localhost:3000/app", "http://localhost:3000"),
        ("http://[::1]:8787", "http://[::1]:8787"),
    ] {
        assert_eq!(validate_server_url(input).unwrap(), expected);
    }
}

#[test]
fn rejects_unsafe_server_urls() {
    for bad in [
        "",
        "   ",
        "http://musedesk.cc",
        "http://192.168.1.10:8787",
        "javascript:alert(1)",
        "file:///etc/passwd",
        "data:text/html,<h1>hi</h1>",
        "https://user:secret@musedesk.cc",
        "https://user@musedesk.cc",
    ] {
        assert!(validate_server_url(bad).is_err(), "expected reject for {bad}");
    }
}

#[test]
fn checks_same_origin_and_external_urls() {
    let same = Url::parse("https://musedesk.cc/app/spaces").unwrap();
    let diff_host = Url::parse("https://github.com/Clycheng/MuseDesk").unwrap();
    let diff_scheme = Url::parse("http://musedesk.cc/app").unwrap();
    let js = Url::parse("javascript:void(0)").unwrap();

    assert!(is_same_origin(&same, "https://musedesk.cc"));
    assert!(!is_same_origin(&diff_host, "https://musedesk.cc"));
    assert!(!is_same_origin(&diff_scheme, "https://musedesk.cc"));
    assert!(is_safe_external_url(&diff_host));
    assert!(!is_safe_external_url(&js));
}

#[test]
fn resolves_home_priority_and_persists_config() {
    let root = tempdir().unwrap();
    let cli_home = root.path().join("cli-home");
    let desktop_home = root.path().join("desktop-home");
    let node_home = root.path().join("node-home");

    let cli_str = cli_home.to_string_lossy().to_string();
    let desktop_str = desktop_home.to_string_lossy().to_string();
    let node_str = node_home.to_string_lossy().to_string();

    let args = vec!["musedesk".to_string(), format!("--musedesk-home={cli_str}")];
    assert_eq!(parse_cli_home_arg(&args).as_deref(), Some(cli_str.as_str()));

    let detail = resolve_musedesk_home_detail(
        Some(cli_str.as_str()),
        Some(desktop_str.as_str()),
        Some(node_str.as_str()),
    )
    .unwrap();
    assert_eq!(detail.path, cli_home);
    assert!(detail.is_isolated_override);

    let default_detail = resolve_musedesk_home_detail(None, None, None).unwrap();
    assert!(!default_detail.is_isolated_override);

    let saved = save_desktop_config(
        root.path(),
        &DesktopConfig {
            server_url: "https://relay.example.com/app".to_string(),
            auto_open_workbench: true,
            ..DesktopConfig::default()
        },
    )
    .unwrap();
    assert_eq!(saved.server_url, "https://relay.example.com");
    assert_eq!(load_desktop_config(root.path()), saved);
}

#[test]
fn reads_node_binding_only_when_complete() {
    let dir = tempdir().unwrap();
    assert!(read_node_binding(dir.path()).is_none());

    fs::write(
        dir.path().join("node.json"),
        r#"{"serverUrl":"https://musedesk.cc","hostId":"h1","deviceToken":""}"#,
    )
    .unwrap();
    assert!(read_node_binding(dir.path()).is_none());

    fs::write(
        dir.path().join("node.json"),
        r#"{"serverUrl":"https://musedesk.cc","hostId":"h1","deviceToken":"tok","hostName":"Mac","defaultWorkspace":"/tmp"}"#,
    )
    .unwrap();
    let info = read_node_binding(dir.path()).unwrap();
    assert_eq!(info.host_id, "h1");
    assert_eq!(info.host_name, "Mac");
}

#[test]
fn defaults_and_persists_notifications_enabled_flag() {
    let dir = tempdir().unwrap();
    fs::write(
        dir.path().join("desktop.json"),
        r#"{"serverUrl":"https://musedesk.cc","autoOpenWorkbench":true}"#,
    )
    .unwrap();
    let legacy = load_desktop_config(dir.path());
    assert!(legacy.notifications_enabled);

    let updated = update_desktop_config(dir.path(), |cfg| {
        cfg.notifications_enabled = false;
        cfg.theme_mode = "dark".to_string();
        cfg.global_shortcut_enabled = false;
        cfg.main_window_bounds = Some(crate::window_state::WindowBounds {
            x: 120,
            y: 90,
            width: 1300,
            height: 850,
            maximized: true,
        });
    })
    .unwrap();
    assert!(!updated.notifications_enabled);
    assert_eq!(updated.theme_mode, "dark");
    assert!(!updated.global_shortcut_enabled);
    let reloaded = load_desktop_config(dir.path());
    assert!(!reloaded.notifications_enabled);
    assert_eq!(reloaded.theme_mode, "dark");
    assert!(!reloaded.global_shortcut_enabled);
    assert_eq!(reloaded.main_window_bounds, updated.main_window_bounds);
}
