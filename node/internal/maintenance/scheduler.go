package maintenance

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// Hooks decouples the maintenance engine from Orchestrator/SQLite internals for safe testing & offline CLI use.
type Hooks struct {
	BaseDir               string
	DataDir               string
	TempDir               string
	MaxLogBytes           int64
	HasActiveTurns        func() bool
	ActiveCWDs            func() []string
	ListWorkspaceRoots    func() []string
	ReferencedAttachments func() (map[string]bool, error)
	CheckpointWAL         func() (beforeBytes, afterBytes int64, busy bool, err error)
	ReapIdleSessions      func(idleTTL time.Duration) int
	DevCacheDirs          func() []string
	IsBuildLockActive     func() bool
	Now                   func() time.Time
}

// ConfigPatch represents partial updates sent from CLI or Web UI.
type ConfigPatch struct {
	AutoEnabled           *bool
	IntervalHours         *int
	IdleSessionTTLMinutes *int
	WorktreeTTLDays       *int
	ArtifactTTLDays       *int
	OptInDevCaches        *bool
}

// Scheduler orchestrates single-flight on-demand and periodic self-maintenance runs.
type Scheduler struct {
	hooks  Hooks
	runMu  sync.Mutex
	lifeMu sync.Mutex
	cancel context.CancelFunc
	doneCh chan struct{}
}

// NewScheduler constructs a Scheduler bound to the provided Hooks.
func NewScheduler(hooks Hooks) *Scheduler {
	if hooks.DataDir == "" && hooks.BaseDir != "" {
		hooks.DataDir = filepath.Join(hooks.BaseDir, "data")
	}
	return &Scheduler{hooks: hooks}
}

func (s *Scheduler) now() time.Time {
	if s.hooks.Now != nil {
		return s.hooks.Now()
	}
	return time.Now()
}

func (s *Scheduler) tempDirs() []string {
	if s.hooks.TempDir != "" {
		return []string{s.hooks.TempDir}
	}
	dirs := []string{os.TempDir()}
	if _, err := os.Stat("/tmp"); err == nil && cleanResolvedPath("/tmp") != cleanResolvedPath(dirs[0]) {
		dirs = append(dirs, "/tmp")
	}
	return dirs
}

func (s *Scheduler) maxLogBytes() int64 {
	if s.hooks.MaxLogBytes > 0 {
		return s.hooks.MaxLogBytes
	}
	return DefaultMaxLogBytes
}

func (s *Scheduler) hasActiveTurns() bool {
	if s.hooks.HasActiveTurns == nil {
		return false
	}
	return s.hooks.HasActiveTurns()
}

// Status returns current managed disk usage, partition free space, config, and latest audit summary
// without deleting any files or killing any sessions.
func (s *Scheduler) Status(ctx context.Context) (protocol.MaintenanceReport, error) {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	return s.buildReportLocked(ctx, "status", false, false, "")
}

// DryRun scans safe managed layers L1-L3+L5 (and optional read-only L4 preview) without deleting anything.
func (s *Scheduler) DryRun(ctx context.Context, includeDevCaches bool) (protocol.MaintenanceReport, error) {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	return s.buildReportLocked(ctx, "dry_run", false, includeDevCaches, "")
}

// RunSafeClean executes safe managed cleanup (L1-L3 + L5 only; L4 dev caches are NEVER auto-deleted)
// and appends an audit record to logs/maintenance-audit.jsonl.
func (s *Scheduler) RunSafeClean(ctx context.Context, trigger string) (protocol.MaintenanceReport, error) {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	if trigger == "" {
		trigger = "manual"
	}
	return s.buildReportLocked(ctx, "clean", true, false, trigger)
}

// UpdateConfig merges a partial patch into maintenance.json and persists it atomically.
func (s *Scheduler) UpdateConfig(patch ConfigPatch) (protocol.MaintenanceConfig, error) {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	cfg, err := LoadConfig(s.hooks.BaseDir)
	if err != nil {
		return cfg, err
	}
	if patch.AutoEnabled != nil {
		cfg.AutoEnabled = *patch.AutoEnabled
	}
	if patch.IntervalHours != nil {
		cfg.IntervalHours = *patch.IntervalHours
	}
	if patch.IdleSessionTTLMinutes != nil {
		cfg.IdleSessionTTLMinutes = *patch.IdleSessionTTLMinutes
	}
	if patch.WorktreeTTLDays != nil {
		cfg.WorktreeTTLDays = *patch.WorktreeTTLDays
	}
	if patch.ArtifactTTLDays != nil {
		cfg.ArtifactTTLDays = *patch.ArtifactTTLDays
	}
	if patch.OptInDevCaches != nil {
		cfg.OptInDevCaches = *patch.OptInDevCaches
	}
	cfg = cfg.Normalize()
	if err := SaveConfig(s.hooks.BaseDir, cfg); err != nil {
		return cfg, err
	}
	return cfg, nil
}

// Start launches the low-priority background maintenance loop (hourly check against IntervalHours).
func (s *Scheduler) Start(parent context.Context) {
	s.lifeMu.Lock()
	if s.doneCh != nil {
		s.lifeMu.Unlock()
		return
	}
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithCancel(parent)
	doneCh := make(chan struct{})
	s.cancel = cancel
	s.doneCh = doneCh
	s.lifeMu.Unlock()

	go func() {
		defer close(doneCh)
		ticker := time.NewTicker(1 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.runScheduledTick(ctx)
			}
		}
	}()
}

// Stop shuts down the background loop cleanly and waits for exit.
func (s *Scheduler) Stop() {
	s.lifeMu.Lock()
	cancel := s.cancel
	done := s.doneCh
	s.cancel = nil
	s.doneCh = nil
	s.lifeMu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		<-done
	}
}

func (s *Scheduler) runScheduledTick(ctx context.Context) {
	cfg, err := LoadConfig(s.hooks.BaseDir)
	if err != nil || !cfg.AutoEnabled {
		return
	}
	if s.hasActiveTurns() {
		return
	}
	if last, ok := ReadLastAudit(s.hooks.BaseDir); ok {
		interval := time.Duration(cfg.IntervalHours) * time.Hour
		if s.now().Sub(time.UnixMilli(last.Timestamp)) < interval {
			return
		}
	}
	_, _ = s.RunSafeClean(ctx, "scheduled")
}

func (s *Scheduler) buildReportLocked(
	ctx context.Context,
	mode string,
	apply bool,
	includeDevCaches bool,
	trigger string,
) (protocol.MaintenanceReport, error) {
	cfg, err := LoadConfig(s.hooks.BaseDir)
	if err != nil {
		return protocol.MaintenanceReport{}, err
	}
	now := s.now()

	var categories []protocol.MaintenanceCategoryReport
	if mode != "status" {
		categories = append(categories,
			s.runWorktreeGC(ctx, cfg, apply),
			s.runLogsAndWAL(apply),
			s.runArtifactsAndOrphans(cfg, apply),
			s.runDevCachesPreview(!apply && (includeDevCaches || cfg.OptInDevCaches)),
			s.runIdleSessionReclaim(cfg, apply),
		)
	}

	disk := InspectDisk(s.hooks.BaseDir)
	managedBytes := DirSize(s.hooks.BaseDir)

	var totalReclaimable, totalFreed int64
	var skippedTotal int
	for _, c := range categories {
		totalReclaimable += c.ReclaimableBytes
		totalFreed += c.FreedBytes
		skippedTotal += c.SkippedCount
	}

	report := protocol.MaintenanceReport{
		Mode:                  mode,
		GeneratedAt:           now.UnixMilli(),
		ManagedBytes:          managedBytes,
		TotalReclaimableBytes: totalReclaimable,
		TotalFreedBytes:       totalFreed,
		Disk:                  disk,
		Config:                cfg,
		Categories:            categories,
	}

	if apply {
		entry := protocol.MaintenanceAuditEntry{
			Timestamp:             now.UnixMilli(),
			Mode:                  mode,
			Trigger:               trigger,
			TotalReclaimableBytes: totalReclaimable,
			TotalFreedBytes:       totalFreed,
			SkippedTotal:          skippedTotal,
			LowDiskAlert:          disk.LowDiskAlert,
			Summary:               formatAuditSummary(mode, totalFreed, totalReclaimable, skippedTotal),
		}
		_ = AppendAudit(s.hooks.BaseDir, entry)
		report.LastRunAt = entry.Timestamp
		report.LastAuditSummary = entry.Summary
	} else if last, ok := ReadLastAudit(s.hooks.BaseDir); ok {
		report.LastRunAt = last.Timestamp
		report.LastAuditSummary = last.Summary
	}
	return report, nil
}

func (s *Scheduler) runIdleSessionReclaim(cfg protocol.MaintenanceConfig, apply bool) protocol.MaintenanceCategoryReport {
	cat := protocol.MaintenanceCategoryReport{
		Layer:    "L5",
		ID:       "idle_sessions",
		Label:    "空闲引擎/MCP 会话回收",
		SafeAuto: true,
		Items:    []protocol.MaintenanceItem{},
	}
	if !apply {
		return cat
	}
	if s.hooks.ReapIdleSessions == nil {
		return cat
	}
	if s.hasActiveTurns() {
		cat.SkippedCount++
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: "sessions", Action: "skipped", Reason: "active_turns_in_flight",
		})
		return cat
	}
	reaped := s.hooks.ReapIdleSessions(time.Duration(cfg.IdleSessionTTLMinutes) * time.Minute)
	if reaped > 0 {
		cat.ItemCount = reaped
		cat.Items = append(cat.Items, protocol.MaintenanceItem{
			Path: "sessions", Action: "freed", Reason: "idle_sessions_reaped",
		})
	}
	return cat
}
