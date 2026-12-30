use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_SCAN_DEPTH: usize = 8;
const MAX_SCAN_ENTRIES: usize = 10_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalTenantMeta {
    pub tenant_id: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub last_modified_ms: u64,
    pub has_database: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalTenantsSummary {
    pub tenants_dir: String,
    pub total_count: usize,
    pub total_bytes: u64,
    pub tenants: Vec<LocalTenantMeta>,
}

/// Read-only metadata inspection of `<musedesk_home>/data/tenants/`.
/// Security invariants (US-03T3 Zero-Knowledge Isolation):
/// - Uses ONLY `fs::read_dir` + `fs::symlink_metadata` (`lstat`).
/// - NEVER opens or reads any file contents (including any tenant `node.db`).
/// - Strictly skips all symlinks (both at `tenants/` root and inside subdirectories)
///   to prevent symlink escape outside the isolated tenants directory.
pub fn scan_local_tenants(musedesk_home: &Path) -> Result<LocalTenantsSummary, String> {
    let tenants_dir = musedesk_home.join("data").join("tenants");
    let dir_display = tenants_dir.display().to_string();

    let root_meta = match fs::symlink_metadata(&tenants_dir) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(LocalTenantsSummary {
                tenants_dir: dir_display,
                total_count: 0,
                total_bytes: 0,
                tenants: Vec::new(),
            });
        }
        Err(e) => return Err(format!("读取租户隔离目录元数据失败: {e}")),
    };

    if root_meta.file_type().is_symlink() || !root_meta.is_dir() {
        return Ok(LocalTenantsSummary {
            tenants_dir: dir_display,
            total_count: 0,
            total_bytes: 0,
            tenants: Vec::new(),
        });
    }

    let entries = fs::read_dir(&tenants_dir).map_err(|e| format!("枚举租户目录失败: {e}"))?;
    let mut tenants = Vec::new();
    let mut total_bytes = 0u64;

    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if !is_safe_tenant_dir_name(&name) {
            continue;
        }
        let tenant_meta = inspect_tenant_dir(&name, &path, &meta);
        total_bytes = total_bytes.saturating_add(tenant_meta.size_bytes);
        tenants.push(tenant_meta);
    }

    tenants.sort_by(|a, b| {
        b.last_modified_ms
            .cmp(&a.last_modified_ms)
            .then_with(|| a.tenant_id.cmp(&b.tenant_id))
    });

    Ok(LocalTenantsSummary {
        tenants_dir: dir_display,
        total_count: tenants.len(),
        total_bytes,
        tenants,
    })
}

fn is_safe_tenant_dir_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 128 || name == "." || name == ".." {
        return false;
    }
    name.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
        && !name.starts_with('.')
}

fn inspect_tenant_dir(tenant_id: &str, root: &Path, root_meta: &fs::Metadata) -> LocalTenantMeta {
    let mut size_bytes = 0u64;
    let mut file_count = 0u64;
    let mut last_modified_ms = metadata_mtime_ms(root_meta);
    let mut has_database = false;
    let mut scanned_entries = 0usize;

    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    while let Some((dir_path, depth)) = stack.pop() {
        let Ok(read_dir) = fs::read_dir(&dir_path) else {
            continue;
        };
        for entry in read_dir.flatten() {
            scanned_entries += 1;
            if scanned_entries > MAX_SCAN_ENTRIES {
                break;
            }
            let child_path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&child_path) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            let mtime = metadata_mtime_ms(&meta);
            if mtime > last_modified_ms {
                last_modified_ms = mtime;
            }
            if meta.is_dir() {
                if depth < MAX_SCAN_DEPTH {
                    stack.push((child_path, depth + 1));
                }
            } else if meta.is_file() {
                file_count += 1;
                size_bytes = size_bytes.saturating_add(meta.len());
                if entry.file_name() == "node.db" {
                    has_database = true;
                }
            }
        }
    }

    LocalTenantMeta {
        tenant_id: tenant_id.to_string(),
        size_bytes,
        file_count,
        last_modified_ms,
        has_database,
    }
}

fn metadata_mtime_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn returns_empty_when_tenants_dir_is_missing() {
        let dir = tempdir().unwrap();
        let summary = scan_local_tenants(dir.path()).unwrap();
        assert_eq!(summary.total_count, 0);
        assert_eq!(summary.total_bytes, 0);
        assert!(summary.tenants.is_empty());
    }

    #[test]
    fn scans_tenant_directory_metadata_without_opening_db() {
        let dir = tempdir().unwrap();
        let t_alice = dir.path().join("data").join("tenants").join("tenant_alice");
        let t_bob = dir.path().join("data").join("tenants").join("tenant_bob");
        fs::create_dir_all(t_alice.join("data")).unwrap();
        fs::create_dir_all(&t_bob).unwrap();

        fs::write(t_alice.join("data").join("node.db"), vec![0u8; 2048]).unwrap();
        fs::write(t_alice.join("notes.txt"), b"hello").unwrap();
        fs::write(t_bob.join("scratch.bin"), vec![1u8; 512]).unwrap();

        let summary = scan_local_tenants(dir.path()).unwrap();
        assert_eq!(summary.total_count, 2);
        assert_eq!(summary.total_bytes, 2048 + 5 + 512);

        let alice = summary
            .tenants
            .iter()
            .find(|t| t.tenant_id == "tenant_alice")
            .unwrap();
        assert!(alice.has_database);
        assert_eq!(alice.file_count, 2);
        assert_eq!(alice.size_bytes, 2053);

        let bob = summary
            .tenants
            .iter()
            .find(|t| t.tenant_id == "tenant_bob")
            .unwrap();
        assert!(!bob.has_database);
        assert_eq!(bob.size_bytes, 512);
    }

    #[cfg(unix)]
    #[test]
    fn skips_symlink_escape_entries_at_root_and_nested_levels() {
        use std::os::unix::fs::symlink;

        let dir = tempdir().unwrap();
        let outside = tempdir().unwrap();
        fs::write(outside.path().join("host-secret.txt"), vec![9u8; 4096]).unwrap();

        let tenants_root = dir.path().join("data").join("tenants");
        let real_tenant = tenants_root.join("tenant_safe");
        fs::create_dir_all(&real_tenant).unwrap();
        fs::write(real_tenant.join("ok.bin"), vec![1u8; 100]).unwrap();

        // 1. Symlinked directory directly under tenants/ pointing outside.
        symlink(outside.path(), tenants_root.join("tenant_escape")).unwrap();
        // 2. Symlinked file inside a valid tenant pointing outside.
        symlink(
            outside.path().join("host-secret.txt"),
            real_tenant.join("escaped.txt"),
        )
        .unwrap();

        let summary = scan_local_tenants(dir.path()).unwrap();
        assert_eq!(summary.total_count, 1);
        assert_eq!(summary.tenants[0].tenant_id, "tenant_safe");
        assert_eq!(summary.tenants[0].size_bytes, 100);
        assert_eq!(summary.tenants[0].file_count, 1);
    }
}
