package storage

import (
	"strings"
	"sync/atomic"
	"time"
)

const (
	MemoryStatusActive   = "active"
	MemoryStatusArchived = "archived"
)

func NormalizeMemoryStatus(status string) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case MemoryStatusArchived:
		return MemoryStatusArchived
	default:
		return MemoryStatusActive
	}
}

type MemoryItem struct {
	ID          string `json:"id"`
	ThreadID    string `json:"threadId"`
	WorkspaceID string `json:"workspaceId,omitempty"`
	AgentID     string `json:"agentId,omitempty"`
	Slot        string `json:"slot"`
	Content     string `json:"content"`
	Source      string `json:"source"`
	Locked      bool   `json:"locked"`
	Stale       bool   `json:"stale"`
	Status      string `json:"status"` // "active" | "archived"
	FilePath    string `json:"filePath,omitempty"`
	FileHash    string `json:"fileHash,omitempty"`
	RefSeq      int    `json:"refSeq,omitempty"`
	CreatedAt   int64  `json:"createdAt"`
	UpdatedAt   int64  `json:"updatedAt"`
}

type SessionEpoch struct {
	ID              string  `json:"id"`
	ThreadID        string  `json:"threadId"`
	AgentID         string  `json:"agentId,omitempty"`
	Engine          string  `json:"engine"`
	EpochNum        int     `json:"epochNum"`
	NativeSessionID string  `json:"nativeSessionId,omitempty"`
	Reason          string  `json:"reason"`
	ContextPercent  float64 `json:"contextPercent"`
	CarriedCount    int     `json:"carriedCount"`
	SummaryText     string  `json:"summaryText,omitempty"`
	CreatedAt       int64   `json:"createdAt"`
}

type ThreadMemoryConfig struct {
	ThreadID              string `json:"threadId"`
	AutoHandoff           bool   `json:"autoHandoff"`
	SoftThreshold         int    `json:"softThreshold"`
	HardThreshold         int    `json:"hardThreshold"`
	CompactionRescues     int    `json:"compactionRescues"`
	LastHandoffMsgCount   int    `json:"lastHandoffMsgCount"`
	LastHeartbeatMsgCount int    `json:"lastHeartbeatMsgCount"`
	LastHandoffAt         int64  `json:"lastHandoffAt"`
}

var lastMemoryNano atomic.Int64

func nextMemoryNano() int64 {
	for {
		now := time.Now().UnixNano()
		prev := lastMemoryNano.Load()
		next := now
		if next <= prev {
			next = prev + 1
		}
		if lastMemoryNano.CompareAndSwap(prev, next) {
			return next
		}
	}
}

func (s *Store) initMemoryTables() error {
	if s == nil || s.db == nil {
		return nil
	}
	schema := `
CREATE TABLE IF NOT EXISTS memory_items (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT '',
  agent_id TEXT NOT NULL DEFAULT '',
  slot TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  locked INTEGER NOT NULL DEFAULT 0,
  stale INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  file_path TEXT NOT NULL DEFAULT '',
  file_hash TEXT NOT NULL DEFAULT '',
  ref_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_memory_items_thread ON memory_items(thread_id, slot, locked DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS session_epochs (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  agent_id TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL DEFAULT '',
  epoch_num INTEGER NOT NULL DEFAULT 1,
  native_session_id TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  context_percent REAL NOT NULL DEFAULT 0,
  carried_count INTEGER NOT NULL DEFAULT 0,
  summary_text TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_session_epochs_thread ON session_epochs(thread_id, epoch_num DESC);

CREATE TABLE IF NOT EXISTS thread_memory_config (
  thread_id TEXT PRIMARY KEY,
  auto_handoff INTEGER NOT NULL DEFAULT 1,
  soft_threshold INTEGER NOT NULL DEFAULT 70,
  hard_threshold INTEGER NOT NULL DEFAULT 78,
  compaction_rescues INTEGER NOT NULL DEFAULT 0,
  last_handoff_msg_count INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_msg_count INTEGER NOT NULL DEFAULT 0,
  last_handoff_at INTEGER NOT NULL DEFAULT 0
);
`
	if _, err := s.db.Exec(schema); err != nil {
		return err
	}
	// Idempotent column migration for existing databases.
	_, _ = s.db.Exec(`ALTER TABLE memory_items ADD COLUMN status TEXT NOT NULL DEFAULT 'active'`)
	_, _ = s.db.Exec(`ALTER TABLE thread_memory_config ADD COLUMN last_handoff_at INTEGER NOT NULL DEFAULT 0`)
	_, _ = s.db.Exec(`CREATE INDEX IF NOT EXISTS idx_memory_items_ws_status ON memory_items(workspace_id, status, updated_at DESC)`)
	return nil
}

func normalizeMemoryContent(s string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(s)), " "))
}

func normalizeMemorySlot(slot string) string {
	switch strings.ToLower(strings.TrimSpace(slot)) {
	case "constraint", "constraints", "locked_constraint", "locked_constraints", "rule", "rules":
		return "constraint"
	case "decision", "decisions":
		return "decision"
	case "dead_end", "dead_ends", "deadend", "deadends", "avoid":
		return "dead_end"
	case "working_set", "working_sets", "workingset", "workingsets", "file", "files":
		return "working_set"
	case "fact", "facts":
		return "fact"
	case "cursor", "cursors", "next", "next_step", "progress", "todo":
		return "cursor"
	default:
		return strings.ToLower(strings.TrimSpace(slot))
	}
}

// CanonicalMemorySlot normalizes slot names (including legacy plurals/aliases) to the
// canonical singular enum shared across backend storage, MCP, and frontend UI.
func CanonicalMemorySlot(slot string) string {
	return normalizeMemorySlot(slot)
}

func isAutoMemorySource(source string) bool {
	low := strings.ToLower(strings.TrimSpace(source))
	return !(strings.HasPrefix(low, "user") || low == "manual")
}

func memorySourceRank(source string) int {
	low := strings.ToLower(strings.TrimSpace(source))
	switch low {
	case "user_locked":
		return 4
	case "user", "user_explicit", "manual":
		return 3
	case "tool_verified":
		return 2
	default:
		if strings.HasPrefix(low, "user") {
			return 3
		}
		return 1
	}
}

func scanMemoryItem(scanner interface{ Scan(dest ...any) error }) (MemoryItem, error) {
	var m MemoryItem
	var locked, stale int
	var status string
	err := scanner.Scan(
		&m.ID, &m.ThreadID, &m.WorkspaceID, &m.AgentID, &m.Slot, &m.Content, &m.Source,
		&locked, &stale, &status, &m.FilePath, &m.FileHash, &m.RefSeq, &m.CreatedAt, &m.UpdatedAt,
	)
	if err != nil {
		return m, err
	}
	m.Slot = normalizeMemorySlot(m.Slot)
	m.Locked = locked != 0
	m.Stale = stale != 0
	m.Status = NormalizeMemoryStatus(status)
	return m, nil
}

// WorkspaceStyleThreadID returns the synthetic thread ID storing workspace-level
// rules and style constraints for an explicit workspace (including __general__),
// or "" for empty/"all"/"ws_shared" scopes.
func WorkspaceStyleThreadID(workspaceID string) string {
	ws := strings.TrimSpace(workspaceID)
	if ws == "" || strings.EqualFold(ws, "all") || strings.EqualFold(ws, LegacySharedWSID) {
		return ""
	}
	if ws == GeneralWorkspaceID {
		return "ws-style-" + GeneralWorkspaceID
	}
	return "ws-style-" + ws
}
