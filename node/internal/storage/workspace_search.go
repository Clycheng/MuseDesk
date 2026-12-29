package storage

import (
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	workspaceSearchDefaultLimit   = 15
	workspaceSearchMaxLimit       = 30
	workspaceSearchMaxQueryRunes  = 120
	workspaceSearchMaxSnippetRune = 140
	workspaceSearchChunkSize      = 400
	workspaceDetailsMarker        = "<!--MUSEDESK_DETAILS-->"
)

// WorkspaceMessageHit represents a single message-level search match inside an authorized workspace.
type WorkspaceMessageHit struct {
	DBID     int64  `json:"dbId"`
	ThreadID string `json:"threadId"`
	Sender   string `json:"sender"`
	Snippet  string `json:"snippet"`
	TS       int64  `json:"ts"`
}

var sqlLikeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

func findRuneSubsliceFold(haystack, needle []rune) int {
	if len(needle) == 0 || len(needle) > len(haystack) {
		return -1
	}
	limit := len(haystack) - len(needle)
	for i := 0; i <= limit; i++ {
		matched := true
		for j := range needle {
			if haystack[i+j] != needle[j] {
				matched = false
				break
			}
		}
		if matched {
			return i
		}
	}
	return -1
}

// ExtractWorkspaceSearchSnippet strips the details fold marker, normalizes whitespace,
// and extracts a centered snippet of at most maxRunes runes around the first query match.
func ExtractWorkspaceSearchSnippet(rawText, query string, maxRunes int) string {
	if maxRunes <= 0 {
		maxRunes = workspaceSearchMaxSnippetRune
	}
	cleaned := strings.Join(strings.Fields(strings.ReplaceAll(rawText, workspaceDetailsMarker, " ")), " ")
	if cleaned == "" {
		return ""
	}
	runes := []rune(cleaned)
	if len(runes) <= maxRunes {
		return cleaned
	}
	matchIdx := findRuneSubsliceFold([]rune(strings.ToLower(cleaned)), []rune(strings.ToLower(strings.TrimSpace(query))))
	if matchIdx < 0 {
		if maxRunes <= 1 {
			return "…"
		}
		return string(runes[:maxRunes-1]) + "…"
	}
	start := max(0, matchIdx-maxRunes/4)
	end := min(len(runes), start+maxRunes)
	if end-start < maxRunes {
		start = max(0, end-maxRunes)
	}
	budget := maxRunes
	if start > 0 {
		budget--
	}
	if end < len(runes) {
		budget--
	}
	budget = max(1, budget)
	if end-start > budget {
		if matchIdx-start >= budget {
			start = max(0, matchIdx-budget/3)
		}
		end = min(len(runes), start+budget)
		start = max(0, end-budget)
	}
	var sb strings.Builder
	if start > 0 {
		sb.WriteRune('…')
	}
	sb.WriteString(string(runes[start:end]))
	if end < len(runes) {
		sb.WriteRune('…')
	}
	return sb.String()
}

func dedupeNonEmptyThreadIDs(threadIDs []string) []string {
	seen := make(map[string]struct{}, len(threadIDs))
	cleanIDs := make([]string, 0, len(threadIDs))
	for _, raw := range threadIDs {
		if tid := strings.TrimSpace(raw); tid != "" {
			if _, dup := seen[tid]; !dup {
				seen[tid] = struct{}{}
				cleanIDs = append(cleanIDs, tid)
			}
		}
	}
	return cleanIDs
}

func (s *Store) queryWorkspaceMessageChunk(chunk []string, likeArg, query string, limit int) ([]WorkspaceMessageHit, error) {
	placeholders := make([]string, len(chunk))
	args := make([]any, 0, len(chunk)+2)
	for i, tid := range chunk {
		placeholders[i] = "?"
		args = append(args, tid)
	}
	args = append(args, likeArg, limit)

	sqlText := fmt.Sprintf(`
SELECT id, thread_id, sender, text, ts
FROM messages
WHERE thread_id IN (%s)
  AND sender != 'system'
  AND TRIM(text) != ''
  AND LOWER(text) LIKE LOWER(?) ESCAPE '\'
ORDER BY ts DESC, id DESC
LIMIT ?`, strings.Join(placeholders, ","))

	rows, err := s.db.Query(sqlText, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	hits := make([]WorkspaceMessageHit, 0)
	for rows.Next() {
		var hit WorkspaceMessageHit
		var rawText string
		if err := rows.Scan(&hit.DBID, &hit.ThreadID, &hit.Sender, &rawText, &hit.TS); err != nil {
			return nil, err
		}
		hit.Snippet = ExtractWorkspaceSearchSnippet(rawText, query, workspaceSearchMaxSnippetRune)
		hits = append(hits, hit)
	}
	return hits, rows.Err()
}

// SearchWorkspaceMessages searches non-system messages strictly within the supplied threadIDs,
// escaping SQL LIKE wildcards so 2-character CJK words and literal %/_ match accurately.
func (s *Store) SearchWorkspaceMessages(threadIDs []string, query string, limit int) ([]WorkspaceMessageHit, error) {
	out := make([]WorkspaceMessageHit, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	q := strings.TrimSpace(query)
	if q == "" || len(threadIDs) == 0 {
		return out, nil
	}
	if utf8.RuneCountInString(q) > workspaceSearchMaxQueryRunes {
		q = string([]rune(q)[:workspaceSearchMaxQueryRunes])
	}
	if limit <= 0 {
		limit = workspaceSearchDefaultLimit
	} else if limit > workspaceSearchMaxLimit {
		limit = workspaceSearchMaxLimit
	}
	cleanIDs := dedupeNonEmptyThreadIDs(threadIDs)
	if len(cleanIDs) == 0 {
		return out, nil
	}

	likeArg := "%" + sqlLikeEscaper.Replace(q) + "%"
	for offset := 0; offset < len(cleanIDs); offset += workspaceSearchChunkSize {
		chunk := cleanIDs[offset:min(len(cleanIDs), offset+workspaceSearchChunkSize)]
		hits, err := s.queryWorkspaceMessageChunk(chunk, likeArg, q, limit)
		if err != nil {
			return out, err
		}
		out = append(out, hits...)
	}
	if len(cleanIDs) > workspaceSearchChunkSize && len(out) > 1 {
		sort.SliceStable(out, func(i, j int) bool {
			if out[i].TS != out[j].TS {
				return out[i].TS > out[j].TS
			}
			return out[i].DBID > out[j].DBID
		})
		if len(out) > limit {
			out = out[:limit]
		}
	}
	return out, nil
}
