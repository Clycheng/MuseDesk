package storage

import (
	"fmt"
	"strings"
	"time"
)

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

func (s *Store) queryWorkspaceStyleConstraints(src string) ([]MemoryItem, error) {
	wsCond, wsArgs := workspaceSQLCondition("m.workspace_id", src)
	if wsCond == "" {
		return nil, fmt.Errorf("invalid source workspace %q", src)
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
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	var srcItems []MemoryItem
	seen := map[string]bool{}
	for rows.Next() {
		var m MemoryItem
		var locked, stale int
		var threadWSPath string
		if serr := rows.Scan(
			&m.ID, &m.ThreadID, &m.WorkspaceID, &m.AgentID, &m.Slot, &m.Content, &m.Source,
			&locked, &stale, &m.Status, &m.FilePath, &m.FileHash, &m.RefSeq, &m.CreatedAt, &m.UpdatedAt, &threadWSPath,
		); serr != nil {
			continue
		}
		m.Locked, m.Stale, m.Status = locked != 0, stale != 0, NormalizeMemoryStatus(m.Status)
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
	return srcItems, nil
}

// CopyWorkspaceStyleSnapshot performs a one-way static snapshot copy of active constraint/style
// memory items from srcWorkspaceID into dstWorkspaceID (zero live link afterwards).
func (s *Store) CopyWorkspaceStyleSnapshot(srcWorkspaceID, dstWorkspaceID, dstThreadID string) (int, error) {
	src, dst := strings.TrimSpace(srcWorkspaceID), strings.TrimSpace(dstWorkspaceID)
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
	srcItems, err := s.queryWorkspaceStyleConstraints(src)
	if err != nil {
		return 0, err
	}
	copied := 0
	for _, m := range srcItems {
		if _, uerr := s.UpsertMemoryItem(MemoryItem{
			ThreadID: targetThread, WorkspaceID: dst, Slot: "constraint",
			Content: m.Content, Source: "style_template_copy", Locked: m.Locked, Status: MemoryStatusActive,
		}); uerr == nil {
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

func (s *Store) deleteThreadMemoryFTS(threadID string, keepLocked bool) {
	sub := `SELECT id FROM memory_items WHERE thread_id = ?`
	if keepLocked {
		sub += ` AND locked = 0`
	}
	if s.hasFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts WHERE kind = 'memory_item' AND item_id IN (`+sub+`)`, threadID)
	}
	if s.hasTrigramFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts_trigram WHERE kind = 'memory_item' AND item_id IN (`+sub+`)`, threadID)
	}
}

func (s *Store) ClearThreadMemory(threadID string, keepLocked bool) error {
	if s == nil || threadID == "" {
		return nil
	}
	s.deleteThreadMemoryFTS(threadID, keepLocked)
	if keepLocked {
		_, err := s.db.Exec(`DELETE FROM memory_items WHERE thread_id = ? AND locked = 0`, threadID)
		return err
	}
	_, err := s.db.Exec(`DELETE FROM memory_items WHERE thread_id = ?`, threadID)
	return err
}
