package storage

import (
	"context"
	"database/sql"
	"strings"
	"time"
)

// ThreadReadCursorRow persists the monotonic read watermark for a single thread.
type ThreadReadCursorRow struct {
	ThreadID       string `json:"threadId"`
	LastReadMsgID  int64  `json:"lastReadMsgId"`
	LastReadTS     int64  `json:"lastReadTs"`
	CountableCount int    `json:"countableCount"`
	UpdatedAt      int64  `json:"updatedAt"`
}

func (s *Store) initReadCursorsTable() error {
	if s == nil || s.db == nil {
		return nil
	}
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS thread_read_cursors (
  thread_id TEXT PRIMARY KEY,
  last_read_msg_id INTEGER NOT NULL DEFAULT 0,
  last_read_ts INTEGER NOT NULL DEFAULT 0,
  countable_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);`)
	return err
}

const upsertReadCursorSQL = `
INSERT INTO thread_read_cursors (thread_id, last_read_msg_id, last_read_ts, countable_count, updated_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(thread_id) DO UPDATE SET
  last_read_msg_id = MAX(last_read_msg_id, excluded.last_read_msg_id),
  last_read_ts = MAX(last_read_ts, excluded.last_read_ts),
  countable_count = CASE
    WHEN excluded.last_read_ts > last_read_ts THEN excluded.countable_count
    WHEN excluded.last_read_ts = last_read_ts THEN MAX(countable_count, excluded.countable_count)
    ELSE countable_count
  END,
  updated_at = MAX(updated_at, excluded.updated_at)`

const selectReadCursorCols = `SELECT thread_id, last_read_msg_id, last_read_ts, countable_count, updated_at FROM thread_read_cursors`

// UpsertThreadReadCursor merges a single read cursor monotonically (MAX never regresses).
func (s *Store) UpsertThreadReadCursor(c ThreadReadCursorRow) (ThreadReadCursorRow, error) {
	rows, err := s.UpsertThreadReadCursors([]ThreadReadCursorRow{c})
	if err != nil || len(rows) == 0 {
		return ThreadReadCursorRow{}, err
	}
	return rows[0], nil
}

// UpsertThreadReadCursors monotonically merges a batch of read cursors in one transaction.
func (s *Store) UpsertThreadReadCursors(list []ThreadReadCursorRow) ([]ThreadReadCursorRow, error) {
	if s == nil || s.db == nil || len(list) == 0 {
		return nil, nil
	}
	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	now := time.Now().UnixMilli()
	out, seen := make([]ThreadReadCursorRow, 0, len(list)), make(map[string]int, len(list))
	for _, raw := range list {
		tid := strings.TrimSpace(raw.ThreadID)
		if tid == "" {
			continue
		}
		msgID, ts, cnt, upd := max(raw.LastReadMsgID, 0), max(raw.LastReadTS, 0), max(raw.CountableCount, 0), raw.UpdatedAt
		if upd <= 0 {
			upd = now
		}
		if _, err := tx.Exec(upsertReadCursorSQL, tid, msgID, ts, cnt, upd); err != nil {
			return nil, err
		}
		var merged ThreadReadCursorRow
		if err := tx.QueryRow(selectReadCursorCols+` WHERE thread_id = ?`, tid).Scan(
			&merged.ThreadID, &merged.LastReadMsgID, &merged.LastReadTS, &merged.CountableCount, &merged.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if idx, exists := seen[tid]; exists {
			out[idx] = merged
		} else {
			seen[tid] = len(out)
			out = append(out, merged)
		}
	}
	return out, tx.Commit()
}

// GetThreadReadCursor fetches the persisted read watermark for threadID (nil if none).
func (s *Store) GetThreadReadCursor(threadID string) (*ThreadReadCursorRow, error) {
	tid := strings.TrimSpace(threadID)
	if s == nil || s.db == nil || tid == "" {
		return nil, nil
	}
	var row ThreadReadCursorRow
	err := s.db.QueryRow(selectReadCursorCols+` WHERE thread_id = ?`, tid).Scan(
		&row.ThreadID, &row.LastReadMsgID, &row.LastReadTS, &row.CountableCount, &row.UpdatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// ListThreadReadCursors returns all persisted read cursors keyed by threadId.
func (s *Store) ListThreadReadCursors() (map[string]ThreadReadCursorRow, error) {
	if s == nil || s.db == nil {
		return map[string]ThreadReadCursorRow{}, nil
	}
	rows, err := s.db.Query(selectReadCursorCols)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	res := make(map[string]ThreadReadCursorRow)
	for rows.Next() {
		var r ThreadReadCursorRow
		if err := rows.Scan(&r.ThreadID, &r.LastReadMsgID, &r.LastReadTS, &r.CountableCount, &r.UpdatedAt); err != nil {
			return nil, err
		}
		res[r.ThreadID] = r
	}
	return res, rows.Err()
}

// GetLatestUserMessageTS returns the timestamp (ms) of the latest user message in threadID (0 if none).
func (s *Store) GetLatestUserMessageTS(threadID string) (int64, error) {
	tid := strings.TrimSpace(threadID)
	if s == nil || s.db == nil || tid == "" {
		return 0, nil
	}
	var ts sql.NullInt64
	if err := s.db.QueryRow(`SELECT MAX(ts) FROM messages WHERE thread_id = ? AND sender = 'user'`, tid).Scan(&ts); err != nil || !ts.Valid {
		return 0, err
	}
	return ts.Int64, nil
}
