package storage

import (
	"fmt"
	"strings"
)

const memoryItemWithThreadSelect = `
SELECT m.id, m.thread_id, m.workspace_id, m.agent_id, m.slot, m.content, m.source,
       m.locked, m.stale, COALESCE(m.status, 'active'), m.file_path, m.file_hash, m.ref_seq, m.created_at, m.updated_at,
       COALESCE(t.workspace_path, '')
FROM memory_items m
LEFT JOIN threads t ON t.id = m.thread_id`

func scanMemoryItemWithThreadPath(rows interface{ Scan(dest ...any) error }) (MemoryItem, string, error) {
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

func (s *Store) listRecentMemoryItemsScoped(workspaceID, wsCond string, wsArgs []any, includeArchived bool, limit, sqlLimit int) ([]MemoryItem, error) {
	out := make([]MemoryItem, 0)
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
	q := fmt.Sprintf(`%s WHERE %s ORDER BY m.locked DESC, m.updated_at DESC LIMIT ?`, memoryItemWithThreadSelect, strings.Join(conds, " AND "))
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if m, tPath, serr := scanMemoryItemWithThreadPath(rows); serr == nil {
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

func (s *Store) hydrateMemoryItemsFromFTS(workspaceID string, terms []string, includeArchived bool, limit, ftsLimit int, seen map[string]bool) []MemoryItem {
	out := make([]MemoryItem, 0)
	for _, h := range s.searchDualFTS(workspaceID, []string{"memory_item"}, terms, ftsLimit) {
		if seen[h.ItemID] {
			continue
		}
		row := s.db.QueryRow(memoryItemWithThreadSelect+` WHERE m.id = ?`, h.ItemID)
		m, tPath, err := scanMemoryItemWithThreadPath(row)
		if err != nil || m.ID == "" {
			continue
		}
		if !includeArchived && NormalizeMemoryStatus(m.Status) == MemoryStatusArchived {
			continue
		}
		if !recordMatchesWorkspaceScope(workspaceID, m.WorkspaceID, tPath) {
			continue
		}
		seen[m.ID] = true
		out = append(out, m)
		if len(out) >= limit {
			return out
		}
	}
	return out
}

func (s *Store) searchMemoryItemsByLIKE(workspaceID, wsCond string, wsArgs []any, terms []string, includeArchived bool, limit, sqlLimit int, seen map[string]bool, out []MemoryItem) ([]MemoryItem, error) {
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
	q := fmt.Sprintf(`%s WHERE %s ORDER BY m.locked DESC, m.updated_at DESC LIMIT ?`, memoryItemWithThreadSelect, strings.Join(conds, " AND "))
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if m, tPath, serr := scanMemoryItemWithThreadPath(rows); serr == nil && !seen[m.ID] {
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
		sqlLimit = max(limit*10, 200)
	}
	if len(terms) == 0 {
		return s.listRecentMemoryItemsScoped(workspaceID, wsCond, wsArgs, includeArchived, limit, sqlLimit)
	}

	seen := map[string]bool{}
	ftsLimit := limit * 2
	if needsPostFilter && ftsLimit < 100 {
		ftsLimit = 100
	}
	out = s.hydrateMemoryItemsFromFTS(workspaceID, terms, includeArchived, limit, ftsLimit, seen)
	if len(out) >= limit {
		return out, nil
	}
	return s.searchMemoryItemsByLIKE(workspaceID, wsCond, wsArgs, terms, includeArchived, limit, sqlLimit, seen, out)
}
