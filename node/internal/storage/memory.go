package storage

import (
	"context"
	"database/sql"
	"fmt"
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
	_, err := s.db.Exec(schema)
	if err != nil {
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

func (s *Store) ListMemoryItems(threadID string) ([]MemoryItem, error) {
	out := make([]MemoryItem, 0)
	if s == nil || threadID == "" {
		return out, nil
	}
	rows, err := s.db.Query(`
SELECT id, thread_id, workspace_id, agent_id, slot, content, source,
       locked, stale, COALESCE(status, 'active'), file_path, file_hash, ref_seq, created_at, updated_at
FROM memory_items
WHERE thread_id = ?
ORDER BY slot ASC, locked DESC, updated_at DESC`, threadID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		m, err := scanMemoryItem(rows)
		if err == nil {
			out = append(out, m)
		}
	}
	return out, rows.Err()
}

// ListActiveMemoryItems returns only non-archived memory items for prompt injection and MCP reads.
func (s *Store) ListActiveMemoryItems(threadID string) ([]MemoryItem, error) {
	out := make([]MemoryItem, 0)
	if s == nil || threadID == "" {
		return out, nil
	}
	rows, err := s.db.Query(`
SELECT id, thread_id, workspace_id, agent_id, slot, content, source,
       locked, stale, COALESCE(status, 'active'), file_path, file_hash, ref_seq, created_at, updated_at
FROM memory_items
WHERE thread_id = ? AND COALESCE(status, 'active') != 'archived'
ORDER BY slot ASC, locked DESC, updated_at DESC`, threadID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		m, err := scanMemoryItem(rows)
		if err == nil {
			out = append(out, m)
		}
	}
	return out, rows.Err()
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

// GetMemoryItemByID loads a single memory item by primary key.
func (s *Store) GetMemoryItemByID(id string) (*MemoryItem, error) {
	return s.getMemoryItemByID(strings.TrimSpace(id))
}

// ListEffectiveMemoryItems returns thread memory items merged with any workspace-level
// one-way copied style rules (`ws-style-<workspaceID>`) for independent workspaces.
// Thread-local items always take precedence over workspace style rules with the same slot/content.
func (s *Store) ListEffectiveMemoryItems(threadID, workspaceID string, activeOnly bool) ([]MemoryItem, error) {
	var base []MemoryItem
	var err error
	if activeOnly {
		base, err = s.ListActiveMemoryItems(threadID)
	} else {
		base, err = s.ListMemoryItems(threadID)
	}
	if err != nil {
		return base, err
	}
	ws := strings.TrimSpace(workspaceID)
	styleTID := WorkspaceStyleThreadID(ws)
	if styleTID == "" || styleTID == strings.TrimSpace(threadID) {
		return base, nil
	}
	var styleItems []MemoryItem
	if activeOnly {
		styleItems, err = s.ListActiveMemoryItems(styleTID)
	} else {
		styleItems, err = s.ListMemoryItems(styleTID)
	}
	if err != nil || len(styleItems) == 0 {
		return base, nil
	}
	seen := make(map[string]bool, len(base))
	for _, it := range base {
		seen[it.Slot+"\x00"+normalizeMemoryContent(it.Content)] = true
	}
	out := make([]MemoryItem, 0, len(base)+len(styleItems))
	out = append(out, base...)
	for _, st := range styleItems {
		if strings.TrimSpace(st.WorkspaceID) != ws {
			continue
		}
		key := st.Slot + "\x00" + normalizeMemoryContent(st.Content)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, st)
	}
	return out, nil
}

func (s *Store) getMemoryItemByID(id string) (*MemoryItem, error) {
	if s == nil || id == "" {
		return nil, nil
	}
	row := s.db.QueryRow(`
SELECT id, thread_id, workspace_id, agent_id, slot, content, source,
       locked, stale, COALESCE(status, 'active'), file_path, file_hash, ref_seq, created_at, updated_at
FROM memory_items
WHERE id = ?`, id)
	m, err := scanMemoryItem(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

func (s *Store) UpsertMemoryItem(item MemoryItem) (MemoryItem, error) {
	if s == nil {
		return item, nil
	}
	item.ThreadID = strings.TrimSpace(item.ThreadID)
	item.Slot = normalizeMemorySlot(item.Slot)
	item.Content = strings.TrimSpace(item.Content)
	item.Source = strings.TrimSpace(item.Source)
	if strings.EqualFold(item.Source, "user_locked") {
		item.Locked = true
	}
	if item.ThreadID == "" || item.Slot == "" || item.Content == "" {
		return item, fmt.Errorf("threadId, slot, and content are required")
	}

	now := time.Now().UnixMilli()
	autoSrc := isAutoMemorySource(item.Source)

	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return item, err
	}
	defer func() { _ = tx.Rollback() }()

	var existing *MemoryItem
	if item.ID != "" {
		row := tx.QueryRow(`
SELECT id, thread_id, workspace_id, agent_id, slot, content, source,
       locked, stale, COALESCE(status, 'active'), file_path, file_hash, ref_seq, created_at, updated_at
FROM memory_items
WHERE id = ?`, item.ID)
		m, serr := scanMemoryItem(row)
		if serr != nil && serr != sql.ErrNoRows {
			return item, serr
		}
		if serr == nil {
			existing = &m
		}
	}

	// Deduplicate by (thread_id, canonical slot, normalized content) for auto/tool items
	// and unconditionally for constraints so duplicate hard rules can never accumulate.
	if existing == nil && (autoSrc || item.Slot == "constraint") {
		norm := normalizeMemoryContent(item.Content)
		rows, qerr := tx.Query(`
SELECT id, thread_id, workspace_id, agent_id, slot, content, source,
       locked, stale, COALESCE(status, 'active'), file_path, file_hash, ref_seq, created_at, updated_at
FROM memory_items
WHERE thread_id = ?
ORDER BY locked DESC, updated_at DESC`, item.ThreadID)
		if qerr != nil {
			return item, qerr
		}
		for rows.Next() {
			cand, serr := scanMemoryItem(rows)
			if serr == nil && cand.Slot == item.Slot && normalizeMemoryContent(cand.Content) == norm {
				c := cand
				existing = &c
				break
			}
		}
		rerr := rows.Err()
		_ = rows.Close()
		if rerr != nil {
			return item, rerr
		}
	}

	if existing != nil {
		item.ID = existing.ID
		if existing.CreatedAt > 0 {
			item.CreatedAt = existing.CreatedAt
		} else if item.CreatedAt == 0 {
			item.CreatedAt = now
		}
		if now <= existing.UpdatedAt {
			now = existing.UpdatedAt + 1
		}
		item.UpdatedAt = now
		existingRank := memorySourceRank(existing.Source)
		incomingRank := memorySourceRank(item.Source)
		if autoSrc {
			if existing.Locked {
				item.Locked = true
				item.Content = existing.Content
				item.Slot = existing.Slot
			}
			if existingRank > incomingRank {
				item.Source = existing.Source
				item.Content = existing.Content
			}
		} else {
			if existingRank > incomingRank && existing.Locked && item.Locked {
				item.Source = existing.Source
			}
		}
		if item.WorkspaceID == "" {
			item.WorkspaceID = existing.WorkspaceID
		}
		if item.AgentID == "" {
			item.AgentID = existing.AgentID
		}
		if item.FilePath == "" {
			item.FilePath = existing.FilePath
		}
		if item.FileHash == "" {
			item.FileHash = existing.FileHash
		}
		if item.RefSeq == 0 {
			item.RefSeq = existing.RefSeq
		}
		if item.Status == "" {
			item.Status = existing.Status
		}
		item.Status = NormalizeMemoryStatus(item.Status)
		// Never silently reactivate a user-archived item from auto extraction.
		if autoSrc && existing.Status == MemoryStatusArchived {
			item.Status = MemoryStatusArchived
		}
		if _, err := tx.Exec(`
UPDATE memory_items
SET thread_id = ?, workspace_id = ?, agent_id = ?, slot = ?, content = ?, source = ?,
    locked = ?, stale = ?, status = ?, file_path = ?, file_hash = ?, ref_seq = ?, created_at = ?, updated_at = ?
WHERE id = ?`,
			item.ThreadID, item.WorkspaceID, item.AgentID, item.Slot, item.Content, item.Source,
			boolToInt(item.Locked), boolToInt(item.Stale), item.Status, item.FilePath, item.FileHash, item.RefSeq,
			item.CreatedAt, item.UpdatedAt, item.ID,
		); err != nil {
			return item, err
		}
		if err := tx.Commit(); err != nil {
			return item, err
		}
		s.upsertMemoryItemFTS(item)
		return item, nil
	}

	if item.ID == "" {
		item.ID = fmt.Sprintf("mem_%d", nextMemoryNano())
	}
	item.Status = NormalizeMemoryStatus(item.Status)
	if item.CreatedAt == 0 {
		item.CreatedAt = now
	}
	item.UpdatedAt = now

	if _, err := tx.Exec(`
INSERT INTO memory_items(
  id, thread_id, workspace_id, agent_id, slot, content, source,
  locked, stale, status, file_path, file_hash, ref_seq, created_at, updated_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		item.ID, item.ThreadID, item.WorkspaceID, item.AgentID, item.Slot, item.Content, item.Source,
		boolToInt(item.Locked), boolToInt(item.Stale), item.Status, item.FilePath, item.FileHash, item.RefSeq,
		item.CreatedAt, item.UpdatedAt,
	); err != nil {
		return item, err
	}
	if err := tx.Commit(); err != nil {
		return item, err
	}
	s.upsertMemoryItemFTS(item)
	return item, nil
}

func (s *Store) DeleteMemoryItem(threadID, id string) error {
	if s == nil || id == "" {
		return nil
	}
	var err error
	if threadID != "" {
		_, err = s.db.Exec(`DELETE FROM memory_items WHERE thread_id = ? AND id = ?`, threadID, id)
	} else {
		_, err = s.db.Exec(`DELETE FROM memory_items WHERE id = ?`, id)
	}
	if err == nil {
		s.deleteFTS("memory_item", id)
	}
	return err
}

// SetMemoryItemStatus toggles a memory item between "active" and "archived" and updates FTS5.
func (s *Store) SetMemoryItemStatus(threadID, id, status string) error {
	if s == nil || id == "" {
		return nil
	}
	st := NormalizeMemoryStatus(status)
	now := time.Now().UnixMilli()
	var err error
	if threadID != "" {
		_, err = s.db.Exec(`UPDATE memory_items SET status = ?, updated_at = ? WHERE thread_id = ? AND id = ?`, st, now, threadID, id)
	} else {
		_, err = s.db.Exec(`UPDATE memory_items SET status = ?, updated_at = ? WHERE id = ?`, st, now, id)
	}
	if err != nil {
		return err
	}
	if st == MemoryStatusArchived {
		s.deleteFTS("memory_item", id)
	} else if m, gerr := s.getMemoryItemByID(id); gerr == nil && m != nil {
		s.upsertMemoryItemFTS(*m)
	}
	return nil
}

// CopyWorkspaceStyleSnapshot performs a one-way static snapshot copy of active constraint/style
// memory items from srcWorkspaceID into dstWorkspaceID (zero live link afterwards).
func (s *Store) CopyWorkspaceStyleSnapshot(srcWorkspaceID, dstWorkspaceID, dstThreadID string) (int, error) {
	src := strings.TrimSpace(srcWorkspaceID)
	dst := strings.TrimSpace(dstWorkspaceID)
	if s == nil {
		return 0, nil
	}
	if src == "" || dst == "" || strings.EqualFold(src, "all") || strings.EqualFold(dst, "all") {
		return 0, fmt.Errorf("explicit source and target workspace IDs are required (cannot be empty or \"all\")")
	}
	if src == dst {
		return 0, nil
	}
	targetThread := strings.TrimSpace(dstThreadID)
	if targetThread == "" {
		targetThread = WorkspaceStyleThreadID(dst)
		if targetThread == "" {
			return 0, fmt.Errorf("target workspace %q cannot store workspace-level style snapshots without an explicit targetThreadId", dst)
		}
	}
	wsCond, wsArgs := workspaceSQLCondition("m.workspace_id", src)
	if wsCond == "" {
		return 0, fmt.Errorf("invalid source workspace %q", src)
	}
	rows, err := s.db.Query(fmt.Sprintf(`
SELECT m.id, m.thread_id, m.workspace_id, m.agent_id, m.slot, m.content, m.source,
       m.locked, m.stale, COALESCE(m.status, 'active'), m.file_path, m.file_hash, m.ref_seq, m.created_at, m.updated_at,
       COALESCE(t.workspace_path, '')
FROM memory_items m
LEFT JOIN threads t ON t.id = m.thread_id
WHERE %s AND m.slot = 'constraint' AND COALESCE(m.status, 'active') != 'archived'
ORDER BY m.locked DESC, m.updated_at DESC
LIMIT 100`, wsCond), wsArgs...)
	if err != nil {
		return 0, err
	}
	var srcItems []MemoryItem
	seen := map[string]bool{}
	for rows.Next() {
		var m MemoryItem
		var locked, stale int
		var threadWSPath string
		if serr := rows.Scan(
			&m.ID, &m.ThreadID, &m.WorkspaceID, &m.AgentID, &m.Slot, &m.Content, &m.Source,
			&locked, &stale, &m.Status, &m.FilePath, &m.FileHash, &m.RefSeq, &m.CreatedAt, &m.UpdatedAt, &threadWSPath,
		); serr == nil {
			m.Locked = locked != 0
			m.Stale = stale != 0
			m.Status = NormalizeMemoryStatus(m.Status)
			if !recordMatchesWorkspaceScope(src, m.WorkspaceID, threadWSPath) {
				continue
			}
			norm := normalizeMemoryContent(m.Content)
			if norm != "" && !seen[norm] {
				seen[norm] = true
				srcItems = append(srcItems, m)
				if len(srcItems) >= 20 {
					break
				}
			}
		}
	}
	_ = rows.Close()

	copied := 0
	for _, m := range srcItems {
		_, uerr := s.UpsertMemoryItem(MemoryItem{
			ThreadID:    targetThread,
			WorkspaceID: strings.TrimSpace(dstWorkspaceID),
			Slot:        "constraint",
			Content:     m.Content,
			Source:      "style_template_copy",
			Locked:      m.Locked,
			Status:      MemoryStatusActive,
		})
		if uerr == nil {
			copied++
		}
	}
	return copied, nil
}

func (s *Store) SetMemoryItemLocked(threadID, id string, locked bool) error {
	if s == nil || id == "" {
		return nil
	}
	now := time.Now().UnixMilli()
	if threadID != "" {
		_, err := s.db.Exec(`UPDATE memory_items SET locked = ?, updated_at = ? WHERE thread_id = ? AND id = ?`, boolToInt(locked), now, threadID, id)
		return err
	}
	_, err := s.db.Exec(`UPDATE memory_items SET locked = ?, updated_at = ? WHERE id = ?`, boolToInt(locked), now, id)
	return err
}

func (s *Store) SetMemoryItemStale(threadID, id string, stale bool) error {
	if s == nil || id == "" {
		return nil
	}
	now := time.Now().UnixMilli()
	if threadID != "" {
		_, err := s.db.Exec(`UPDATE memory_items SET stale = ?, updated_at = ? WHERE thread_id = ? AND id = ?`, boolToInt(stale), now, threadID, id)
		return err
	}
	_, err := s.db.Exec(`UPDATE memory_items SET stale = ?, updated_at = ? WHERE id = ?`, boolToInt(stale), now, id)
	return err
}

func (s *Store) ClearThreadMemory(threadID string, keepLocked bool) error {
	if s == nil || threadID == "" {
		return nil
	}
	if keepLocked {
		if s.hasFTS {
			_, _ = s.db.Exec(`DELETE FROM memory_fts WHERE kind = 'memory_item' AND item_id IN (SELECT id FROM memory_items WHERE thread_id = ? AND locked = 0)`, threadID)
		}
		if s.hasTrigramFTS {
			_, _ = s.db.Exec(`DELETE FROM memory_fts_trigram WHERE kind = 'memory_item' AND item_id IN (SELECT id FROM memory_items WHERE thread_id = ? AND locked = 0)`, threadID)
		}
		_, err := s.db.Exec(`DELETE FROM memory_items WHERE thread_id = ? AND locked = 0`, threadID)
		return err
	}
	if s.hasFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts WHERE kind = 'memory_item' AND item_id IN (SELECT id FROM memory_items WHERE thread_id = ?)`, threadID)
	}
	if s.hasTrigramFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts_trigram WHERE kind = 'memory_item' AND item_id IN (SELECT id FROM memory_items WHERE thread_id = ?)`, threadID)
	}
	_, err := s.db.Exec(`DELETE FROM memory_items WHERE thread_id = ?`, threadID)
	return err
}

func (s *Store) AppendSessionEpoch(ep SessionEpoch) (SessionEpoch, error) {
	if s == nil {
		return ep, nil
	}
	ep.ThreadID = strings.TrimSpace(ep.ThreadID)
	if ep.ThreadID == "" {
		return ep, fmt.Errorf("threadId is required")
	}
	if ep.ID == "" {
		ep.ID = fmt.Sprintf("ep_%d", nextMemoryNano())
	}
	if ep.CreatedAt == 0 {
		ep.CreatedAt = time.Now().UnixMilli()
	}
	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return ep, err
	}
	defer func() { _ = tx.Rollback() }()

	if ep.EpochNum <= 0 {
		var maxNum int
		if err := tx.QueryRow(`SELECT COALESCE(MAX(epoch_num), 0) FROM session_epochs WHERE thread_id = ?`, ep.ThreadID).Scan(&maxNum); err != nil {
			return ep, err
		}
		ep.EpochNum = maxNum + 1
	}
	if _, err := tx.Exec(`
INSERT INTO session_epochs(
  id, thread_id, agent_id, engine, epoch_num, native_session_id,
  reason, context_percent, carried_count, summary_text, created_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		ep.ID, ep.ThreadID, ep.AgentID, ep.Engine, ep.EpochNum, ep.NativeSessionID,
		ep.Reason, ep.ContextPercent, ep.CarriedCount, ep.SummaryText, ep.CreatedAt,
	); err != nil {
		return ep, err
	}
	if err := tx.Commit(); err != nil {
		return ep, err
	}
	return ep, nil
}

func (s *Store) ListSessionEpochs(threadID string, limit int) ([]SessionEpoch, error) {
	out := make([]SessionEpoch, 0)
	if s == nil || threadID == "" {
		return out, nil
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(`
SELECT id, thread_id, agent_id, engine, epoch_num, native_session_id,
       reason, context_percent, carried_count, summary_text, created_at
FROM session_epochs
WHERE thread_id = ?
ORDER BY epoch_num DESC, created_at DESC
LIMIT ?`, threadID, limit)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var ep SessionEpoch
		if err := rows.Scan(
			&ep.ID, &ep.ThreadID, &ep.AgentID, &ep.Engine, &ep.EpochNum, &ep.NativeSessionID,
			&ep.Reason, &ep.ContextPercent, &ep.CarriedCount, &ep.SummaryText, &ep.CreatedAt,
		); err == nil {
			out = append(out, ep)
		}
	}
	return out, rows.Err()
}

func (s *Store) GetThreadMemoryConfig(threadID string) (ThreadMemoryConfig, error) {
	cfg := ThreadMemoryConfig{
		ThreadID:      threadID,
		AutoHandoff:   true,
		SoftThreshold: 70,
		HardThreshold: 78,
	}
	if s == nil || threadID == "" {
		return cfg, nil
	}
	var autoHandoff int
	err := s.db.QueryRow(`
SELECT thread_id, auto_handoff, soft_threshold, hard_threshold,
       compaction_rescues, last_handoff_msg_count, last_heartbeat_msg_count,
       COALESCE(last_handoff_at, 0)
FROM thread_memory_config
WHERE thread_id = ?`, threadID).Scan(
		&cfg.ThreadID, &autoHandoff, &cfg.SoftThreshold, &cfg.HardThreshold,
		&cfg.CompactionRescues, &cfg.LastHandoffMsgCount, &cfg.LastHeartbeatMsgCount,
		&cfg.LastHandoffAt,
	)
	if err == sql.ErrNoRows {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	cfg.AutoHandoff = autoHandoff != 0
	if cfg.SoftThreshold <= 0 {
		cfg.SoftThreshold = 70
	}
	if cfg.HardThreshold <= 0 {
		cfg.HardThreshold = 78
	}
	return cfg, nil
}

func (s *Store) SaveThreadMemoryConfig(cfg ThreadMemoryConfig) error {
	if s == nil {
		return nil
	}
	cfg.ThreadID = strings.TrimSpace(cfg.ThreadID)
	if cfg.ThreadID == "" {
		return fmt.Errorf("threadId is required")
	}
	if cfg.SoftThreshold <= 0 {
		cfg.SoftThreshold = 70
	}
	if cfg.HardThreshold <= 0 {
		cfg.HardThreshold = 78
	}
	_, err := s.db.Exec(`
INSERT INTO thread_memory_config(
  thread_id, auto_handoff, soft_threshold, hard_threshold,
  compaction_rescues, last_handoff_msg_count, last_heartbeat_msg_count, last_handoff_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(thread_id) DO UPDATE SET
  auto_handoff = excluded.auto_handoff,
  soft_threshold = excluded.soft_threshold,
  hard_threshold = excluded.hard_threshold,
  compaction_rescues = excluded.compaction_rescues,
  last_handoff_msg_count = excluded.last_handoff_msg_count,
  last_heartbeat_msg_count = excluded.last_heartbeat_msg_count,
  last_handoff_at = excluded.last_handoff_at`,
		cfg.ThreadID, boolToInt(cfg.AutoHandoff), cfg.SoftThreshold, cfg.HardThreshold,
		cfg.CompactionRescues, cfg.LastHandoffMsgCount, cfg.LastHeartbeatMsgCount, cfg.LastHandoffAt,
	)
	return err
}

// GetThreadMessagesRange returns 1-based indexed messages in [centerSeq-window, centerSeq+window]
// along with the total message count in the thread, for exact virtual-memory lazy hydration.
func (s *Store) GetThreadMessagesRange(threadID string, centerSeq int, window int) ([]MessageRow, int, error) {
	out := make([]MessageRow, 0)
	if s == nil || threadID == "" {
		return out, 0, nil
	}
	if window < 0 {
		window = 0
	}
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE thread_id = ?`, threadID).Scan(&total); err != nil {
		return out, 0, err
	}
	if total == 0 {
		return out, 0, nil
	}

	startSeq := centerSeq - window
	if startSeq < 1 {
		startSeq = 1
	}
	endSeq := centerSeq + window
	if endSeq > total {
		endSeq = total
	}
	if startSeq > endSeq || startSeq > total || endSeq < 1 {
		return out, total, nil
	}

	offset := startSeq - 1
	limit := endSeq - startSeq + 1
	rows, err := s.db.Query(`
SELECT thread_id, sender, engine, text, steps,
       COALESCE(attachments_json, '[]'), COALESCE(citations_json, '[]'),
       COALESCE(relay_meta_json, ''), COALESCE(relay_receipts_json, '[]'), ts
FROM messages
WHERE thread_id = ?
ORDER BY id ASC
LIMIT ? OFFSET ?`, threadID, limit, offset)
	if err != nil {
		return out, total, err
	}
	defer rows.Close()
	for rows.Next() {
		var m MessageRow
		if err := rows.Scan(&m.ThreadID, &m.From, &m.Engine, &m.Text, &m.Steps, &m.AttachmentsJSON, &m.CitationsJSON, &m.RelayMetaJSON, &m.RelayReceiptsJSON, &m.TS); err == nil {
			out = append(out, m)
		}
	}
	return out, total, rows.Err()
}
