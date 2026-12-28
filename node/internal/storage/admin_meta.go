package storage

import "strings"

// GetAdminEntityDeleteMeta queries authoritative created_at timestamp, message count,
// and memory item count for a single agent or group using the existing pooled SQLite handle.
func (s *Store) GetAdminEntityDeleteMeta(entityID, threadID string, isAgent bool) (createdAtMs int64, msgCount, memCount int) {
	if s == nil || s.db == nil {
		return 0, 0, 0
	}
	eid := strings.TrimSpace(entityID)
	tid := strings.TrimSpace(threadID)
	if eid != "" {
		q := `SELECT created_at FROM threads WHERE id = ?`
		if isAgent {
			q = `SELECT created_at FROM agents WHERE id = ?`
		}
		_ = s.db.QueryRow(q, eid).Scan(&createdAtMs)
	}
	if tid != "" {
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE thread_id = ?`, tid).Scan(&msgCount)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM memory_items WHERE thread_id = ?`, tid).Scan(&memCount)
	}
	return createdAtMs, msgCount, memCount
}
