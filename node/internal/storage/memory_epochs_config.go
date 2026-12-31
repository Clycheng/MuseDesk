package storage

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"
)

func (s *Store) AppendSessionEpoch(ep SessionEpoch) (SessionEpoch, error) {
	if s == nil {
		return ep, nil
	}
	ep.ThreadID = strings.TrimSpace(ep.ThreadID)
	if ep.ThreadID == "" {
		return ep, fmt.Errorf("threadId is required")
	}
	if ep.ID == "" {
		ep.ID = fmt.Sprintf("ep_%d", nextMemoryNano())
	}
	if ep.CreatedAt == 0 {
		ep.CreatedAt = time.Now().UnixMilli()
	}
	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return ep, err
	}
	defer func() { _ = tx.Rollback() }()

	if ep.EpochNum <= 0 {
		var maxNum int
		if err := tx.QueryRow(`SELECT COALESCE(MAX(epoch_num), 0) FROM session_epochs WHERE thread_id = ?`, ep.ThreadID).Scan(&maxNum); err != nil {
			return ep, err
		}
		ep.EpochNum = maxNum + 1
	}
	if _, err := tx.Exec(`
INSERT INTO session_epochs(
  id, thread_id, agent_id, engine, epoch_num, native_session_id,
  reason, context_percent, carried_count, summary_text, created_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		ep.ID, ep.ThreadID, ep.AgentID, ep.Engine, ep.EpochNum, ep.NativeSessionID,
		ep.Reason, ep.ContextPercent, ep.CarriedCount, ep.SummaryText, ep.CreatedAt,
	); err != nil {
		return ep, err
	}
	if err := tx.Commit(); err != nil {
		return ep, err
	}
	return ep, nil
}

func (s *Store) ListSessionEpochs(threadID string, limit int) ([]SessionEpoch, error) {
	out := make([]SessionEpoch, 0)
	if s == nil || threadID == "" {
		return out, nil
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(`
SELECT id, thread_id, agent_id, engine, epoch_num, native_session_id,
       reason, context_percent, carried_count, summary_text, created_at
FROM session_epochs
WHERE thread_id = ?
ORDER BY epoch_num DESC, created_at DESC
LIMIT ?`, threadID, limit)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var ep SessionEpoch
		if err := rows.Scan(
			&ep.ID, &ep.ThreadID, &ep.AgentID, &ep.Engine, &ep.EpochNum, &ep.NativeSessionID,
			&ep.Reason, &ep.ContextPercent, &ep.CarriedCount, &ep.SummaryText, &ep.CreatedAt,
		); err == nil {
			out = append(out, ep)
		}
	}
	return out, rows.Err()
}

func (s *Store) GetThreadMemoryConfig(threadID string) (ThreadMemoryConfig, error) {
	cfg := ThreadMemoryConfig{
		ThreadID:      threadID,
		AutoHandoff:   true,
		SoftThreshold: 70,
		HardThreshold: 78,
	}
	if s == nil || threadID == "" {
		return cfg, nil
	}
	var autoHandoff int
	err := s.db.QueryRow(`
SELECT thread_id, auto_handoff, soft_threshold, hard_threshold,
       compaction_rescues, last_handoff_msg_count, last_heartbeat_msg_count,
       COALESCE(last_handoff_at, 0)
FROM thread_memory_config
WHERE thread_id = ?`, threadID).Scan(
		&cfg.ThreadID, &autoHandoff, &cfg.SoftThreshold, &cfg.HardThreshold,
		&cfg.CompactionRescues, &cfg.LastHandoffMsgCount, &cfg.LastHeartbeatMsgCount,
		&cfg.LastHandoffAt,
	)
	if err == sql.ErrNoRows {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	cfg.AutoHandoff = autoHandoff != 0
	if cfg.SoftThreshold <= 0 {
		cfg.SoftThreshold = 70
	}
	if cfg.HardThreshold <= 0 {
		cfg.HardThreshold = 78
	}
	return cfg, nil
}

func (s *Store) SaveThreadMemoryConfig(cfg ThreadMemoryConfig) error {
	if s == nil {
		return nil
	}
	cfg.ThreadID = strings.TrimSpace(cfg.ThreadID)
	if cfg.ThreadID == "" {
		return fmt.Errorf("threadId is required")
	}
	if cfg.SoftThreshold <= 0 {
		cfg.SoftThreshold = 70
	}
	if cfg.HardThreshold <= 0 {
		cfg.HardThreshold = 78
	}
	_, err := s.db.Exec(`
INSERT INTO thread_memory_config(
  thread_id, auto_handoff, soft_threshold, hard_threshold,
  compaction_rescues, last_handoff_msg_count, last_heartbeat_msg_count, last_handoff_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(thread_id) DO UPDATE SET
  auto_handoff = excluded.auto_handoff,
  soft_threshold = excluded.soft_threshold,
  hard_threshold = excluded.hard_threshold,
  compaction_rescues = excluded.compaction_rescues,
  last_handoff_msg_count = excluded.last_handoff_msg_count,
  last_heartbeat_msg_count = excluded.last_heartbeat_msg_count,
  last_handoff_at = excluded.last_handoff_at`,
		cfg.ThreadID, boolToInt(cfg.AutoHandoff), cfg.SoftThreshold, cfg.HardThreshold,
		cfg.CompactionRescues, cfg.LastHandoffMsgCount, cfg.LastHeartbeatMsgCount, cfg.LastHandoffAt,
	)
	return err
}

// GetThreadMessagesRange returns 1-based indexed messages in [centerSeq-window, centerSeq+window]
// along with the total message count in the thread, for exact virtual-memory lazy hydration.
func (s *Store) GetThreadMessagesRange(threadID string, centerSeq int, window int) ([]MessageRow, int, error) {
	out := make([]MessageRow, 0)
	if s == nil || threadID == "" {
		return out, 0, nil
	}
	if window < 0 {
		window = 0
	}
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE thread_id = ?`, threadID).Scan(&total); err != nil {
		return out, 0, err
	}
	if total == 0 {
		return out, 0, nil
	}
	startSeq := max(1, centerSeq-window)
	endSeq := min(total, centerSeq+window)
	if startSeq > endSeq || startSeq > total || endSeq < 1 {
		return out, total, nil
	}
	rows, err := s.db.Query(`
SELECT thread_id, sender, engine, text, steps,
       COALESCE(attachments_json, '[]'), COALESCE(citations_json, '[]'),
       COALESCE(relay_meta_json, ''), COALESCE(relay_receipts_json, '[]'), ts
FROM messages
WHERE thread_id = ?
ORDER BY id ASC
LIMIT ? OFFSET ?`, threadID, endSeq-startSeq+1, startSeq-1)
	if err != nil {
		return out, total, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var m MessageRow
		if err := rows.Scan(&m.ThreadID, &m.From, &m.Engine, &m.Text, &m.Steps, &m.AttachmentsJSON, &m.CitationsJSON, &m.RelayMetaJSON, &m.RelayReceiptsJSON, &m.TS); err == nil {
			out = append(out, m)
		}
	}
	return out, total, rows.Err()
}
