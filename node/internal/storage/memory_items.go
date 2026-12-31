package storage

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"
)

const memoryItemSelectCols = `id, thread_id, workspace_id, agent_id, slot, content, source,
       locked, stale, COALESCE(status, 'active'), file_path, file_hash, ref_seq, created_at, updated_at`

func (s *Store) listMemoryItemsByThread(threadID string, activeOnly bool) ([]MemoryItem, error) {
	out := make([]MemoryItem, 0)
	if s == nil || threadID == "" {
		return out, nil
	}
	filter := ""
	if activeOnly {
		filter = " AND COALESCE(status, 'active') != 'archived'"
	}
	rows, err := s.db.Query(`SELECT `+memoryItemSelectCols+` FROM memory_items WHERE thread_id = ?`+filter+` ORDER BY slot ASC, locked DESC, updated_at DESC`, threadID)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if m, err := scanMemoryItem(rows); err == nil {
			out = append(out, m)
		}
	}
	return out, rows.Err()
}

func (s *Store) ListMemoryItems(threadID string) ([]MemoryItem, error) {
	return s.listMemoryItemsByThread(threadID, false)
}

// ListActiveMemoryItems returns only non-archived memory items for prompt injection and MCP reads.
func (s *Store) ListActiveMemoryItems(threadID string) ([]MemoryItem, error) {
	return s.listMemoryItemsByThread(threadID, true)
}

// GetMemoryItemByID loads a single memory item by primary key.
func (s *Store) GetMemoryItemByID(id string) (*MemoryItem, error) {
	return s.getMemoryItemByID(strings.TrimSpace(id))
}

func (s *Store) getMemoryItemByID(id string) (*MemoryItem, error) {
	if s == nil || id == "" {
		return nil, nil
	}
	row := s.db.QueryRow(`SELECT `+memoryItemSelectCols+` FROM memory_items WHERE id = ?`, id)
	m, err := scanMemoryItem(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

// ListEffectiveMemoryItems returns thread memory items merged with any workspace-level
// one-way copied style rules (`ws-style-<workspaceID>`) for independent workspaces.
// Thread-local items always take precedence over workspace style rules with the same slot/content.
func (s *Store) ListEffectiveMemoryItems(threadID, workspaceID string, activeOnly bool) ([]MemoryItem, error) {
	base, err := s.listMemoryItemsByThread(threadID, activeOnly)
	if err != nil {
		return base, err
	}
	ws := strings.TrimSpace(workspaceID)
	styleTID := WorkspaceStyleThreadID(ws)
	if styleTID == "" || styleTID == strings.TrimSpace(threadID) {
		return base, nil
	}
	styleItems, err := s.listMemoryItemsByThread(styleTID, activeOnly)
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
		if !seen[key] {
			seen[key] = true
			out = append(out, st)
		}
	}
	return out, nil
}

func findExistingMemoryItemTx(tx *sql.Tx, item MemoryItem, autoSrc bool) (*MemoryItem, error) {
	if item.ID != "" {
		row := tx.QueryRow(`SELECT `+memoryItemSelectCols+` FROM memory_items WHERE id = ?`, item.ID)
		m, err := scanMemoryItem(row)
		if err != nil && err != sql.ErrNoRows {
			return nil, err
		}
		if err == nil {
			return &m, nil
		}
	}
	// Deduplicate by (thread_id, canonical slot, normalized content) for auto/tool items and constraints.
	if !autoSrc && item.Slot != "constraint" {
		return nil, nil
	}
	norm := normalizeMemoryContent(item.Content)
	rows, err := tx.Query(`SELECT `+memoryItemSelectCols+` FROM memory_items WHERE thread_id = ? ORDER BY locked DESC, updated_at DESC`, item.ThreadID)
	if err != nil {
		return nil, err
	}
	var existing *MemoryItem
	for rows.Next() {
		if cand, serr := scanMemoryItem(rows); serr == nil && cand.Slot == item.Slot && normalizeMemoryContent(cand.Content) == norm {
			c := cand
			existing = &c
			break
		}
	}
	rerr := rows.Err()
	_ = rows.Close()
	if rerr != nil {
		return nil, rerr
	}
	return existing, nil
}

func mergeExistingMemoryItem(item *MemoryItem, existing *MemoryItem, now int64, autoSrc bool) {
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
	existingRank, incomingRank := memorySourceRank(existing.Source), memorySourceRank(item.Source)
	if autoSrc {
		if existing.Locked {
			item.Locked, item.Content, item.Slot = true, existing.Content, existing.Slot
		}
		if existingRank > incomingRank {
			item.Source, item.Content = existing.Source, existing.Content
		}
	} else if existingRank > incomingRank && existing.Locked && item.Locked {
		item.Source = existing.Source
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
}

func updateMemoryItemTx(tx *sql.Tx, item MemoryItem) error {
	_, err := tx.Exec(`UPDATE memory_items SET thread_id=?, workspace_id=?, agent_id=?, slot=?, content=?, source=?, locked=?, stale=?, status=?, file_path=?, file_hash=?, ref_seq=?, created_at=?, updated_at=? WHERE id=?`,
		item.ThreadID, item.WorkspaceID, item.AgentID, item.Slot, item.Content, item.Source,
		boolToInt(item.Locked), boolToInt(item.Stale), item.Status, item.FilePath, item.FileHash, item.RefSeq,
		item.CreatedAt, item.UpdatedAt, item.ID,
	)
	return err
}

func insertMemoryItemTx(tx *sql.Tx, item MemoryItem) error {
	_, err := tx.Exec(`INSERT INTO memory_items(id, thread_id, workspace_id, agent_id, slot, content, source, locked, stale, status, file_path, file_hash, ref_seq, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		item.ID, item.ThreadID, item.WorkspaceID, item.AgentID, item.Slot, item.Content, item.Source,
		boolToInt(item.Locked), boolToInt(item.Stale), item.Status, item.FilePath, item.FileHash, item.RefSeq,
		item.CreatedAt, item.UpdatedAt,
	)
	return err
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
	now, autoSrc := time.Now().UnixMilli(), isAutoMemorySource(item.Source)
	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return item, err
	}
	defer func() { _ = tx.Rollback() }()

	existing, err := findExistingMemoryItemTx(tx, item, autoSrc)
	if err != nil {
		return item, err
	}
	if existing != nil {
		mergeExistingMemoryItem(&item, existing, now, autoSrc)
		if err := updateMemoryItemTx(tx, item); err != nil {
			return item, err
		}
	} else {
		if item.ID == "" {
			item.ID = fmt.Sprintf("mem_%d", nextMemoryNano())
		}
		item.Status = NormalizeMemoryStatus(item.Status)
		if item.CreatedAt == 0 {
			item.CreatedAt = now
		}
		item.UpdatedAt = now
		if err := insertMemoryItemTx(tx, item); err != nil {
			return item, err
		}
	}
	if err := tx.Commit(); err != nil {
		return item, err
	}
	s.upsertMemoryItemFTS(item)
	return item, nil
}
