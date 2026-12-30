package storage

import (
	"fmt"
	"sort"
	"strings"
)

// SearchGlobalSessions searches across local terminal sessions and MuseDesk-native threads.
// Use SearchGlobalSessionsScoped when enforcing hard workspace isolation.
func (s *Store) SearchGlobalSessions(query, project, engine string, limit int) ([]GlobalSessionHit, error) {
	return s.SearchGlobalSessionsScoped("", query, project, engine, limit)
}

// SearchGlobalSessionsScoped searches across local terminal sessions (Claude Code, Codex,
// Antigravity), MuseDesk-native threads, and active memory_items using dual-channel FTS5
// (unicode61 + trigram) with no LIMIT 60 truncation and optional hard workspaceID filtering.
func (s *Store) SearchGlobalSessionsScoped(workspaceID, query, project, engine string, limit int) ([]GlobalSessionHit, error) {
	out := make([]GlobalSessionHit, 0)
	if s == nil {
		return out, nil
	}
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	terms := splitSearchTerms(query)
	projLower := strings.ToLower(strings.TrimSpace(project))
	engLower := strings.ToLower(strings.TrimSpace(engine))

	// Dual-channel FTS5 recall (unicode61 + trigram across threads, sessions, and active memory_items)
	ftsThreadScore, ftsSessionScore := s.collectGlobalFTSScores(workspaceID, terms, limit*6)

	seen := map[string]bool{}
	hitScores := map[string]float64{}

	// 1. Search MuseDesk-native threads (no LIMIT 60 truncation; scoped by workspaceID when set).
	if engLower == "" || engLower == "all" || engLower == "musedesk" {
		out = s.appendNativeThreadHits(out, seen, hitScores, workspaceID, projLower, terms, ftsThreadScore, limit)
	}

	// 2. Search imported sessions from Claude Code, Codex, and Antigravity.
	out = s.appendImportedSessionHits(out, seen, hitScores, workspaceID, projLower, engLower, terms, ftsSessionScore, limit)

	// Sort combined results by FTS5 + keyword hit score then recency.
	if len(out) > 1 {
		sort.SliceStable(out, func(i, j int) bool {
			si, sj := hitScores[out[i].ID], hitScores[out[j].ID]
			if si != sj {
				return si > sj
			}
			return out[i].LastActiveAt > out[j].LastActiveAt
		})
	}
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (s *Store) collectGlobalFTSScores(workspaceID string, terms []string, ftsLimit int) (map[string]float64, map[string]float64) {
	ftsThreadScore := map[string]float64{}
	ftsSessionScore := map[string]float64{}
	if len(terms) == 0 {
		return ftsThreadScore, ftsSessionScore
	}
	for _, m := range s.searchDualFTS(workspaceID, []string{"thread", "session", "memory_item"}, terms, ftsLimit) {
		switch m.Kind {
		case "thread":
			ftsThreadScore[m.ItemID] += m.Score
		case "session":
			ftsSessionScore[m.ItemID] += m.Score
		case "memory_item":
			var tid string
			if s.db.QueryRow(`SELECT thread_id FROM memory_items WHERE id = ? AND COALESCE(status, 'active') != 'archived'`, m.ItemID).Scan(&tid) == nil && tid != "" {
				ftsThreadScore[tid] += m.Score * 1.15
			}
		}
	}
	return ftsThreadScore, ftsSessionScore
}

func (s *Store) appendNativeThreadHits(
	out []GlobalSessionHit, seen map[string]bool, hitScores map[string]float64,
	workspaceID, projLower string, terms []string, ftsThreadScore map[string]float64, limit int,
) []GlobalSessionHit {
	type rawThread struct {
		id, typ, name, wsID, wsName, wsPath, lastTxt string
		mcnt                                         int
		lastTS                                       int64
	}
	var candThreads []rawThread
	tConds := []string{"1=1"}
	tArgs := []any{}
	if wsCond, wsArgs := workspaceSQLCondition("t.workspace_id", workspaceID); wsCond != "" {
		tConds = append(tConds, wsCond)
		tArgs = append(tArgs, wsArgs...)
	}
	if len(terms) > 0 {
		orClauses := make([]string, 0, len(terms)+1)
		if len(ftsThreadScore) > 0 {
			ph := make([]string, 0, len(ftsThreadScore))
			for tid := range ftsThreadScore {
				ph = append(ph, "?")
				tArgs = append(tArgs, tid)
			}
			orClauses = append(orClauses, "t.id IN ("+strings.Join(ph, ",")+")")
		}
		// Fallback LIKE predicates ensure 1-2 rune CJK terms and unindexed messages are never missed.
		for _, term := range terms {
			like := "%" + term + "%"
			orClauses = append(orClauses, "(t.name LIKE ? OR t.workspace_path LIKE ? OR COALESCE(w.name,'') LIKE ? OR EXISTS(SELECT 1 FROM messages m2 WHERE m2.thread_id = t.id AND m2.sender != 'system' AND m2.text LIKE ?) OR EXISTS(SELECT 1 FROM memory_items mi WHERE mi.thread_id = t.id AND COALESCE(mi.status,'active') != 'archived' AND mi.content LIKE ?))")
			tArgs = append(tArgs, like, like, like, like, like)
		}
		tConds = append(tConds, "("+strings.Join(orClauses, " OR ")+")")
	}
	tLimit := limit * 4
	if IsGeneralWorkspaceID(workspaceID) || strings.HasPrefix(strings.TrimSpace(workspaceID), "path:") {
		tLimit = limit * 12
		if tLimit < 200 {
			tLimit = 200
		}
	}
	tArgs = append(tArgs, tLimit)
	trows, err := s.db.Query(fmt.Sprintf(`
SELECT t.id, t.type, t.name, t.workspace_id, COALESCE(w.name, ''), t.workspace_path,
       (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id AND m.sender != 'system') AS mcnt,
       COALESCE((SELECT MAX(m.ts) FROM messages m WHERE m.thread_id = t.id), t.created_at) AS last_ts,
       COALESCE((SELECT m.text FROM messages m WHERE m.thread_id = t.id AND m.sender != 'system' ORDER BY m.id DESC LIMIT 1), '') AS last_txt
FROM threads t
LEFT JOIN workspaces w ON w.id = t.workspace_id
WHERE %s
ORDER BY last_ts DESC
LIMIT ?`, strings.Join(tConds, " AND ")), tArgs...)
	if err == nil {
		for trows.Next() {
			var rt rawThread
			if trows.Scan(&rt.id, &rt.typ, &rt.name, &rt.wsID, &rt.wsName, &rt.wsPath, &rt.mcnt, &rt.lastTS, &rt.lastTxt) == nil {
				if rt.mcnt > 0 || ftsThreadScore[rt.id] > 0 {
					candThreads = append(candThreads, rt)
				}
			}
		}
		_ = trows.Close()
	}
	for _, rt := range candThreads {
		if !recordMatchesWorkspaceScope(workspaceID, rt.wsID, rt.wsPath) {
			continue
		}
		if projLower != "" && !strings.Contains(strings.ToLower(rt.wsName+" "+rt.wsPath), projLower) {
			continue
		}
		title := strings.TrimSpace(rt.name)
		if title == "" {
			title = "MuseDesk 会话 " + rt.id
		}
		preview := strings.Join(strings.Fields(rt.lastTxt), " ")
		if runes := []rune(preview); len(runes) > 180 {
			preview = string(runes[:180]) + "…"
		}
		seen[rt.id] = true
		h := GlobalSessionHit{
			ID:            rt.id,
			Kind:          "thread",
			Engine:        "musedesk",
			WorkspaceID:   rt.wsID,
			WorkspaceName: rt.wsName,
			WorkspacePath: rt.wsPath,
			Title:         title,
			Preview:       preview,
			MessageCount:  rt.mcnt,
			LastActiveAt:  rt.lastTS,
		}
		hitScores[rt.id] = ftsThreadScore[rt.id] + float64(scoreHit(h, terms))
		out = append(out, h)
	}
	return out
}

func (s *Store) appendImportedSessionHits(
	out []GlobalSessionHit, seen map[string]bool, hitScores map[string]float64,
	workspaceID, projLower, engLower string, terms []string, ftsSessionScore map[string]float64, limit int,
) []GlobalSessionHit {
	conds := []string{"1=1"}
	args := []any{}
	if wsCond, wsArgs := workspaceSQLCondition("s.workspace_id", workspaceID); wsCond != "" {
		conds = append(conds, wsCond)
		args = append(args, wsArgs...)
	}
	if engLower != "" && engLower != "all" && engLower != "musedesk" {
		conds = append(conds, "s.source_engine = ?")
		args = append(args, engLower)
	}
	if projLower != "" {
		likeProj := "%" + projLower + "%"
		conds = append(conds, "(LOWER(COALESCE(w.name,'')) LIKE ? OR LOWER(s.workspace_path) LIKE ?)")
		args = append(args, likeProj, likeProj)
	}
	if len(terms) > 0 {
		orParts := make([]string, 0, len(terms)+1)
		if len(ftsSessionScore) > 0 {
			ph := make([]string, 0, len(ftsSessionScore))
			for sid := range ftsSessionScore {
				ph = append(ph, "?")
				args = append(args, sid)
			}
			orParts = append(orParts, "s.id IN ("+strings.Join(ph, ",")+")")
		}
		for _, term := range terms {
			like := "%" + term + "%"
			orParts = append(orParts, "(s.title LIKE ? OR s.preview LIKE ? OR s.workspace_path LIKE ? OR s.git_branch LIKE ? OR COALESCE(w.name,'') LIKE ?)")
			args = append(args, like, like, like, like, like)
		}
		conds = append(conds, "("+strings.Join(orParts, " OR ")+")")
	}
	sLimit := limit * 3
	if IsGeneralWorkspaceID(workspaceID) || strings.HasPrefix(strings.TrimSpace(workspaceID), "path:") {
		sLimit = limit * 10
		if sLimit < 200 {
			sLimit = 200
		}
	}
	args = append(args, sLimit)
	sqlText := fmt.Sprintf(`
SELECT s.id, s.source_engine, s.workspace_id, COALESCE(w.name, ''), s.workspace_path,
       s.title, s.preview, s.git_branch, s.message_count, s.last_active_at
FROM imported_sessions s
LEFT JOIN workspaces w ON w.id = s.workspace_id
WHERE %s
ORDER BY s.last_active_at DESC
LIMIT ?`, strings.Join(conds, " AND "))

	rows, err := s.db.Query(sqlText, args...)
	if err == nil {
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var h GlobalSessionHit
			h.Kind = "imported"
			if rows.Scan(&h.ID, &h.Engine, &h.WorkspaceID, &h.WorkspaceName, &h.WorkspacePath,
				&h.Title, &h.Preview, &h.GitBranch, &h.MessageCount, &h.LastActiveAt) == nil {
				if !recordMatchesWorkspaceScope(workspaceID, h.WorkspaceID, h.WorkspacePath) || seen[h.ID] {
					continue
				}
				seen[h.ID] = true
				hitScores[h.ID] = ftsSessionScore[h.ID] + float64(scoreHit(h, terms))
				out = append(out, h)
			}
		}
	}
	return out
}

func splitSearchTerms(q string) []string {
	q = strings.TrimSpace(q)
	if q == "" {
		return nil
	}
	raw := strings.FieldsFunc(q, func(r rune) bool {
		return r == ' ' || r == ',' || r == '，' || r == '、' || r == ';' || r == '\t' || r == '\n'
	})
	seen := map[string]bool{}
	var out []string
	for _, t := range raw {
		t = strings.TrimSpace(t)
		if t == "" || seen[strings.ToLower(t)] {
			continue
		}
		seen[strings.ToLower(t)] = true
		out = append(out, t)
		if len(out) >= 6 {
			break
		}
	}
	return out
}

func scoreHit(h GlobalSessionHit, terms []string) int {
	if len(terms) == 0 {
		return 0
	}
	score := 0
	tl := strings.ToLower(h.Title)
	pl := strings.ToLower(h.Preview)
	wl := strings.ToLower(h.WorkspaceName + " " + h.WorkspacePath + " " + h.GitBranch)
	for _, t := range terms {
		low := strings.ToLower(t)
		if strings.Contains(tl, low) {
			score += 5
		}
		if strings.Contains(pl, low) {
			score += 3
		}
		if strings.Contains(wl, low) {
			score += 2
		}
	}
	return score
}
