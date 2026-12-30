package maintenance

import (
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// runLogsAndWAL handles L2: Copy-and-Truncate log rotation (>20MB, <=3 backups) + SQLite WAL checkpoint.
func (s *Scheduler) runLogsAndWAL(apply bool) protocol.MaintenanceCategoryReport {
	cat := protocol.MaintenanceCategoryReport{
		Layer:    "L2",
		ID:       "logs_and_wal",
		Label:    "日志轮转与 SQLite WAL 瘦身",
		SafeAuto: true,
		Items:    []protocol.MaintenanceItem{},
	}
	maxLogBytes := s.maxLogBytes()
	candidates := s.discoverManagedLogFiles()

	for _, logPath := range candidates {
		info, err := os.Stat(logPath)
		if err != nil || info.IsDir() {
			continue
		}
		if info.Size() > maxLogBytes {
			evicted := rotationEvictedBytes(logPath, DefaultMaxLogBackups)
			if !apply {
				cat.ItemCount++
				cat.ReclaimableBytes += evicted
				cat.Items = append(cat.Items, protocol.MaintenanceItem{
					Path: logPath, SizeBytes: evicted, Action: "reclaimable", Reason: "log_exceeds_limit",
				})
			} else if freedByRotate, err := copyAndTruncateLog(logPath, DefaultMaxLogBackups); err != nil {
				cat.SkippedCount++
				cat.Items = append(cat.Items, protocol.MaintenanceItem{
					Path: logPath, SizeBytes: info.Size(), Action: "skipped", Reason: "log_rotate_failed",
				})
			} else {
				cat.ItemCount++
				cat.FreedBytes += freedByRotate
				cat.Items = append(cat.Items, protocol.MaintenanceItem{
					Path: logPath, SizeBytes: freedByRotate, Action: "freed", Reason: "copy_and_truncate_rotated",
				})
			}
		}
		pruneExcessLogBackups(&cat, logPath, DefaultMaxLogBackups, apply)
	}

	s.handleWALCheckpoint(&cat, apply)
	return cat
}

func (s *Scheduler) discoverManagedLogFiles() []string {
	var files []string
	seen := map[string]bool{}
	add := func(p string) {
		clean := filepath.Clean(p)
		if !seen[clean] && isWithinDir(s.hooks.BaseDir, clean) {
			seen[clean] = true
			files = append(files, clean)
		}
	}
	for _, fixed := range []string{"node.stdout.log", "node.stderr.log"} {
		add(filepath.Join(s.hooks.BaseDir, fixed))
	}
	logsDir := filepath.Join(s.hooks.BaseDir, "logs")
	entries, err := os.ReadDir(logsDir)
	if err == nil {
		for _, e := range entries {
			if e.IsDir() || e.Type()&os.ModeSymlink != 0 {
				continue
			}
			name := e.Name()
			if strings.HasSuffix(name, ".log") || strings.HasSuffix(name, ".jsonl") {
				add(filepath.Join(logsDir, name))
			}
		}
	}
	sort.Strings(files)
	return files
}

func rotationEvictedBytes(logPath string, maxBackups int) int64 {
	if maxBackups < 2 {
		return backupFileSize(logPath, 1)
	}
	if _, err := os.Stat(logPath + "." + strconv.Itoa(maxBackups-1)); err != nil {
		return 0
	}
	return backupFileSize(logPath, maxBackups)
}

func backupFileSize(logPath string, idx int) int64 {
	if info, err := os.Stat(logPath + "." + strconv.Itoa(idx)); err == nil && !info.IsDir() {
		return info.Size()
	}
	return 0
}

// copyAndTruncateLog copies active log contents to .1 (shifting .1->.2->.3) and truncates
// the original file in-place so open daemon/launchd file descriptors keep writing safely.
// Net disk space is freed only when an existing .maxBackups archive is overwritten/evicted.
func copyAndTruncateLog(logPath string, maxBackups int) (int64, error) {
	evictedBytes := rotationEvictedBytes(logPath, maxBackups)
	for i := maxBackups; i >= 2; i-- {
		src := logPath + "." + strconv.Itoa(i-1)
		dst := logPath + "." + strconv.Itoa(i)
		if _, err := os.Stat(src); err == nil {
			_ = os.Rename(src, dst)
		}
	}
	dst1 := logPath + ".1"
	if err := copyFileContents(logPath, dst1); err != nil {
		return 0, err
	}
	if err := os.Truncate(logPath, 0); err != nil {
		return 0, err
	}
	return evictedBytes, nil
}

func copyFileContents(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer func() { _ = in.Close() }()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

func pruneExcessLogBackups(cat *protocol.MaintenanceCategoryReport, logPath string, maxBackups int, apply bool) {
	dir := filepath.Dir(logPath)
	prefix := filepath.Base(logPath) + "."
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasPrefix(e.Name(), prefix) {
			continue
		}
		suffix := strings.TrimPrefix(e.Name(), prefix)
		idx, convErr := strconv.Atoi(suffix)
		if convErr != nil || idx <= maxBackups {
			continue
		}
		full := filepath.Join(dir, e.Name())
		info, statErr := e.Info()
		if statErr != nil {
			continue
		}
		if !apply {
			cat.ItemCount++
			cat.ReclaimableBytes += info.Size()
			cat.Items = append(cat.Items, protocol.MaintenanceItem{
				Path: full, SizeBytes: info.Size(), Action: "reclaimable", Reason: "excess_log_backup",
			})
		} else if os.Remove(full) == nil {
			cat.ItemCount++
			cat.FreedBytes += info.Size()
			cat.Items = append(cat.Items, protocol.MaintenanceItem{
				Path: full, SizeBytes: info.Size(), Action: "freed", Reason: "excess_log_backup",
			})
		}
	}
}

func (s *Scheduler) handleWALCheckpoint(cat *protocol.MaintenanceCategoryReport, apply bool) {
	walPath := filepath.Join(s.hooks.DataDir, "node.db-wal")
	walSize := int64(0)
	if info, err := os.Stat(walPath); err == nil && !info.IsDir() {
		walSize = info.Size()
	}
	if walSize == 0 {
		return
	}
	if s.hasActiveTurns() {
		cat.SkippedCount++
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: walPath, SizeBytes: walSize, Action: "skipped", Reason: "active_turns_in_flight",
		})
		return
	}
	if !apply {
		cat.ItemCount++
		cat.ReclaimableBytes += walSize
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: walPath, SizeBytes: walSize, Action: "reclaimable", Reason: "sqlite_wal_truncate",
		})
		return
	}
	if s.hooks.CheckpointWAL == nil {
		return
	}
	before, after, busy, err := s.hooks.CheckpointWAL()
	if err != nil {
		cat.SkippedCount++
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: walPath, SizeBytes: walSize, Action: "skipped", Reason: "wal_checkpoint_error",
		})
		return
	}
	if busy {
		cat.SkippedCount++
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: walPath, SizeBytes: before, Action: "skipped", Reason: "busy",
		})
		return
	}
	freed := before - after
	if freed < 0 {
		freed = 0
	}
	cat.ItemCount++
	cat.FreedBytes += freed
	cat.Items = append(cat.Items, protocol.MaintenanceItem{
		Path: walPath, SizeBytes: freed, Action: "freed", Reason: "sqlite_wal_truncated",
	})
}

// runArtifactsAndOrphans handles L3: stale scratch/qa-artifacts, /tmp/musedesk-* (excluding active locks),
// and unreferenced orphan attachments (skipping mtime < 24h and never scanning tenants/).
func (s *Scheduler) runArtifactsAndOrphans(cfg protocol.MaintenanceConfig, apply bool) protocol.MaintenanceCategoryReport {
	cat := protocol.MaintenanceCategoryReport{
		Layer:    "L3",
		ID:       "artifacts_and_orphans",
		Label:    "临时产物与孤儿附件清理",
		SafeAuto: true,
		Items:    []protocol.MaintenanceItem{},
	}
	now := s.now()
	ttl := time.Duration(cfg.ArtifactTTLDays) * 24 * time.Hour

	s.cleanTempManagedDir(&cat, filepath.Join(s.hooks.BaseDir, "qa-artifacts"), now, ttl, apply)
	s.cleanTempManagedDir(&cat, filepath.Join(s.hooks.BaseDir, "scratch"), now, ttl, apply)
	s.cleanTmpMuseDeskEntries(&cat, now, ttl, apply)
	s.cleanOrphanAttachments(&cat, now, ttl, apply)
	return cat
}

type agedEntry struct {
	path    string
	size    int64
	modTime time.Time
	isDir   bool
}

func (s *Scheduler) cleanTempManagedDir(cat *protocol.MaintenanceCategoryReport, dir string, now time.Time, ttl time.Duration, apply bool) {
	if !isWithinDir(s.hooks.BaseDir, dir) {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	var list []agedEntry
	var totalBytes int64
	for _, e := range entries {
		if e.Type()&os.ModeSymlink != 0 {
			continue
		}
		full := filepath.Join(dir, e.Name())
		info, infoErr := e.Info()
		if infoErr != nil {
			continue
		}
		sz := info.Size()
		if e.IsDir() {
			sz = DirSize(full)
		}
		totalBytes += sz
		list = append(list, agedEntry{path: full, size: sz, modTime: info.ModTime(), isDir: e.IsDir()})
	}
	sort.Slice(list, func(i, j int) bool { return list[i].modTime.Before(list[j].modTime) })

	for _, entry := range list {
		overAge := now.Sub(entry.modTime) >= ttl
		overQuota := totalBytes > DefaultArtifactMaxBytes && now.Sub(entry.modTime) >= 24*time.Hour
		if !overAge && !overQuota {
			continue
		}
		reason := "artifact_ttl_expired"
		if !overAge && overQuota {
			reason = "artifact_quota_lru"
		}
		applyRemoveEntry(cat, entry.path, entry.size, entry.isDir, reason, apply)
		totalBytes -= entry.size
	}
}

func (s *Scheduler) cleanTmpMuseDeskEntries(cat *protocol.MaintenanceCategoryReport, now time.Time, ttl time.Duration, apply bool) {
	for _, tmpRoot := range s.tempDirs() {
		entries, err := os.ReadDir(tmpRoot)
		if err != nil {
			continue
		}
		for _, e := range entries {
			name := e.Name()
			if !strings.HasPrefix(name, "musedesk-") || e.Type()&os.ModeSymlink != 0 {
				continue
			}
			if strings.HasPrefix(name, "musedesk-wt-gate-") || strings.HasSuffix(name, ".lock") || strings.HasSuffix(name, ".pid") {
				continue
			}
			info, infoErr := e.Info()
			if infoErr != nil || now.Sub(info.ModTime()) < ttl {
				continue
			}
			full := filepath.Join(tmpRoot, name)
			sz := info.Size()
			if e.IsDir() {
				sz = DirSize(full)
			}
			applyRemoveEntry(cat, full, sz, e.IsDir(), "tmp_musedesk_expired", apply)
		}
	}
}

func (s *Scheduler) cleanOrphanAttachments(cat *protocol.MaintenanceCategoryReport, now time.Time, ttl time.Duration, apply bool) {
	attDir := filepath.Join(s.hooks.DataDir, "attachments")
	if !isWithinDir(s.hooks.DataDir, attDir) {
		return
	}
	if s.hooks.ReferencedAttachments == nil {
		return
	}
	refs, err := s.hooks.ReferencedAttachments()
	if err != nil {
		cat.SkippedCount++
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: attDir, Action: "skipped", Reason: "attachment_refs_unavailable",
		})
		return
	}
	entries, err := os.ReadDir(attDir)
	if err != nil {
		return
	}
	minAge := time.Duration(MinOrphanAttachmentAge) * time.Hour
	if ttl > minAge {
		minAge = ttl
	}
	for _, e := range entries {
		if e.IsDir() || e.Type()&os.ModeSymlink != 0 {
			continue
		}
		full := filepath.Join(attDir, e.Name())
		info, infoErr := e.Info()
		if infoErr != nil {
			continue
		}
		if now.Sub(info.ModTime()) < minAge {
			continue
		}
		lowName := strings.ToLower(e.Name())
		if refs[lowName] {
			continue
		}
		if idx := strings.IndexByte(lowName, '-'); idx > 0 && refs[lowName[:idx]] {
			continue
		}
		applyRemoveEntry(cat, full, info.Size(), false, "orphan_attachment", apply)
	}
}

func applyRemoveEntry(cat *protocol.MaintenanceCategoryReport, p string, size int64, isDir bool, reason string, apply bool) {
	if !apply {
		cat.ItemCount++
		cat.ReclaimableBytes += size
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: p, SizeBytes: size, Action: "reclaimable", Reason: reason,
		})
		return
	}
	var err error
	if isDir {
		err = os.RemoveAll(p)
	} else {
		err = os.Remove(p)
	}
	if err != nil {
		cat.SkippedCount++
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: p, SizeBytes: size, Action: "skipped", Reason: "remove_failed",
		})
		return
	}
	cat.ItemCount++
	cat.FreedBytes += size
	cat.Items = append(cat.Items, protocol.MaintenanceItem{
		Path: p, SizeBytes: size, Action: "freed", Reason: reason,
	})
}
