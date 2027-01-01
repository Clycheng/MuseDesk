package storage

import "strings"

const (
	GeneralWorkspaceID = "__general__"
	LegacySharedWSID   = "ws_shared"
)

// IsGeneralWorkspaceID reports whether wsID refers to the default general/legacy-shared scope.
func IsGeneralWorkspaceID(wsID string) bool {
	id := strings.TrimSpace(wsID)
	return id == GeneralWorkspaceID || id == LegacySharedWSID
}

// NormalizeWorkspaceScope normalizes empty or legacy-shared workspace IDs into GeneralWorkspaceID
// when a caller requires an explicit workspace boundary.
func NormalizeWorkspaceScope(wsID string) string {
	id := strings.TrimSpace(wsID)
	if id == "" || id == LegacySharedWSID || id == GeneralWorkspaceID {
		return GeneralWorkspaceID
	}
	return id
}

func (s *Store) initFTSTables() {
	if s == nil || s.db == nil {
		return
	}
	if _, err := s.db.Exec(`CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(kind UNINDEXED, item_id UNINDEXED, workspace_id UNINDEXED, title, body)`); err == nil {
		s.hasFTS = true
	}
	if _, err := s.db.Exec(`CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts_trigram USING fts5(kind UNINDEXED, item_id UNINDEXED, workspace_id UNINDEXED, title, body, tokenize='trigram')`); err == nil {
		s.hasTrigramFTS = true
	}
}

func (s *Store) upsertFTS(kind, itemID, wsID, title, body string) {
	if s == nil || s.db == nil || kind == "" || itemID == "" {
		return
	}
	if s.hasFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts WHERE kind = ? AND item_id = ?`, kind, itemID)
		_, _ = s.db.Exec(`INSERT INTO memory_fts(kind, item_id, workspace_id, title, body) VALUES(?, ?, ?, ?, ?)`, kind, itemID, wsID, title, body)
	}
	if s.hasTrigramFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts_trigram WHERE kind = ? AND item_id = ?`, kind, itemID)
		_, _ = s.db.Exec(`INSERT INTO memory_fts_trigram(kind, item_id, workspace_id, title, body) VALUES(?, ?, ?, ?, ?)`, kind, itemID, wsID, title, body)
	}
}

func (s *Store) deleteFTS(kind, itemID string) {
	if s == nil || s.db == nil || kind == "" || itemID == "" {
		return
	}
	if s.hasFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts WHERE kind = ? AND item_id = ?`, kind, itemID)
	}
	if s.hasTrigramFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts_trigram WHERE kind = ? AND item_id = ?`, kind, itemID)
	}
}

func (s *Store) upsertMemoryItemFTS(m MemoryItem) {
	if s == nil || s.db == nil || m.ID == "" {
		return
	}
	if NormalizeMemoryStatus(m.Status) == MemoryStatusArchived {
		s.deleteFTS("memory_item", m.ID)
		return
	}
	wsID := strings.TrimSpace(m.WorkspaceID)
	if wsID == "" && m.ThreadID != "" {
		var tWSID, tWSPath string
		_ = s.db.QueryRow(`SELECT COALESCE(workspace_id, ''), COALESCE(workspace_path, '') FROM threads WHERE id = ?`, m.ThreadID).Scan(&tWSID, &tWSPath)
		wsID = s.ResolveEffectiveWorkspaceScope(tWSID, tWSPath)
	}
	title := strings.TrimSpace(m.Slot + " " + m.ThreadID)
	body := strings.TrimSpace(m.Content + " " + m.FilePath)
	s.upsertFTS("memory_item", m.ID, wsID, title, body)
}

func (s *Store) needsFullFTSBackfill() bool {
	if !s.hasTrigramFTS {
		return false
	}
	var trigramCount int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_fts_trigram`).Scan(&trigramCount)
	if trigramCount != 0 {
		return false
	}
	var c1, c2, c3, c4 int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM threads`).Scan(&c1)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM imported_sessions`).Scan(&c2)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM shared_docs`).Scan(&c3)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_items WHERE COALESCE(status, 'active') != 'archived'`).Scan(&c4)
	return c1+c2+c3+c4 > 0
}

func (s *Store) backfillThreadsAndSessionsFTS() {
	if rows, err := s.db.Query(`SELECT id FROM threads`); err == nil {
		var tids []string
		for rows.Next() {
			var id string
			if rows.Scan(&id) == nil && id != "" {
				tids = append(tids, id)
			}
		}
		_ = rows.Close()
		for _, id := range tids {
			s.refreshThreadFTS(id)
		}
	}
	if rows, err := s.db.Query(`SELECT id, workspace_id, title, preview, git_branch, workspace_path FROM imported_sessions`); err == nil {
		type imp struct{ id, wsID, title, preview, branch, wsPath string }
		var list []imp
		for rows.Next() {
			var r imp
			if rows.Scan(&r.id, &r.wsID, &r.title, &r.preview, &r.branch, &r.wsPath) == nil {
				list = append(list, r)
			}
		}
		_ = rows.Close()
		for _, r := range list {
			s.upsertFTS("session", r.id, s.ResolveEffectiveWorkspaceScope(r.wsID, r.wsPath), r.title, r.preview+" "+r.branch+" "+r.wsPath)
		}
	}
}

func (s *Store) backfillDocsAndMemoryItemsFTS(needFullBackfill bool) {
	if needFullBackfill {
		if rows, err := s.db.Query(`SELECT id, workspace_id, title, summary FROM shared_docs`); err == nil {
			type doc struct{ id, wsID, title, summary string }
			var list []doc
			for rows.Next() {
				var d doc
				if rows.Scan(&d.id, &d.wsID, &d.title, &d.summary) == nil {
					list = append(list, d)
				}
			}
			_ = rows.Close()
			for _, d := range list {
				s.upsertFTS("doc", d.id, d.wsID, d.title, d.summary)
			}
		}
	}
	var activeMemCount int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_items WHERE COALESCE(status, 'active') != 'archived'`).Scan(&activeMemCount)
	if activeMemCount == 0 {
		return
	}
	var indexedMemCount int
	if s.hasFTS {
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_fts WHERE kind = 'memory_item'`).Scan(&indexedMemCount)
	}
	if indexedMemCount != 0 && !needFullBackfill {
		return
	}
	rows, err := s.db.Query(`
SELECT id, thread_id, workspace_id, agent_id, slot, content, source,
       locked, stale, COALESCE(status, 'active'), file_path, file_hash, ref_seq, created_at, updated_at
FROM memory_items
WHERE COALESCE(status, 'active') != 'archived'`)
	if err != nil {
		return
	}
	var list []MemoryItem
	for rows.Next() {
		if m, serr := scanMemoryItem(rows); serr == nil {
			list = append(list, m)
		}
	}
	_ = rows.Close()
	for _, m := range list {
		s.upsertMemoryItemFTS(m)
	}
}

// backfillFTSIfNeeded idempotently populates the dual-channel FTS5 indexes
// (including trigram and memory_item rows) for pre-existing databases on startup.
func (s *Store) backfillFTSIfNeeded() {
	if s == nil || s.db == nil || (!s.hasFTS && !s.hasTrigramFTS) {
		return
	}
	needFullBackfill := s.needsFullFTSBackfill()
	if needFullBackfill {
		s.backfillThreadsAndSessionsFTS()
	}
	s.backfillDocsAndMemoryItemsFTS(needFullBackfill)
}
