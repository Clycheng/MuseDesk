package maintenance

import (
	"bufio"
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	DefaultMaxLogBytes      int64 = 20 * 1024 * 1024 // 20 MiB
	DefaultMaxLogBackups          = 3
	DefaultArtifactMaxBytes int64 = 2 * 1024 * 1024 * 1024 // 2 GiB
	MinOrphanAttachmentAge        = 24                     // hours
)

// ConfigPath returns <baseDir>/maintenance.json.
func ConfigPath(baseDir string) string {
	return filepath.Join(filepath.Clean(baseDir), "maintenance.json")
}

// AuditLogPath returns <baseDir>/logs/maintenance-audit.jsonl.
func AuditLogPath(baseDir string) string {
	return filepath.Join(filepath.Clean(baseDir), "logs", "maintenance-audit.jsonl")
}

// LoadConfig loads maintenance.json or returns safe defaults if missing.
func LoadConfig(baseDir string) (protocol.MaintenanceConfig, error) {
	cfg := protocol.DefaultMaintenanceConfig()
	raw, err := os.ReadFile(ConfigPath(baseDir))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return cfg, nil
		}
		return cfg, err
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return protocol.DefaultMaintenanceConfig(), err
	}
	return cfg.Normalize(), nil
}

// SaveConfig persists maintenance.json atomically with 0600 permissions.
func SaveConfig(baseDir string, cfg protocol.MaintenanceConfig) error {
	norm := cfg.Normalize()
	p := ConfigPath(baseDir)
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(norm, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(p), "maintenance-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, p)
}

// AppendAudit appends one JSONL record to <baseDir>/logs/maintenance-audit.jsonl.
func AppendAudit(baseDir string, entry protocol.MaintenanceAuditEntry) error {
	p := AuditLogPath(baseDir)
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	line, err := json.Marshal(entry)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	_, err = f.Write(append(line, '\n'))
	return err
}

// ReadLastAudit reads the latest valid audit entry if the JSONL log exists.
func ReadLastAudit(baseDir string) (protocol.MaintenanceAuditEntry, bool) {
	f, err := os.Open(AuditLogPath(baseDir))
	if err != nil {
		return protocol.MaintenanceAuditEntry{}, false
	}
	defer func() { _ = f.Close() }()

	var last protocol.MaintenanceAuditEntry
	found := false
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 16*1024), 512*1024)
	for sc.Scan() {
		txt := strings.TrimSpace(sc.Text())
		if txt == "" {
			continue
		}
		var e protocol.MaintenanceAuditEntry
		if json.Unmarshal([]byte(txt), &e) == nil && e.Timestamp > 0 {
			last = e
			found = true
		}
	}
	return last, found
}

// IsLowDisk applies the dual-threshold rule (< 15% free AND < 20 GiB free)
// to prevent false alarms on large drives.
func IsLowDisk(totalBytes, freeBytes int64) (freePercent float64, alert bool) {
	if totalBytes <= 0 {
		return 0, false
	}
	pct := (float64(freeBytes) / float64(totalBytes)) * 100.0
	pct = math.Round(pct*10) / 10
	return pct, pct < protocol.LowDiskThresholdPercent && freeBytes < protocol.LowDiskThresholdBytes
}

// InspectDisk queries free space for the partition hosting targetPath.
func InspectDisk(targetPath string) protocol.DiskPartitionStatus {
	clean := filepath.Clean(targetPath)
	probe := clean
	for {
		if _, err := os.Stat(probe); err == nil {
			break
		}
		parent := filepath.Dir(probe)
		if parent == probe {
			break
		}
		probe = parent
	}
	total, free, err := statDiskPartition(probe)
	if err != nil || total <= 0 {
		return protocol.DiskPartitionStatus{Path: clean}
	}
	pct, alert := IsLowDisk(total, free)
	return protocol.DiskPartitionStatus{
		Path:         clean,
		TotalBytes:   total,
		FreeBytes:    free,
		FreePercent:  pct,
		LowDiskAlert: alert,
	}
}

// DirSize sums regular file bytes under root (never following symlinks).
func DirSize(root string) int64 {
	var total int64
	_ = filepath.WalkDir(root, func(_ string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if info, infoErr := d.Info(); infoErr == nil {
			total += info.Size()
		}
		return nil
	})
	return total
}

func isWithinDir(baseDir, candidate string) bool {
	absBase, err1 := filepath.Abs(filepath.Clean(baseDir))
	absCand, err2 := filepath.Abs(filepath.Clean(candidate))
	if err1 != nil || err2 != nil {
		return false
	}
	rel, err := filepath.Rel(absBase, absCand)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator))
}
