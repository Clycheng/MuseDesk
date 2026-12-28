package storage

import (
	"database/sql"
	"strings"
)

// GetLatestAssistantMessage returns the latest non-empty assistant/agent message text
// persisted for the exact threadID (strictly scoped by thread_id, never cross-thread).
func (s *Store) GetLatestAssistantMessage(threadID string) (string, bool) {
	tid := strings.TrimSpace(threadID)
	if s == nil || s.db == nil || tid == "" {
		return "", false
	}
	var text string
	err := s.db.QueryRow(`
SELECT text
FROM messages
WHERE thread_id = ?
  AND sender != ''
  AND sender != 'user'
  AND sender != 'system'
  AND TRIM(text) != ''
ORDER BY id DESC
LIMIT 1`, tid).Scan(&text)
	if err != nil {
		if err == sql.ErrNoRows {
			return "", false
		}
		return "", false
	}
	return text, strings.TrimSpace(text) != ""
}
