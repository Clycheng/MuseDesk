use tauri::Url;

use crate::window_state::{
    is_allowed_workbench_navigation, validate_restore_bounds, MonitorWorkArea, WindowBounds,
    MAX_MAIN_HEIGHT, MAX_MAIN_WIDTH, MIN_MAIN_HEIGHT, MIN_MAIN_WIDTH,
};

fn primary_monitor() -> MonitorWorkArea {
    MonitorWorkArea {
        x: 0,
        y: 25,
        width: 1728,
        height: 1092,
    }
}

#[test]
fn restores_valid_bounds_and_preserves_maximized_flag() {
    let saved = WindowBounds {
        x: 120,
        y: 80,
        width: 1360,
        height: 860,
        maximized: true,
    };
    let restored = validate_restore_bounds(&saved, &[primary_monitor()]).unwrap();
    assert_eq!(restored, saved);
}

#[test]
fn clamps_undersized_and_oversized_dimensions_safely() {
    let tiny = WindowBounds {
        x: 100,
        y: 100,
        width: 300,
        height: 200,
        maximized: false,
    };
    let restored_tiny = validate_restore_bounds(&tiny, &[primary_monitor()]).unwrap();
    assert_eq!(restored_tiny.width, MIN_MAIN_WIDTH);
    assert_eq!(restored_tiny.height, MIN_MAIN_HEIGHT);

    let huge_monitor = MonitorWorkArea {
        x: 0,
        y: 0,
        width: 5120,
        height: 2880,
    };
    let huge = WindowBounds {
        x: 50,
        y: 50,
        width: 9999,
        height: 4000,
        maximized: false,
    };
    let restored_huge = validate_restore_bounds(&huge, &[huge_monitor]).unwrap();
    assert_eq!(restored_huge.width, MAX_MAIN_WIDTH);
    assert_eq!(restored_huge.height, MAX_MAIN_HEIGHT);
}

#[test]
fn falls_back_to_center_when_external_monitor_is_unplugged() {
    let left_external = MonitorWorkArea {
        x: -1920,
        y: 0,
        width: 1920,
        height: 1080,
    };
    let on_left = WindowBounds {
        x: -1600,
        y: 100,
        width: 1280,
        height: 820,
        maximized: false,
    };
    // Present while external display is attached.
    assert!(validate_restore_bounds(&on_left, &[left_external, primary_monitor()]).is_some());
    // Unplugged -> off-screen negative X must return None for safe `.center()`.
    assert!(validate_restore_bounds(&on_left, &[primary_monitor()]).is_none());

    // Off-screen far right or titlebar stuck above menu bar -> None.
    let far_right = WindowBounds {
        x: 2400,
        y: 100,
        width: 1280,
        height: 820,
        maximized: false,
    };
    assert!(validate_restore_bounds(&far_right, &[primary_monitor()]).is_none());

    let above_menubar = WindowBounds {
        x: 100,
        y: -40,
        width: 1280,
        height: 820,
        maximized: false,
    };
    assert!(validate_restore_bounds(&above_menubar, &[primary_monitor()]).is_none());
    assert!(validate_restore_bounds(&on_left, &[]).is_none());
}

#[test]
fn workbench_navigation_allows_about_srcdoc_and_same_origin_blob_only() {
    let server = "https://musedesk.cc";

    // Core allowed cases: initial blank doc, sandboxed HTML preview iframe, same-origin pages, same-origin blob previews.
    for allowed in [
        "about:blank",
        "about:srcdoc",
        "https://musedesk.cc/app",
        "https://musedesk.cc/app/chat/123",
        "blob:https://musedesk.cc/12345678-1234-1234-1234-1234567890ab",
    ] {
        let u = Url::parse(allowed).expect("valid url");
        assert!(
            is_allowed_workbench_navigation(&u, server),
            "expected {allowed} to be allowed in workbench window"
        );
    }

    // Rejected cases: external origins, cross-origin blobs, file/data/javascript schemes.
    for blocked in [
        "https://evil.example/phish",
        "http://musedesk.cc/app",
        "blob:https://evil.example/12345678-1234-1234-1234-1234567890ab",
        "blob:null/12345678-1234-1234-1234-1234567890ab",
        "data:text/html,<script>alert(1)</script>",
        "file:///etc/passwd",
        "javascript:alert(1)",
    ] {
        let u = Url::parse(blocked).expect("valid url");
        assert!(
            !is_allowed_workbench_navigation(&u, server),
            "expected {blocked} to be blocked in workbench window"
        );
    }
}
