package maintenance

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// runDevCachesPreview handles L4: strictly read-only opt-in Dry-Run preview; NEVER auto-deleted.
func (s *Scheduler) runDevCachesPreview(includeL4 bool) protocol.MaintenanceCategoryReport {
	cat := protocol.MaintenanceCategoryReport{
		Layer:    "L4",
		ID:       "dev_build_caches",
		Label:    "个人开发构建缓存（默认关闭 · 仅预览）",
		SafeAuto: false,
		Items:    []protocol.MaintenanceItem{},
	}
	if !includeL4 {
		return cat
	}
	if lockDir, locked := s.findActiveBuildLockDir(); locked {
		cat.SkippedCount++
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: lockDir, Action: "skipped", Reason: "build_lock_active",
		})
		return cat
	}
	for _, target := range s.discoverDevCacheTargets() {
		info, err := os.Stat(target)
		if err != nil || !info.IsDir() {
			continue
		}
		sz := DirSize(target)
		if sz <= 0 {
			continue
		}
		cat.ItemCount++
		cat.ReclaimableBytes += sz
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path:      target,
			SizeBytes: sz,
			Action:    "reclaimable",
			Reason:    "opt_in_preview_only",
		})
	}
	return cat
}

func (s *Scheduler) findActiveBuildLockDir() (string, bool) {
	if s.hooks.IsBuildLockActive != nil {
		if s.hooks.IsBuildLockActive() {
			return "build_lock", true
		}
		return "", false
	}
	for _, dir := range s.tempDirs() {
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if strings.HasPrefix(e.Name(), "musedesk-wt-gate-") && strings.HasSuffix(e.Name(), ".lock") {
				full := filepath.Join(dir, e.Name())
				if isFlockHeld(full) {
					return full, true
				}
			}
		}
	}
	return "", false
}

func (s *Scheduler) discoverDevCacheTargets() []string {
	if s.hooks.DevCacheDirs != nil {
		return s.hooks.DevCacheDirs()
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return nil
	}
	var dirs []string
	if goCache := strings.TrimSpace(os.Getenv("GOCACHE")); goCache != "" {
		dirs = append(dirs, goCache)
	} else {
		dirs = append(dirs,
			filepath.Join(home, "Library", "Caches", "go-build"),
			filepath.Join(home, ".cache", "go-build"),
		)
	}
	dirs = append(dirs, filepath.Join(home, ".npm", "_cacache"))
	return dirs
}

func formatAuditSummary(mode string, freed, reclaimable int64, skipped int) string {
	return fmt.Sprintf("mode=%s freed=%dB reclaimable=%dB skipped=%d", mode, freed, reclaimable, skipped)
}
