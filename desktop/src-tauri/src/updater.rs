use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashMap;
use std::io::Read;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use url::Url;

pub const DEFAULT_UPDATE_MANIFEST_URL: &str =
    "https://github.com/Clycheng/MuseDesk/releases/download/desktop-channel/latest.json";
const DEFAULT_RELEASES_PAGE: &str = "https://github.com/Clycheng/MuseDesk/releases";
const ALLOWED_HOST: &str = "github.com";
const ALLOWED_DOWNLOAD_PATH_PREFIX: &str = "/Clycheng/MuseDesk/releases/download/";
const ALLOWED_RELEASES_PATH_PREFIX: &str = "/Clycheng/MuseDesk/releases";
const MAX_MANIFEST_BYTES: u64 = 128 * 1024;
const UPDATE_HTTP_TIMEOUT: Duration = Duration::from_secs(10);
pub const AUTO_CHECK_COOLDOWN_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Deserialize)]
pub struct ManifestPlatform {
    pub url: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub signature: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub pub_date: String,
    #[serde(default, rename = "releaseUrl")]
    pub release_url: String,
    #[serde(default)]
    pub signed: bool,
    #[serde(default)]
    pub platforms: HashMap<String, ManifestPlatform>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub signed: bool,
    pub notes: String,
    pub pub_date: String,
    pub platform: String,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
    pub release_url: String,
    pub checked_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Option<String>,
}

impl SemVer {
    pub fn parse(raw: &str) -> Result<Self, String> {
        let trimmed = raw.trim();
        let stripped = trimmed
            .strip_prefix("desktop-v")
            .or_else(|| trimmed.strip_prefix('v'))
            .unwrap_or(trimmed);
        let without_build = stripped.split('+').next().unwrap_or(stripped);
        let (core, pre) = match without_build.split_once('-') {
            Some((c, p)) if !p.is_empty() => (c, Some(p.to_string())),
            _ => (without_build, None),
        };
        let parts: Vec<&str> = core.split('.').collect();
        if parts.len() != 3 {
            return Err(format!("无效版本号格式: {raw}"));
        }
        let major = parts[0]
            .parse::<u64>()
            .map_err(|_| format!("无效主版本号: {raw}"))?;
        let minor = parts[1]
            .parse::<u64>()
            .map_err(|_| format!("无效次版本号: {raw}"))?;
        let patch = parts[2]
            .parse::<u64>()
            .map_err(|_| format!("无效修订号: {raw}"))?;
        Ok(Self {
            major,
            minor,
            patch,
            pre,
        })
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (&self.pre, &other.pre) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(a), Some(b)) => a.cmp(b),
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

pub fn current_platform_key() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "darwin-aarch64",
        ("macos", "x86_64") => "darwin-x86_64",
        ("windows", "x86_64") => "windows-x86_64",
        ("windows", "aarch64") => "windows-aarch64",
        _ => "unknown",
    }
}

/// Strict whitelist on normalized `Url` components (blocks `..` path traversal,
/// encoded `%2e%2e`, custom ports, credentials, and non-HTTPS schemes).
pub fn validate_manifest_url(raw: &str) -> Result<String, String> {
    let parsed = parse_official_github_url(raw)
        .ok_or_else(|| "更新清单 URL 仅允许无凭据的官方 https://github.com/Clycheng/MuseDesk 地址".to_string())?;
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("更新清单 URL 不允许包含查询参数或锚点".to_string());
    }
    let path = parsed.path();
    if !path.starts_with(ALLOWED_DOWNLOAD_PATH_PREFIX) || !path.ends_with(".json") {
        return Err("更新清单 URL 不在官方白名单内".to_string());
    }
    Ok(parsed.to_string())
}

pub(crate) fn validate_official_download_url(raw: &str) -> Option<String> {
    let parsed = parse_official_github_url(raw)?;
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return None;
    }
    if parsed.path().starts_with(ALLOWED_DOWNLOAD_PATH_PREFIX) {
        Some(parsed.to_string())
    } else {
        None
    }
}

fn validate_official_release_page_url(raw: &str) -> Option<String> {
    let parsed = parse_official_github_url(raw)?;
    let path = parsed.path();
    if path == ALLOWED_RELEASES_PATH_PREFIX
        || path.starts_with(&format!("{ALLOWED_RELEASES_PATH_PREFIX}/"))
    {
        Some(parsed.to_string())
    } else {
        None
    }
}

fn parse_official_github_url(raw: &str) -> Option<Url> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed).ok()?;
    if parsed.scheme() != "https"
        || parsed.host_str() != Some(ALLOWED_HOST)
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return None;
    }
    // Reject percent-encoded dot-segments as an extra defense layer on top of WHATWG URL normalization.
    let lower_path = parsed.path().to_ascii_lowercase();
    if lower_path.contains("%2e") || lower_path.contains("%2f") || lower_path.contains('\\') {
        return None;
    }
    Some(parsed)
}

pub fn is_auto_check_throttled(last_check_at_ms: i64, now_ms: i64) -> bool {
    last_check_at_ms > 0 && now_ms.saturating_sub(last_check_at_ms) < AUTO_CHECK_COOLDOWN_MS
}

/// Fetches `desktop-channel/latest.json` over rustls HTTPS (10s timeout, 128 KiB cap).
pub fn check_for_updates(current_version: &str) -> Result<UpdateCheckResult, String> {
    check_for_updates_from(DEFAULT_UPDATE_MANIFEST_URL, current_version, current_platform_key())
}

pub fn check_for_updates_from(
    manifest_url: &str,
    current_version: &str,
    platform_key: &str,
) -> Result<UpdateCheckResult, String> {
    let safe_url = validate_manifest_url(manifest_url)?;
    let agent = ureq::AgentBuilder::new()
        .timeout(UPDATE_HTTP_TIMEOUT)
        .redirects(5)
        .build();
    let resp = agent
        .get(&safe_url)
        .set("User-Agent", &format!("MuseDesk-Desktop/{current_version}"))
        .set("Accept", "application/json")
        .call()
        .map_err(|e| format!("拉取更新清单失败（请检查网络或稍后重试）: {e}"))?;

    let mut buf = Vec::with_capacity(4096);
    resp.into_reader()
        .take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取更新清单响应失败: {e}"))?;

    evaluate_manifest_bytes(&buf, current_version, platform_key, now_epoch_ms())
}

pub fn evaluate_manifest_bytes(
    raw: &[u8],
    current_version: &str,
    platform_key: &str,
    checked_at_ms: i64,
) -> Result<UpdateCheckResult, String> {
    if raw.len() as u64 > MAX_MANIFEST_BYTES {
        return Err("更新清单体积超过 128 KiB 安全上限，已拒绝解析".to_string());
    }
    let manifest: UpdateManifest =
        serde_json::from_slice(raw).map_err(|e| format!("解析更新清单 JSON 失败: {e}"))?;

    let current_sv = SemVer::parse(current_version)?;
    let latest_sv = SemVer::parse(&manifest.version)?;
    let has_update = latest_sv > current_sv;

    let plat = manifest.platforms.get(platform_key);
    let download_url = plat.and_then(|p| validate_official_download_url(&p.url));
    let sha256 = plat
        .map(|p| p.sha256.trim().to_string())
        .filter(|s| !s.is_empty());
    let has_signature = plat
        .map(|p| !p.signature.trim().is_empty())
        .unwrap_or(false);
    let release_url = validate_official_release_page_url(&manifest.release_url)
        .unwrap_or_else(|| DEFAULT_RELEASES_PAGE.to_string());

    Ok(UpdateCheckResult {
        current_version: current_version.trim().to_string(),
        latest_version: manifest.version.trim().to_string(),
        has_update,
        signed: manifest.signed && has_signature,
        notes: manifest.notes.trim().to_string(),
        pub_date: manifest.pub_date.trim().to_string(),
        platform: platform_key.to_string(),
        download_url,
        sha256,
        release_url,
        checked_at_ms,
    })
}

pub fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_manifest_url_whitelist() {
        assert!(validate_manifest_url(DEFAULT_UPDATE_MANIFEST_URL).is_ok());
        for bad in [
            "http://github.com/Clycheng/MuseDesk/releases/download/desktop-channel/latest.json",
            "https://evil.example.com/latest.json",
            "https://user:pass@github.com/Clycheng/MuseDesk/releases/download/desktop-channel/latest.json",
            "https://github.com/Clycheng/MuseDesk/releases/download/../../../../attacker/evil/latest.json",
            "https://github.com/Clycheng/MuseDesk/releases/download/%2e%2e/%2e%2e/attacker/evil/latest.json",
            "https://github.com:8443/Clycheng/MuseDesk/releases/download/desktop-channel/latest.json",
            "javascript:alert(1)",
            "file:///tmp/latest.json",
        ] {
            assert!(validate_manifest_url(bad).is_err(), "should reject {bad}");
        }
        assert!(validate_official_download_url(
            "https://github.com/Clycheng/MuseDesk/../../attacker/repo/releases/download/v1/bad.dmg"
        )
        .is_none());
        assert!(validate_official_release_page_url(
            "https://github.com/Clycheng/MuseDesk/../../attacker/repo/releases/tag/v1"
        )
        .is_none());
    }

    #[test]
    fn compares_semver_and_evaluates_manifest_honestly() {
        let json = br#"{
          "version": "0.6.52",
          "notes": "Wave D3 release",
          "pub_date": "2026-12-30T15:00:00Z",
          "releaseUrl": "https://github.com/Clycheng/MuseDesk/releases/tag/desktop-v0.6.52",
          "signed": false,
          "platforms": {
            "darwin-aarch64": {
              "url": "https://github.com/Clycheng/MuseDesk/releases/download/desktop-v0.6.52/MuseDesk-0.6.52-macos-arm64.dmg",
              "sha256": "abc123",
              "signature": ""
            },
            "windows-x86_64": {
              "url": "https://evil.example.com/malware.exe",
              "sha256": "bad",
              "signature": ""
            }
          }
        }"#;

        // Upgrade available.
        let up = evaluate_manifest_bytes(json, "0.6.51", "darwin-aarch64", 1000).unwrap();
        assert!(up.has_update);
        assert!(!up.signed);
        assert_eq!(up.sha256.as_deref(), Some("abc123"));
        assert!(up.download_url.is_some());

        // Same version -> no update.
        let same = evaluate_manifest_bytes(json, "0.6.52", "darwin-aarch64", 1000).unwrap();
        assert!(!same.has_update);

        // Newer local version (downgrade) -> no update.
        let newer = evaluate_manifest_bytes(json, "0.7.0", "darwin-aarch64", 1000).unwrap();
        assert!(!newer.has_update);

        // Non-whitelisted download URL is stripped to None!
        let evil = evaluate_manifest_bytes(json, "0.6.51", "windows-x86_64", 1000).unwrap();
        assert!(evil.download_url.is_none());

        // Malformed JSON and oversized payload rejected cleanly.
        assert!(evaluate_manifest_bytes(b"{not-json", "0.6.51", "darwin-aarch64", 1000).is_err());
        let huge = vec![b' '; (MAX_MANIFEST_BYTES + 10) as usize];
        assert!(evaluate_manifest_bytes(&huge, "0.6.51", "darwin-aarch64", 1000).is_err());
    }
}
