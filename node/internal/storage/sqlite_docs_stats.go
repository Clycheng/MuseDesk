package storage

import (
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"time"
)

func (s *Store) UpsertSharedDoc(d SharedDocRow) error {
	if s == nil {
		return nil
	}
	pin := 0
	if d.Pinned {
		pin = 1
	}
	_, err := s.db.Exec(`
INSERT INTO shared_docs(id, workspace_id, source_engine, source_session_id, title, source_path, mirror_path, pinned, summary, updated_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(source_path) DO UPDATE SET
  workspace_id=excluded.workspace_id,
  source_engine=excluded.source_engine,
  source_session_id=CASE WHEN excluded.source_session_id != '' THEN excluded.source_session_id ELSE shared_docs.source_session_id END,
  title=excluded.title,
  mirror_path=excluded.mirror_path,
  summary=excluded.summary,
  updated_at=excluded.updated_at`,
		d.ID, d.WorkspaceID, d.SourceEngine, d.SourceSessionID, d.Title, d.SourcePath, d.MirrorPath, pin, d.Summary, d.UpdatedAt,
	)
	if err == nil && s.hasFTS {
		s.upsertFTS("doc", d.ID, d.WorkspaceID, d.Title, d.Summary)
	}
	return err
}

func (s *Store) GetSharedDoc(id string) (*SharedDocRow, error) {
	if s == nil {
		return nil, nil
	}
	var d SharedDocRow
	var pin int
	err := s.db.QueryRow(`
SELECT d.id, d.workspace_id, COALESCE(w.name, ''), d.source_engine, d.source_session_id, d.title, d.source_path, d.mirror_path, d.pinned, d.summary, d.updated_at
FROM shared_docs d
LEFT JOIN workspaces w ON w.id = d.workspace_id
WHERE d.id = ?`, id).Scan(
		&d.ID, &d.WorkspaceID, &d.WorkspaceName, &d.SourceEngine, &d.SourceSessionID, &d.Title, &d.SourcePath, &d.MirrorPath, &pin, &d.Summary, &d.UpdatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	d.Pinned = pin != 0
	return &d, nil
}

func (s *Store) SetSharedDocPinned(id string, pinned bool) error {
	if s == nil {
		return nil
	}
	pin := 0
	if pinned {
		pin = 1
	}
	_, err := s.db.Exec(`UPDATE shared_docs SET pinned = ? WHERE id = ?`, pin, id)
	return err
}

func (s *Store) ListSharedDocs(workspaceID, query string) ([]SharedDocRow, error) {
	out := make([]SharedDocRow, 0)
	if s == nil {
		return out, nil
	}
	conds := []string{"1=1"}
	args := []any{}
	// Gate 1 (US-03L2): Eliminate automatic cross-workspace ws_shared penetration.
	// Independent workspaces ONLY see their own workspace_id; legacy ws_shared docs
	// are visible only when explicitly querying general/ws_shared or admin "all".
	if wsCond, wsArgs := workspaceSQLCondition("d.workspace_id", workspaceID); wsCond != "" {
		conds = append(conds, wsCond)
		args = append(args, wsArgs...)
	}
	q := strings.TrimSpace(query)
	ftsRanked := map[string]float64{}
	if q != "" {
		terms := splitSearchTerms(q)
		if len(terms) > 0 {
			for _, m := range s.searchDualFTS(workspaceID, []string{"doc"}, terms, 150) {
				ftsRanked[m.ItemID] = m.Score
			}
		}
		if len(ftsRanked) > 0 {
			ids := make([]string, 0, len(ftsRanked))
			placeholders := make([]string, 0, len(ftsRanked))
			for id := range ftsRanked {
				ids = append(ids, id)
				placeholders = append(placeholders, "?")
			}
			like := "%" + q + "%"
			conds = append(conds, fmt.Sprintf("(d.id IN (%s) OR d.title LIKE ? OR d.summary LIKE ? OR d.source_path LIKE ?)", strings.Join(placeholders, ",")))
			for _, id := range ids {
				args = append(args, id)
			}
			args = append(args, like, like, like)
		} else {
			like := "%" + q + "%"
			conds = append(conds, "(d.title LIKE ? OR d.summary LIKE ? OR d.source_path LIKE ?)")
			args = append(args, like, like, like)
		}
	}
	sqlText := fmt.Sprintf(`
SELECT d.id, d.workspace_id, COALESCE(w.name, ''), d.source_engine, d.source_session_id, d.title, d.source_path, d.mirror_path, d.pinned, d.summary, d.updated_at
FROM shared_docs d
LEFT JOIN workspaces w ON w.id = d.workspace_id
WHERE %s
ORDER BY d.pinned DESC, d.updated_at DESC
LIMIT 150`, strings.Join(conds, " AND "))

	rows, err := s.db.Query(sqlText, args...)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var d SharedDocRow
		var pin int
		if err := rows.Scan(
			&d.ID, &d.WorkspaceID, &d.WorkspaceName, &d.SourceEngine, &d.SourceSessionID, &d.Title, &d.SourcePath, &d.MirrorPath, &pin, &d.Summary, &d.UpdatedAt,
		); err == nil {
			if !recordMatchesWorkspaceScope(workspaceID, d.WorkspaceID, d.SourcePath) {
				continue
			}
			d.Pinned = pin != 0
			out = append(out, d)
		}
	}
	if len(ftsRanked) > 0 && len(out) > 1 {
		sort.SliceStable(out, func(i, j int) bool {
			if out[i].Pinned != out[j].Pinned {
				return out[i].Pinned
			}
			si := ftsRanked[out[i].ID]
			sj := ftsRanked[out[j].ID]
			if si != sj {
				return si > sj
			}
			return out[i].UpdatedAt > out[j].UpdatedAt
		})
	}
	return out, nil
}

func (s *Store) ArchiveSummary() (ArchiveStats, error) {
	stats := ArchiveStats{ByEngine: map[string]int{}}
	if s == nil {
		return stats, nil
	}
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM workspaces`).Scan(&stats.WorkspaceCount)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM imported_sessions`).Scan(&stats.SessionCount)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM imported_sessions WHERE adopted_thread_id != ''`).Scan(&stats.AdoptedCount)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM shared_docs`).Scan(&stats.DocCount)
	rows, err := s.db.Query(`SELECT source_engine, COUNT(*) FROM imported_sessions GROUP BY source_engine`)
	if err == nil {
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var eng string
			var cnt int
			if rows.Scan(&eng, &cnt) == nil {
				stats.ByEngine[eng] = cnt
			}
		}
	}
	return stats, nil
}

// CountTodayMessagesByEngine returns persisted assistant message counts per engine since local midnight.
func (s *Store) CountTodayMessagesByEngine() map[string]int {
	out := map[string]int{}
	if s == nil {
		return out
	}
	now := time.Now()
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).UnixMilli()
	rows, err := s.db.Query(`
SELECT engine, COUNT(*) FROM messages
WHERE sender != 'user' AND sender != 'system' AND engine != '' AND ts >= ?
GROUP BY engine`, midnight)
	if err != nil {
		return out
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var eng string
		var cnt int
		if rows.Scan(&eng, &cnt) == nil {
			out[eng] = cnt
		}
	}
	return out
}
