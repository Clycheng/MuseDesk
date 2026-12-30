use crate::updater::validate_official_download_url;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

pub const MAX_DOWNLOAD_BYTES: u64 = 128 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const READ_TIMEOUT: Duration = Duration::from_secs(60);
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(120);
const PROGRESS_EMIT_BYTES: u64 = 256 * 1024;
const READ_CHUNK_SIZE: usize = 64 * 1024;
const ALLOWED_EXTENSIONS: [&str; 3] = [".dmg", ".exe", ".msi"];
static PART_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub status: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
    pub file_name: String,
    pub file_path: Option<String>,
    pub sha256: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedUpdateResult {
    pub file_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub verified: bool,
}

pub fn default_updates_dir() -> PathBuf {
    std::env::temp_dir().join("musedesk-updates")
}

/// Validates and normalizes an expected SHA256 hex string (strictly 64 ASCII hex chars).
pub fn normalize_sha256(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.len() != 64 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("更新清单缺少有效的 64 位 SHA256 校验值，已拒绝下载".to_string());
    }
    Ok(trimmed.to_ascii_lowercase())
}

/// Extracts and validates the installer filename from a whitelisted official release URL.
pub fn extract_safe_installer_filename(validated_url: &str) -> Result<String, String> {
    let parsed = url::Url::parse(validated_url).map_err(|_| "更新包下载地址无效".to_string())?;
    let segment = parsed
        .path_segments()
        .and_then(|mut segs| segs.next_back())
        .unwrap_or("")
        .trim();
    if segment.is_empty() || segment.len() > 128 || segment.contains("..") {
        return Err("更新包文件名无效".to_string());
    }
    if !segment
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        || !segment.as_bytes()[0].is_ascii_alphanumeric()
    {
        return Err("更新包文件名包含非法字符".to_string());
    }
    let lower = segment.to_ascii_lowercase();
    if !ALLOWED_EXTENSIONS.iter().any(|ext| lower.ends_with(ext)) {
        return Err("仅允许下载官方 .dmg / .exe / .msi 安装包".to_string());
    }
    Ok(segment.to_string())
}

/// Downloads an installer from an official whitelisted GitHub Release URL with streaming
/// SHA256 verification, 128 MiB hard cap, and cancellation support.
pub fn download_verified_update(
    url: &str,
    expected_sha256: &str,
    target_dir: &Path,
    app_version: &str,
    cancel: &AtomicBool,
    on_progress: impl FnMut(UpdateDownloadProgress),
) -> Result<DownloadedUpdateResult, String> {
    let safe_url = validate_official_download_url(url)
        .ok_or_else(|| "下载地址不在官方 https://github.com/Clycheng/MuseDesk/releases/download/ 白名单内".to_string())?;
    let expected = normalize_sha256(expected_sha256)?;
    let safe_filename = extract_safe_installer_filename(&safe_url)?;

    if cancel.load(Ordering::SeqCst) {
        return Err("已取消更新包下载".to_string());
    }

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout_read(READ_TIMEOUT)
        .redirects(5)
        .build();
    let resp = agent
        .get(&safe_url)
        .set("User-Agent", &format!("MuseDesk-Desktop/{app_version}"))
        .call()
        .map_err(|e| format!("下载更新包失败（请检查网络或稍后重试）: {e}"))?;

    let total_bytes = resp
        .header("Content-Length")
        .and_then(|v| v.trim().parse::<u64>().ok());

    download_reader_to_verified_file(
        resp.into_reader(),
        total_bytes,
        target_dir,
        &safe_filename,
        &expected,
        cancel,
        MAX_DOWNLOAD_BYTES,
        on_progress,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn download_reader_to_verified_file<R: Read>(
    mut reader: R,
    total_bytes: Option<u64>,
    target_dir: &Path,
    safe_filename: &str,
    expected_sha256: &str,
    cancel: &AtomicBool,
    max_bytes: u64,
    mut on_progress: impl FnMut(UpdateDownloadProgress),
) -> Result<DownloadedUpdateResult, String> {
    let expected = normalize_sha256(expected_sha256)?;
    if let Some(total) = total_bytes {
        if total > max_bytes {
            let err = format!("更新包声明体积 ({total} 字节) 超过安全上限 ({max_bytes} 字节)，已拒绝下载");
            on_progress(progress_event("failed", 0, total_bytes, safe_filename, None, None, Some(err.clone())));
            return Err(err);
        }
    }

    fs::create_dir_all(target_dir).map_err(|e| format!("创建更新下载目录失败: {e}"))?;
    let seq = PART_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let part_path = target_dir.join(format!("{safe_filename}.{}.{seq}.part", std::process::id()));
    let final_path = target_dir.join(safe_filename);

    let mut open_opts = OpenOptions::new();
    open_opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open_opts.mode(0o600);
    }
    let mut file = open_opts
        .open(&part_path)
        .map_err(|e| format!("创建更新包临时文件失败: {e}"))?;

    on_progress(progress_event("started", 0, total_bytes, safe_filename, None, None, None));

    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; READ_CHUNK_SIZE];
    let mut downloaded: u64 = 0;
    let mut last_emit_at = Instant::now();
    let mut last_emit_bytes: u64 = 0;

    loop {
        if cancel.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            let err = "已取消更新包下载".to_string();
            on_progress(progress_event("cancelled", downloaded, total_bytes, safe_filename, None, None, Some(err.clone())));
            return Err(err);
        }

        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&part_path);
                let err = format!("读取更新包数据流失败: {e}");
                on_progress(progress_event("failed", downloaded, total_bytes, safe_filename, None, None, Some(err.clone())));
                return Err(err);
            }
        };

        if cancel.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            let err = "已取消更新包下载".to_string();
            on_progress(progress_event("cancelled", downloaded, total_bytes, safe_filename, None, None, Some(err.clone())));
            return Err(err);
        }

        downloaded = downloaded.saturating_add(n as u64);
        if downloaded > max_bytes {
            drop(file);
            let _ = fs::remove_file(&part_path);
            let err = format!("更新包体积超过安全上限 ({max_bytes} 字节)，已中止并清理临时文件");
            on_progress(progress_event("failed", downloaded, total_bytes, safe_filename, None, None, Some(err.clone())));
            return Err(err);
        }

        if let Err(e) = file.write_all(&buf[..n]) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            let err = format!("写入更新包临时文件失败: {e}");
            on_progress(progress_event("failed", downloaded, total_bytes, safe_filename, None, None, Some(err.clone())));
            return Err(err);
        }
        hasher.update(&buf[..n]);

        if last_emit_at.elapsed() >= PROGRESS_EMIT_INTERVAL
            || downloaded.saturating_sub(last_emit_bytes) >= PROGRESS_EMIT_BYTES
        {
            on_progress(progress_event("downloading", downloaded, total_bytes, safe_filename, None, None, None));
            last_emit_at = Instant::now();
            last_emit_bytes = downloaded;
        }
    }

    on_progress(progress_event("verifying", downloaded, total_bytes.or(Some(downloaded)), safe_filename, None, None, None));

    let actual_hex = encode_hex(&hasher.finalize());
    if !constant_time_eq(actual_hex.as_bytes(), expected.as_bytes()) {
        drop(file);
        let _ = fs::remove_file(&part_path);
        let err = "SHA256 校验失败：安装包哈希与官方清单不匹配，已自动删除临时文件并拒绝打开".to_string();
        on_progress(progress_event("failed", downloaded, total_bytes, safe_filename, None, None, Some(err.clone())));
        return Err(err);
    }

    if let Err(e) = file.sync_all() {
        drop(file);
        let _ = fs::remove_file(&part_path);
        return Err(format!("落盘更新包失败: {e}"));
    }
    drop(file);

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    if let Err(e) = fs::rename(&part_path, &final_path) {
        let _ = fs::remove_file(&part_path);
        return Err(format!("保存已校验更新包失败: {e}"));
    }

    let final_path_str = final_path.display().to_string();
    on_progress(progress_event(
        "verified",
        downloaded,
        Some(downloaded),
        safe_filename,
        Some(final_path_str.clone()),
        Some(actual_hex.clone()),
        None,
    ));

    Ok(DownloadedUpdateResult {
        file_path: final_path_str,
        file_name: safe_filename.to_string(),
        size_bytes: downloaded,
        sha256: actual_hex,
        verified: true,
    })
}

fn progress_event(
    status: &str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    file_name: &str,
    file_path: Option<String>,
    sha256: Option<String>,
    error: Option<String>,
) -> UpdateDownloadProgress {
    let percent = total_bytes
        .filter(|t| *t > 0)
        .map(|t| ((downloaded_bytes.min(t) * 100) / t) as u8);
    UpdateDownloadProgress {
        status: status.to_string(),
        downloaded_bytes,
        total_bytes,
        percent,
        file_name: file_name.to_string(),
        file_path,
        sha256,
        error,
    }
}

pub(crate) fn encode_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}
