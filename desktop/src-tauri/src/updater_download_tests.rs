use crate::updater_download::{
    download_reader_to_verified_file, download_verified_update, encode_hex,
    extract_safe_installer_filename, normalize_sha256,
};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Cursor;
use std::sync::atomic::AtomicBool;
use tempfile::tempdir;

fn sha256_of(data: &[u8]) -> String {
    encode_hex(&Sha256::digest(data))
}

#[test]
fn rejects_non_whitelisted_urls_and_invalid_filenames() {
    let dir = tempdir().unwrap();
    let cancel = AtomicBool::new(false);
    let valid_hash = sha256_of(b"ok");
    for bad_url in [
        "https://evil.example.com/MuseDesk.dmg",
        "https://github.com/Clycheng/MuseDesk/../../attacker/repo/releases/download/v1/bad.dmg",
        "https://github.com/Clycheng/MuseDesk/releases/download/v1/script.sh",
        "http://github.com/Clycheng/MuseDesk/releases/download/v1/MuseDesk.dmg",
    ] {
        assert!(
            download_verified_update(bad_url, &valid_hash, dir.path(), "0.6.52", &cancel, |_| {})
                .is_err(),
            "must reject {bad_url}"
        );
    }
    assert!(normalize_sha256("not-a-sha256").is_err());
    assert_eq!(
        extract_safe_installer_filename(
            "https://github.com/Clycheng/MuseDesk/releases/download/desktop-v0.6.52/MuseDesk-0.6.52-macos-arm64.dmg"
        )
        .unwrap(),
        "MuseDesk-0.6.52-macos-arm64.dmg"
    );
}

#[test]
fn verifies_matching_sha256_and_renames_atomically() {
    let dir = tempdir().unwrap();
    let payload = b"musedesk-installer-payload-bytes";
    let expected = sha256_of(payload);
    let cancel = AtomicBool::new(false);
    let mut events = Vec::new();

    let res = download_reader_to_verified_file(
        Cursor::new(payload.as_slice()),
        Some(payload.len() as u64),
        dir.path(),
        "MuseDesk-0.6.52-macos-arm64.dmg",
        &expected,
        &cancel,
        1024,
        |ev| events.push(ev.status),
    )
    .unwrap();

    assert!(res.verified);
    assert_eq!(res.sha256, expected);
    assert_eq!(res.size_bytes, payload.len() as u64);
    assert_eq!(fs::read(&res.file_path).unwrap(), payload);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    assert!(events.contains(&"started".to_string()));
    assert!(events.contains(&"verifying".to_string()));
    assert_eq!(events.last().map(String::as_str), Some("verified"));
}

#[test]
fn deletes_part_file_on_sha256_mismatch_or_size_limit_or_cancel() {
    let dir = tempdir().unwrap();
    let cancel = AtomicBool::new(false);
    let wrong_hash = sha256_of(b"different-content");

    // 1. Mismatch must remove `.part` and never create final file.
    let err = download_reader_to_verified_file(
        Cursor::new(b"tampered-installer".as_slice()),
        Some(18),
        dir.path(),
        "MuseDesk-bad.dmg",
        &wrong_hash,
        &cancel,
        1024,
        |_| {},
    )
    .unwrap_err();
    assert!(err.contains("SHA256"));
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);

    // 2. Exceeding max_bytes aborts and cleans up `.part`.
    let big = vec![0x42u8; 2048];
    let err = download_reader_to_verified_file(
        Cursor::new(big.as_slice()),
        None,
        dir.path(),
        "MuseDesk-big.dmg",
        &sha256_of(&big),
        &cancel,
        512,
        |_| {},
    )
    .unwrap_err();
    assert!(err.contains("上限"));
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);

    // 3. Cancellation removes `.part` cleanly.
    let cancelled = AtomicBool::new(true);
    let err = download_reader_to_verified_file(
        Cursor::new(b"any".as_slice()),
        Some(3),
        dir.path(),
        "MuseDesk-cancel.dmg",
        &sha256_of(b"any"),
        &cancelled,
        1024,
        |_| {},
    )
    .unwrap_err();
    assert!(err.contains("取消"));
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}
