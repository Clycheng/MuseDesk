package storage

import (
	"context"
	"database/sql"
	"strings"
)

const (
	defaultMessagesPageLimit = 30
	maxMessagesPageLimit     = 50
	messageRowSelectColumns  = `id, thread_id, sender, engine, text, steps, COALESCE(attachments_json, '[]'), COALESCE(citations_json, '[]'), COALESCE(relay_meta_json, ''), COALESCE(relay_receipts_json, '[]'), COALESCE(admin_receipts_json, '[]'), COALESCE(workflow_meta_json, ''), COALESCE(sender_user_id, ''), COALESCE(sender_name, ''), COALESCE(sender_role, ''), ts`
)

func normalizeMessageRowDefaults(m MessageRow) (attJSON, citJSON, receiptsJSON, adminReceiptsJSON string) {
	attJSON = m.AttachmentsJSON
	if attJSON == "" {
		attJSON = "[]"
	}
	citJSON = m.CitationsJSON
	if citJSON == "" {
		citJSON = "[]"
	}
	receiptsJSON = m.RelayReceiptsJSON
	if receiptsJSON == "" {
		receiptsJSON = "[]"
	}
	adminReceiptsJSON = m.AdminReceiptsJSON
	if adminReceiptsJSON == "" {
		adminReceiptsJSON = "[]"
	}
	return attJSON, citJSON, receiptsJSON, adminReceiptsJSON
}

// AppendMessageWithID inserts a message row into SQLite and returns its autoincrement row ID.
func (s *Store) AppendMessageWithID(m MessageRow) (int64, error) {
	if s == nil || s.db == nil {
		return 0, nil
	}
	attJSON, citJSON, receiptsJSON, adminReceiptsJSON := normalizeMessageRowDefaults(m)
	res, err := s.db.Exec(
		`INSERT INTO messages(thread_id, sender, engine, text, steps, attachments_json, citations_json, relay_meta_json, relay_receipts_json, admin_receipts_json, workflow_meta_json, sender_user_id, sender_name, sender_role, ts) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		m.ThreadID, m.From, m.Engine, m.Text, m.Steps, attJSON, citJSON, m.RelayMetaJSON, receiptsJSON, adminReceiptsJSON, m.WorkflowMetaJSON, m.SenderUserID, m.SenderName, m.SenderRole, m.TS,
	)
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	if s.hasFTS && m.From != "system" && strings.TrimSpace(m.Text) != "" {
		s.refreshThreadFTS(m.ThreadID)
	}
	return id, nil
}

// BatchAppendMessages inserts multiple message rows inside a single SQLite transaction.
func (s *Store) BatchAppendMessages(msgs []MessageRow) error {
	if s == nil || s.db == nil || len(msgs) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.Prepare(`INSERT INTO messages(thread_id, sender, engine, text, steps, attachments_json, citations_json, relay_meta_json, relay_receipts_json, admin_receipts_json, workflow_meta_json, sender_user_id, sender_name, sender_role, ts) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()

	for _, m := range msgs {
		attJSON, citJSON, receiptsJSON, adminReceiptsJSON := normalizeMessageRowDefaults(m)
		if _, err := stmt.Exec(
			m.ThreadID, m.From, m.Engine, m.Text, m.Steps,
			attJSON, citJSON, m.RelayMetaJSON, receiptsJSON, adminReceiptsJSON, m.WorkflowMetaJSON,
			m.SenderUserID, m.SenderName, m.SenderRole, m.TS,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func scanMessageRow(rows *sql.Rows) (MessageRow, error) {
	var m MessageRow
	err := rows.Scan(
		&m.ID, &m.ThreadID, &m.From, &m.Engine, &m.Text, &m.Steps,
		&m.AttachmentsJSON, &m.CitationsJSON, &m.RelayMetaJSON,
		&m.RelayReceiptsJSON, &m.AdminReceiptsJSON, &m.WorkflowMetaJSON,
		&m.SenderUserID, &m.SenderName, &m.SenderRole, &m.TS,
	)
	return m, err
}

func reverseMessageRows(in []MessageRow) []MessageRow {
	out := make([]MessageRow, len(in))
	for i := range in {
		out[i] = in[len(in)-1-i]
	}
	return out
}

// ListThreadMessagesPage returns an indexed page of messages for threadID in chronological ASC order.
// Modes:
//   - afterID > 0: catch-up messages strictly after afterID (id > afterID ORDER BY id ASC LIMIT limit)
//   - beforeID > 0: older history strictly before beforeID (id < beforeID ORDER BY id DESC LIMIT limit+1, reversed)
//   - otherwise (initial): latest messages (ORDER BY id DESC LIMIT limit+1, reversed)
func (s *Store) ListThreadMessagesPage(threadID string, beforeID, afterID int64, limit int) (rows []MessageRow, total int, hasMoreBefore bool, err error) {
	tid := strings.TrimSpace(threadID)
	if s == nil || s.db == nil || tid == "" {
		return []MessageRow{}, 0, false, nil
	}
	if limit <= 0 {
		limit = defaultMessagesPageLimit
	}
	if limit > maxMessagesPageLimit {
		limit = maxMessagesPageLimit
	}
	if err = s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE thread_id = ?`, tid).Scan(&total); err != nil {
		return nil, 0, false, err
	}

	if afterID > 0 {
		qrows, qerr := s.db.Query(
			`SELECT `+messageRowSelectColumns+` FROM messages WHERE thread_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
			tid, afterID, limit+1,
		)
		if qerr != nil {
			return nil, total, false, qerr
		}
		defer func() { _ = qrows.Close() }()
		out := make([]MessageRow, 0, limit+1)
		for qrows.Next() {
			m, serr := scanMessageRow(qrows)
			if serr != nil {
				return nil, total, false, serr
			}
			out = append(out, m)
		}
		if err = qrows.Err(); err != nil {
			return nil, total, false, err
		}
		hasMoreAfter := false
		if len(out) > limit {
			hasMoreAfter = true
			out = out[:limit]
		}
		return out, total, hasMoreAfter, nil
	}

	var qrows *sql.Rows
	if beforeID > 0 {
		qrows, err = s.db.Query(
			`SELECT `+messageRowSelectColumns+` FROM messages WHERE thread_id = ? AND id < ? ORDER BY id DESC LIMIT ?`,
			tid, beforeID, limit+1,
		)
	} else {
		qrows, err = s.db.Query(
			`SELECT `+messageRowSelectColumns+` FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?`,
			tid, limit+1,
		)
	}
	if err != nil {
		return nil, total, false, err
	}
	defer func() { _ = qrows.Close() }()

	rev := make([]MessageRow, 0, limit+1)
	for qrows.Next() {
		m, serr := scanMessageRow(qrows)
		if serr != nil {
			return nil, total, false, serr
		}
		rev = append(rev, m)
	}
	if err = qrows.Err(); err != nil {
		return nil, total, false, err
	}
	if len(rev) > limit {
		hasMoreBefore = true
		rev = rev[:limit]
	}
	return reverseMessageRows(rev), total, hasMoreBefore, nil
}

// GetMessageStepsByID returns the persisted steps JSON for (threadID, msgID) with strict thread scoping.
func (s *Store) GetMessageStepsByID(threadID string, msgID int64) (steps string, found bool, err error) {
	tid := strings.TrimSpace(threadID)
	if s == nil || s.db == nil || tid == "" || msgID <= 0 {
		return "", false, nil
	}
	err = s.db.QueryRow(`SELECT steps FROM messages WHERE id = ? AND thread_id = ?`, msgID, tid).Scan(&steps)
	if err == sql.ErrNoRows {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return steps, true, nil
}

// GetMessageTextByID returns the persisted full text for (threadID, msgID) with strict thread scoping.
func (s *Store) GetMessageTextByID(threadID string, msgID int64) (text string, found bool, err error) {
	tid := strings.TrimSpace(threadID)
	if s == nil || s.db == nil || tid == "" || msgID <= 0 {
		return "", false, nil
	}
	err = s.db.QueryRow(`SELECT text FROM messages WHERE id = ? AND thread_id = ?`, msgID, tid).Scan(&text)
	if err == sql.ErrNoRows {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return text, true, nil
}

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
