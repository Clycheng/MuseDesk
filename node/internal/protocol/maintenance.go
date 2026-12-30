package protocol

const (
	CmdMaintenanceStatus       = "maintenance.status"
	CmdMaintenanceDryRun       = "maintenance.dry_run"
	CmdMaintenanceRun          = "maintenance.run"
	CmdMaintenanceConfigUpdate = "maintenance.config.update"

	EvtMaintenanceState        = "maintenance.state"
	EvtMaintenanceDryRunResult = "maintenance.dry_run.result"
	EvtMaintenanceRunResult    = "maintenance.run.result"
	EvtMaintenanceConfigResult = "maintenance.config.result"
)

const (
	DefaultMaintenanceIntervalHours = 24
	DefaultMaintenanceIdleTTLMin    = 30
	DefaultMaintenanceWorktreeDays  = 7
	DefaultMaintenanceArtifactDays  = 7
	LowDiskThresholdPercent         = 15.0
	LowDiskThresholdBytes           = int64(20) * 1024 * 1024 * 1024 // 20 GiB
)

// MaintenanceConfig controls automatic and manual self-maintenance behavior.
type MaintenanceConfig struct {
	AutoEnabled           bool `json:"autoEnabled"`
	IntervalHours         int  `json:"intervalHours"`
	IdleSessionTTLMinutes int  `json:"idleSessionTTLMinutes"`
	WorktreeTTLDays       int  `json:"worktreeTTLDays"`
	ArtifactTTLDays       int  `json:"artifactTTLDays"`
	OptInDevCaches        bool `json:"optInDevCaches"`
}

// DefaultMaintenanceConfig returns the safe production defaults (L4 dev caches opt-in disabled).
func DefaultMaintenanceConfig() MaintenanceConfig {
	return MaintenanceConfig{
		AutoEnabled:           true,
		IntervalHours:         DefaultMaintenanceIntervalHours,
		IdleSessionTTLMinutes: DefaultMaintenanceIdleTTLMin,
		WorktreeTTLDays:       DefaultMaintenanceWorktreeDays,
		ArtifactTTLDays:       DefaultMaintenanceArtifactDays,
		OptInDevCaches:        false,
	}
}

// Normalize clamps out-of-range fields to safe bounded defaults.
func (c MaintenanceConfig) Normalize() MaintenanceConfig {
	if c.IntervalHours < 1 {
		c.IntervalHours = DefaultMaintenanceIntervalHours
	}
	if c.IntervalHours > 168 {
		c.IntervalHours = 168
	}
	if c.IdleSessionTTLMinutes < 5 {
		c.IdleSessionTTLMinutes = DefaultMaintenanceIdleTTLMin
	}
	if c.IdleSessionTTLMinutes > 1440 {
		c.IdleSessionTTLMinutes = 1440
	}
	if c.WorktreeTTLDays < 1 {
		c.WorktreeTTLDays = DefaultMaintenanceWorktreeDays
	}
	if c.WorktreeTTLDays > 90 {
		c.WorktreeTTLDays = 90
	}
	if c.ArtifactTTLDays < 1 {
		c.ArtifactTTLDays = DefaultMaintenanceArtifactDays
	}
	if c.ArtifactTTLDays > 90 {
		c.ArtifactTTLDays = 90
	}
	return c
}

// DiskPartitionStatus reports free space on the partition hosting $MUSEDESK_HOME.
type DiskPartitionStatus struct {
	Path         string  `json:"path"`
	TotalBytes   int64   `json:"totalBytes"`
	FreeBytes    int64   `json:"freeBytes"`
	FreePercent  float64 `json:"freePercent"`
	LowDiskAlert bool    `json:"lowDiskAlert"`
}

// MaintenanceItem describes one inspected, reclaimed, or skipped target.
type MaintenanceItem struct {
	Path      string `json:"path"`
	SizeBytes int64  `json:"sizeBytes"`
	Action    string `json:"action"` // "reclaimable" | "freed" | "skipped"
	Reason    string `json:"reason,omitempty"`
}

// MaintenanceCategoryReport aggregates results for one layer (L1-L5).
type MaintenanceCategoryReport struct {
	Layer            string            `json:"layer"` // "L1" | "L2" | "L3" | "L4" | "L5"
	ID               string            `json:"id"`
	Label            string            `json:"label"`
	SafeAuto         bool              `json:"safeAuto"`
	ItemCount        int               `json:"itemCount"`
	ReclaimableBytes int64             `json:"reclaimableBytes"`
	FreedBytes       int64             `json:"freedBytes"`
	SkippedCount     int               `json:"skippedCount"`
	Items            []MaintenanceItem `json:"items"`
}

// MaintenanceReport is the unified payload for CLI JSON and Web/Desktop WS responses.
type MaintenanceReport struct {
	Mode                  string                      `json:"mode"` // "status" | "dry_run" | "clean"
	GeneratedAt           int64                       `json:"generatedAt"`
	ManagedBytes          int64                       `json:"managedBytes"`
	TotalReclaimableBytes int64                       `json:"totalReclaimableBytes"`
	TotalFreedBytes       int64                       `json:"totalFreedBytes"`
	Disk                  DiskPartitionStatus         `json:"disk"`
	Config                MaintenanceConfig           `json:"config"`
	Categories            []MaintenanceCategoryReport `json:"categories"`
	LastRunAt             int64                       `json:"lastRunAt"`
	LastAuditSummary      string                      `json:"lastAuditSummary,omitempty"`
}

// MaintenanceAuditEntry is appended to <baseDir>/logs/maintenance-audit.jsonl.
type MaintenanceAuditEntry struct {
	Timestamp             int64  `json:"timestamp"`
	Mode                  string `json:"mode"`
	Trigger               string `json:"trigger"` // "manual" | "scheduled" | "cli"
	TotalReclaimableBytes int64  `json:"totalReclaimableBytes"`
	TotalFreedBytes       int64  `json:"totalFreedBytes"`
	SkippedTotal          int    `json:"skippedTotal"`
	LowDiskAlert          bool   `json:"lowDiskAlert"`
	Summary               string `json:"summary"`
}
