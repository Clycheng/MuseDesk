package storage

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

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

// backfillFTSIfNeeded idempotently populates the dual-channel FTS5 indexes
// (including trigram and memory_item rows) for pre-existing databases on startup.
func (s *Store) backfillFTSIfNeeded() {
	if s == nil || s.db == nil || (!s.hasFTS && !s.hasTrigramFTS) {
		return
	}
	needFullBackfill := false
	if s.hasTrigramFTS {
		var trigramCount int
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_fts_trigram`).Scan(&trigramCount)
		if trigramCount == 0 {
			var totalSrc int
			var c1, c2, c3, c4 int
			_ = s.db.QueryRow(`SELECT COUNT(*) FROM threads`).Scan(&c1)
			_ = s.db.QueryRow(`SELECT COUNT(*) FROM imported_sessions`).Scan(&c2)
			_ = s.db.QueryRow(`SELECT COUNT(*) FROM shared_docs`).Scan(&c3)
			_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_items WHERE COALESCE(status, 'active') != 'archived'`).Scan(&c4)
			totalSrc = c1 + c2 + c3 + c4
			if totalSrc > 0 {
				needFullBackfill = true
			}
		}
	}

	if needFullBackfill {
		// 1. Threads (full non-system message corpus, no LIMIT 12 truncation)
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
		// 2. Imported sessions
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
		// 3. Shared docs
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

	// 4. Always ensure active memory_items are indexed if any exist without FTS rows.
	var activeMemCount int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_items WHERE COALESCE(status, 'active') != 'archived'`).Scan(&activeMemCount)
	if activeMemCount > 0 {
		var indexedMemCount int
		if s.hasFTS {
			_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_fts WHERE kind = 'memory_item'`).Scan(&indexedMemCount)
		}
		if indexedMemCount == 0 || needFullBackfill {
			rows, err := s.db.Query(`
SELECT id, thread_id, workspace_id, agent_id, slot, content, source,
       locked, stale, COALESCE(status, 'active'), file_path, file_hash, ref_seq, created_at, updated_at
FROM memory_items
WHERE COALESCE(status, 'active') != 'archived'`)
			if err == nil {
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
		}
	}
}

type ftsMatch struct {
	Kind        string
	ItemID      string
	WorkspaceID string
	Score       float64
}

func containsCJK(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) || unicode.Is(unicode.Hiragana, r) || unicode.Is(unicode.Katakana, r) || unicode.Is(unicode.Hangul, r) {
			return true
		}
	}
	return false
}

func quoteFTS5Phrase(term string) string {
	clean := strings.TrimSpace(term)
	if clean == "" {
		return ""
	}
	escaped := strings.ReplaceAll(clean, `"`, `""`)
	return `"` + escaped + `"`
}

func buildUnicodeFTSQuery(terms []string) string {
	var parts []string
	for _, t := range terms {
		if q := quoteFTS5Phrase(t); q != "" {
			parts = append(parts, q)
		}
	}
	return strings.Join(parts, " OR ")
}

func buildTrigramFTSQuery(terms []string) string {
	var parts []string
	for _, t := range terms {
		if utf8.RuneCountInString(t) >= 3 {
			if q := quoteFTS5Phrase(t); q != "" {
				parts = append(parts, q)
			}
		}
	}
	return strings.Join(parts, " OR ")
}

func canonicalPathForScope(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	clean := filepath.Clean(trimmed)
	if clean == "." {
		return ""
	}
	if abs, err := filepath.Abs(clean); err == nil {
		clean = filepath.Clean(abs)
	}
	if realP, err := filepath.EvalSymlinks(clean); err == nil {
		clean = filepath.Clean(realP)
	}
	return clean
}

func pathScopeRoot(workspaceID string) (string, bool) {
	ws := strings.TrimSpace(workspaceID)
	if !strings.HasPrefix(ws, "path:") {
		return "", false
	}
	root := canonicalPathForScope(strings.TrimPrefix(ws, "path:"))
	if root == "" {
		return "", false
	}
	return root, true
}

func pathMatchesScopeRoot(candidatePath, scopeRoot string) bool {
	if scopeRoot == "" || strings.TrimSpace(candidatePath) == "" {
		return false
	}
	cand := canonicalPathForScope(candidatePath)
	if cand == "" {
		return false
	}
	return cand == scopeRoot || strings.HasPrefix(cand, scopeRoot+string(filepath.Separator))
}

func recordMatchesWorkspaceScope(scope, recordWSID, recordPath string) bool {
	sc := strings.TrimSpace(scope)
	if sc == "" || sc == "all" {
		return true
	}
	recID := strings.TrimSpace(recordWSID)
	if IsGeneralWorkspaceID(sc) {
		if IsGeneralWorkspaceID(recID) {
			return true
		}
		if recID == "" {
			return strings.TrimSpace(recordPath) == "" || IsPseudoWorkspace("", recordPath)
		}
		return false
	}
	if root, ok := pathScopeRoot(sc); ok {
		if recID == sc {
			return true
		}
		if recRoot, okRec := pathScopeRoot(recID); okRec {
			return recRoot == root
		}
		if recID == "" {
			return pathMatchesScopeRoot(recordPath, root)
		}
		return false
	}
	return recID == sc
}

func workspaceSQLCondition(col, workspaceID string) (string, []any) {
	ws := strings.TrimSpace(workspaceID)
	if ws == "" || ws == "all" {
		return "", nil
	}
	if IsGeneralWorkspaceID(ws) {
		return fmt.Sprintf("(%s = '' OR %s = ? OR %s = ?)", col, col, col), []any{GeneralWorkspaceID, LegacySharedWSID}
	}
	if strings.HasPrefix(ws, "path:") {
		return fmt.Sprintf("(%s = ? OR %s = '')", col, col), []any{ws}
	}
	return fmt.Sprintf("%s = ?", col), []any{ws}
}

// searchDualFTS queries both unicode61 (`memory_fts`) and trigram (`memory_fts_trigram`)
// channels, merging ranked matches strictly filtered by kind(s) and workspaceID.
func (s *Store) searchDualFTS(workspaceID string, kinds []string, terms []string, limit int) []ftsMatch {
	if s == nil || s.db == nil || len(terms) == 0 {
		return nil
	}
	if limit <= 0 {
		limit = 50
	}
	byKey := map[string]ftsMatch{}
	addHit := func(m ftsMatch, boost float64) {
		key := m.Kind + "\x00" + m.ItemID
		// FTS5 bm25() returns smaller (more negative) values for better matches.
		score := -m.Score + boost
		if score < 0.1 {
			score = 0.1
		}
		if prev, ok := byKey[key]; ok {
			prev.Score += score
			byKey[key] = prev
		} else {
			m.Score = score
			byKey[key] = m
		}
	}

	kindPlaceholders := make([]string, len(kinds))
	kindArgs := make([]any, len(kinds))
	for i, k := range kinds {
		kindPlaceholders[i] = "?"
		kindArgs[i] = k
	}
	kindClause := ""
	if len(kinds) > 0 {
		kindClause = " AND kind IN (" + strings.Join(kindPlaceholders, ",") + ")"
	}
	wsCond, wsArgs := workspaceSQLCondition("workspace_id", workspaceID)
	wsClause := ""
	if wsCond != "" {
		wsClause = " AND " + wsCond
	}

	runChannel := func(table, matchExpr string, boost float64) {
		if matchExpr == "" {
			return
		}
		q := fmt.Sprintf(`SELECT kind, item_id, workspace_id, bm25(%s) FROM %s WHERE %s MATCH ?%s%s ORDER BY bm25(%s) LIMIT ?`,
			table, table, table, kindClause, wsClause, table)
		args := make([]any, 0, 1+len(kindArgs)+len(wsArgs)+1)
		args = append(args, matchExpr)
		args = append(args, kindArgs...)
		args = append(args, wsArgs...)
		args = append(args, limit)
		rows, err := s.db.Query(q, args...)
		if err != nil {
			return
		}
		defer rows.Close()
		for rows.Next() {
			var m ftsMatch
			if rows.Scan(&m.Kind, &m.ItemID, &m.WorkspaceID, &m.Score) == nil {
				addHit(m, boost)
			}
		}
	}

	if s.hasFTS {
		runChannel("memory_fts", buildUnicodeFTSQuery(terms), 2.0)
	}
	if s.hasTrigramFTS {
		triBoost := 2.0
		for _, t := range terms {
			if containsCJK(t) {
				triBoost = 3.5
				break
			}
		}
		runChannel("memory_fts_trigram", buildTrigramFTSQuery(terms), triBoost)
	}

	out := make([]ftsMatch, 0, len(byKey))
	for _, m := range byKey {
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Score != out[j].Score {
			return out[i].Score > out[j].Score
		}
		return out[i].ItemID < out[j].ItemID
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}

// SearchMemoryItems searches structured working memory items using dual-channel FTS5
// with short-term LIKE fallback, strictly scoped to workspaceID and active status by default.
func (s *Store) SearchMemoryItems(workspaceID, query string, includeArchived bool, limit int) ([]MemoryItem, error) {
	out := make([]MemoryItem, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	terms := splitSearchTerms(query)
	wsCond, wsArgs := workspaceSQLCondition("m.workspace_id", workspaceID)
	needsPostFilter := IsGeneralWorkspaceID(workspaceID) || strings.HasPrefix(strings.TrimSpace(workspaceID), "path:")
	sqlLimit := limit
	if needsPostFilter {
		sqlLimit = limit * 10
		if sqlLimit < 200 {
			sqlLimit = 200
		}
	}

	scanWithPath := func(rows interface{ Scan(dest ...any) error }) (MemoryItem, string, error) {
		var m MemoryItem
		var locked, stale int
		var threadWSPath string
		err := rows.Scan(
			&m.ID, &m.ThreadID, &m.WorkspaceID, &m.AgentID, &m.Slot, &m.Content, &m.Source,
			&locked, &stale, &m.Status, &m.FilePath, &m.FileHash, &m.RefSeq, &m.CreatedAt, &m.UpdatedAt, &threadWSPath,
		)
		m.Locked = locked != 0
		m.Stale = stale != 0
		m.Status = NormalizeMemoryStatus(m.Status)
		return m, threadWSPath, err
	}

	if len(terms) == 0 {
		conds := []string{"1=1"}
		args := []any{}
		if wsCond != "" {
			conds = append(conds, wsCond)
			args = append(args, wsArgs...)
		}
		if !includeArchived {
			conds = append(conds, "COALESCE(m.status, 'active') != 'archived'")
		}
		args = append(args, sqlLimit)
		rows, err := s.db.Query(fmt.Sprintf(`
SELECT m.id, m.thread_id, m.workspace_id, m.agent_id, m.slot, m.content, m.source,
       m.locked, m.stale, COALESCE(m.status, 'active'), m.file_path, m.file_hash, m.ref_seq, m.created_at, m.updated_at,
       COALESCE(t.workspace_path, '')
FROM memory_items m
LEFT JOIN threads t ON t.id = m.thread_id
WHERE %s
ORDER BY m.locked DESC, m.updated_at DESC
LIMIT ?`, strings.Join(conds, " AND ")), args...)
		if err != nil {
			return out, err
		}
		defer rows.Close()
		for rows.Next() {
			if m, tPath, serr := scanWithPath(rows); serr == nil {
				if !recordMatchesWorkspaceScope(workspaceID, m.WorkspaceID, tPath) {
					continue
				}
				out = append(out, m)
				if len(out) >= limit {
					break
				}
			}
		}
		return out, nil
	}

	seen := map[string]bool{}
	ftsLimit := limit * 2
	if needsPostFilter && ftsLimit < 100 {
		ftsLimit = 100
	}
	// 1. Dual-channel FTS5 hits (active items)
	for _, h := range s.searchDualFTS(workspaceID, []string{"memory_item"}, terms, ftsLimit) {
		if seen[h.ItemID] {
			continue
		}
		row := s.db.QueryRow(`
SELECT m.id, m.thread_id, m.workspace_id, m.agent_id, m.slot, m.content, m.source,
       m.locked, m.stale, COALESCE(m.status, 'active'), m.file_path, m.file_hash, m.ref_seq, m.created_at, m.updated_at,
       COALESCE(t.workspace_path, '')
FROM memory_items m
LEFT JOIN threads t ON t.id = m.thread_id
WHERE m.id = ?`, h.ItemID)
		if m, tPath, err := scanWithPath(row); err == nil && m.ID != "" {
			if !includeArchived && NormalizeMemoryStatus(m.Status) == MemoryStatusArchived {
				continue
			}
			if !recordMatchesWorkspaceScope(workspaceID, m.WorkspaceID, tPath) {
				continue
			}
			seen[m.ID] = true
			out = append(out, m)
			if len(out) >= limit {
				return out, nil
			}
		}
	}

	// 2. Short-term / fallback LIKE lookup (covers 1-2 rune CJK queries or archived items)
	conds := []string{"1=1"}
	args := []any{}
	if wsCond != "" {
		conds = append(conds, wsCond)
		args = append(args, wsArgs...)
	}
	if !includeArchived {
		conds = append(conds, "COALESCE(m.status, 'active') != 'archived'")
	}
	orParts := make([]string, 0, len(terms))
	for _, t := range terms {
		like := "%" + t + "%"
		orParts = append(orParts, "(m.content LIKE ? OR m.file_path LIKE ?)")
		args = append(args, like, like)
	}
	conds = append(conds, "("+strings.Join(orParts, " OR ")+")")
	args = append(args, sqlLimit)
	rows, err := s.db.Query(fmt.Sprintf(`
SELECT m.id, m.thread_id, m.workspace_id, m.agent_id, m.slot, m.content, m.source,
       m.locked, m.stale, COALESCE(m.status, 'active'), m.file_path, m.file_hash, m.ref_seq, m.created_at, m.updated_at,
       COALESCE(t.workspace_path, '')
FROM memory_items m
LEFT JOIN threads t ON t.id = m.thread_id
WHERE %s
ORDER BY m.locked DESC, m.updated_at DESC
LIMIT ?`, strings.Join(conds, " AND ")), args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		if m, tPath, serr := scanWithPath(rows); serr == nil && !seen[m.ID] {
			if !recordMatchesWorkspaceScope(workspaceID, m.WorkspaceID, tPath) {
				continue
			}
			seen[m.ID] = true
			out = append(out, m)
			if len(out) >= limit {
				break
			}
		}
	}
	return out, nil
}

// ResolveEffectiveWorkspaceScope resolves an explicit workspace ID or falls back to
// path-based resolution (never collapsing a real unregistered project directory into __general__).
func (s *Store) ResolveEffectiveWorkspaceScope(wsID, wsPath string) string {
	if id := strings.TrimSpace(wsID); id != "" {
		return NormalizeWorkspaceScope(id)
	}
	return s.ResolveWorkspaceScopeByPath(wsPath)
}

// ResolveWorkspaceScopeByPath resolves a filesystem path to a registered workspace ID,
// falling back to GeneralWorkspaceID for pseudo/general directories or path-scoped key.
func (s *Store) ResolveWorkspaceScopeByPath(wsPath string) string {
	trimmed := strings.TrimSpace(wsPath)
	if trimmed == "" {
		return GeneralWorkspaceID
	}
	clean := filepath.Clean(trimmed)
	if clean == "" || clean == "." || IsPseudoWorkspace("", clean) {
		return GeneralWorkspaceID
	}
	canonical := canonicalPathForScope(clean)
	if canonical == "" || IsPseudoWorkspace("", canonical) {
		return GeneralWorkspaceID
	}
	if s != nil && s.db != nil {
		if w, err := s.GetWorkspaceByPath(clean); err == nil && w != nil && strings.TrimSpace(w.ID) != "" {
			return NormalizeWorkspaceScope(w.ID)
		}
		if canonical != clean {
			if w, err := s.GetWorkspaceByPath(canonical); err == nil && w != nil && strings.TrimSpace(w.ID) != "" {
				return NormalizeWorkspaceScope(w.ID)
			}
		}
		if list, err := s.ListWorkspaces(); err == nil {
			bestID := ""
			bestLen := 0
			for _, w := range list {
				if IsPseudoWorkspace(w.Name, w.RootPath) {
					continue
				}
				root := canonicalPathForScope(w.RootPath)
				if root == "" {
					continue
				}
				if canonical == root || strings.HasPrefix(canonical, root+string(filepath.Separator)) {
					if len(root) > bestLen {
						bestLen = len(root)
						bestID = w.ID
					}
				}
			}
			if bestID != "" {
				return NormalizeWorkspaceScope(bestID)
			}
		}
	}
	return "path:" + canonical
}

// ResolveThreadWorkspaceScope authoritatively resolves the workspace scope of a MuseDesk thread.
func (s *Store) ResolveThreadWorkspaceScope(threadID string) (string, bool, error) {
	if s == nil || s.db == nil || strings.TrimSpace(threadID) == "" {
		return "", false, nil
	}
	var wsID, wsPath string
	err := s.db.QueryRow(`SELECT COALESCE(workspace_id, ''), COALESCE(workspace_path, '') FROM threads WHERE id = ?`, strings.TrimSpace(threadID)).Scan(&wsID, &wsPath)
	if err != nil {
		if strings.Contains(err.Error(), "no rows") {
			return "", false, nil
		}
		return "", false, err
	}
	if strings.TrimSpace(wsID) != "" {
		return NormalizeWorkspaceScope(wsID), true, nil
	}
	return s.ResolveWorkspaceScopeByPath(wsPath), true, nil
}

// ResolveAgentWorkspaceScope authoritatively resolves the workspace scope of an agent.
func (s *Store) ResolveAgentWorkspaceScope(agentID string) (string, bool, error) {
	if s == nil || s.db == nil || strings.TrimSpace(agentID) == "" {
		return "", false, nil
	}
	var wsPath string
	err := s.db.QueryRow(`SELECT COALESCE(workspace_path, '') FROM agents WHERE id = ?`, strings.TrimSpace(agentID)).Scan(&wsPath)
	if err != nil {
		if strings.Contains(err.Error(), "no rows") {
			return "", false, nil
		}
		return "", false, err
	}
	// Check if agent's DM thread has an explicit workspace_id.
	if ws, ok, _ := s.ResolveThreadWorkspaceScope("dm-" + strings.TrimSpace(agentID)); ok && ws != "" && ws != GeneralWorkspaceID {
		return ws, true, nil
	}
	return s.ResolveWorkspaceScopeByPath(wsPath), true, nil
}

// ListWorkspaceAttachmentPaths collects attachment paths referenced by threads in workspaceID.
func (s *Store) ListWorkspaceAttachmentPaths(workspaceID string) (map[string]bool, error) {
	out := map[string]bool{}
	if s == nil || s.db == nil {
		return out, nil
	}
	wsCond, wsArgs := workspaceSQLCondition("t.workspace_id", workspaceID)
	cond := "m.attachments_json != '' AND m.attachments_json != '[]'"
	if wsCond != "" {
		cond += " AND " + wsCond
	}
	rows, err := s.db.Query(`
SELECT m.attachments_json, COALESCE(t.workspace_id, ''), COALESCE(t.workspace_path, '')
FROM messages m
JOIN threads t ON t.id = m.thread_id
WHERE `+cond, wsArgs...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var raw, rowWSID, rowWSPath string
		if rows.Scan(&raw, &rowWSID, &rowWSPath) == nil && raw != "" && raw != "[]" {
			if !recordMatchesWorkspaceScope(workspaceID, rowWSID, rowWSPath) {
				continue
			}
			var atts []struct {
				LocalPath string `json:"localPath"`
				Path      string `json:"path"`
				Name      string `json:"name"`
			}
			if json.Unmarshal([]byte(raw), &atts) == nil {
				for _, a := range atts {
					if a.LocalPath != "" {
						out[filepath.Base(a.LocalPath)] = true
					}
					if a.Path != "" {
						out[filepath.Base(a.Path)] = true
					}
					if a.Name != "" {
						out[filepath.Base(a.Name)] = true
					}
				}
			}
		}
	}
	return out, nil
}
