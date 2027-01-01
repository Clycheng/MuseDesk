package storage

import (
	"fmt"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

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

func trigramBoostForTerms(terms []string) float64 {
	for _, t := range terms {
		if containsCJK(t) {
			return 3.5
		}
	}
	return 2.0
}

func mergeFTSHit(byKey map[string]ftsMatch, m ftsMatch, boost float64) {
	key := m.Kind + "\x00" + m.ItemID
	// FTS5 bm25() returns smaller (more negative) values for better matches.
	score := -m.Score + boost
	if score < 0.1 {
		score = 0.1
	}
	if prev, ok := byKey[key]; ok {
		prev.Score += score
		byKey[key] = prev
		return
	}
	m.Score = score
	byKey[key] = m
}

func (s *Store) queryFTSChannel(table, matchExpr, kindClause, wsClause string, kindArgs, wsArgs []any, limit int, boost float64, byKey map[string]ftsMatch) {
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
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var m ftsMatch
		if rows.Scan(&m.Kind, &m.ItemID, &m.WorkspaceID, &m.Score) == nil {
			mergeFTSHit(byKey, m, boost)
		}
	}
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

	byKey := map[string]ftsMatch{}
	if s.hasFTS {
		s.queryFTSChannel("memory_fts", buildUnicodeFTSQuery(terms), kindClause, wsClause, kindArgs, wsArgs, limit, 2.0, byKey)
	}
	if s.hasTrigramFTS {
		s.queryFTSChannel("memory_fts_trigram", buildTrigramFTSQuery(terms), kindClause, wsClause, kindArgs, wsArgs, limit, trigramBoostForTerms(terms), byKey)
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
