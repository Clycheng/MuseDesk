package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

func (s *Store) SaveAgent(a AgentRow) error {
	if s == nil {
		return nil
	}
	pm := a.PermissionMode
	if pm == "" {
		pm = "auto"
	}
	trustedJSON := strings.TrimSpace(a.TrustedRelayTargetsJSON)
	if trustedJSON == "" {
		trustedJSON = "[]"
	}
	adminFlag := 0
	if a.IsPlatformAdmin {
		adminFlag = 1
	}
	_, err := s.db.Exec(`
INSERT INTO agents(id, name, role, engine, model, workspace_path, permission_mode, status, profile_json, trusted_relay_targets_json, is_platform_admin, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  role=excluded.role,
  engine=excluded.engine,
  model=excluded.model,
  workspace_path=excluded.workspace_path,
  permission_mode=excluded.permission_mode,
  status=excluded.status,
  profile_json=excluded.profile_json,
  trusted_relay_targets_json=excluded.trusted_relay_targets_json,
  is_platform_admin=excluded.is_platform_admin`,
		a.ID, a.Name, a.Role, a.Engine, a.Model, a.WorkspacePath, pm, a.Status, a.ProfileJSON, trustedJSON, adminFlag, time.Now().UnixMilli(),
	)
	return err
}

// IsAgentPlatformAdmin queries the authoritative persisted is_platform_admin flag in WAL mode.
// Fails closed (returns false) when the store is unavailable or the agent does not exist.
func (s *Store) IsAgentPlatformAdmin(agentID string) (bool, error) {
	if s == nil || s.db == nil || strings.TrimSpace(agentID) == "" {
		return false, nil
	}
	var flag int
	err := s.db.QueryRow(`SELECT COALESCE(is_platform_admin, 0) FROM agents WHERE id = ?`, strings.TrimSpace(agentID)).Scan(&flag)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return flag != 0, nil
}

// AppendPlatformAdminAuditLog inserts a new immutable audit entry into platform_admin_audit_logs.
// No delete or update methods are exposed for this table.
func (s *Store) AppendPlatformAdminAuditLog(row PlatformAdminAuditRow) error {
	if s == nil || s.db == nil {
		return nil
	}
	resJSON := strings.TrimSpace(row.ResultSummaryJSON)
	if resJSON == "" {
		resJSON = "{}"
	}
	ts := row.TS
	if ts <= 0 {
		ts = time.Now().UnixMilli()
	}
	_, err := s.db.Exec(`
INSERT INTO platform_admin_audit_logs(id, ts, caller_agent_id, caller_agent_name, caller_thread_id, action_type, plan_summary, decision, result_summary_json, error_detail)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		row.ID, ts, row.CallerAgentID, row.CallerAgentName, row.CallerThreadID,
		row.ActionType, row.PlanSummary, row.Decision, resJSON, row.ErrorDetail,
	)
	return err
}

// ListPlatformAdminAuditLogs returns the most recent platform admin audit logs in descending timestamp order.
func (s *Store) ListPlatformAdminAuditLogs(limit int) ([]PlatformAdminAuditRow, error) {
	out := make([]PlatformAdminAuditRow, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	if limit <= 0 {
		limit = 50
	}
	if limit > 500 {
		limit = 500
	}
	rows, err := s.db.Query(`SELECT id, ts, caller_agent_id, caller_agent_name, caller_thread_id, action_type, plan_summary, decision, result_summary_json, error_detail FROM platform_admin_audit_logs ORDER BY ts DESC, rowid DESC LIMIT ?`, limit)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var r PlatformAdminAuditRow
		if err := rows.Scan(&r.ID, &r.TS, &r.CallerAgentID, &r.CallerAgentName, &r.CallerThreadID, &r.ActionType, &r.PlanSummary, &r.Decision, &r.ResultSummaryJSON, &r.ErrorDetail); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *Store) SaveThread(t ThreadRow) error {
	if s == nil {
		return nil
	}
	memJSON, _ := json.Marshal(t.Members)
	refs := t.NativeRefs
	if refs == nil {
		refs = map[string]string{}
	}
	refsJSON, _ := json.Marshal(refs)
	synced := t.SyncedCounts
	if synced == nil {
		synced = map[string]int{}
	}
	syncedJSON, _ := json.Marshal(synced)
	_, err := s.db.Exec(`
INSERT INTO threads(id, type, name, agent_id, members_json, lead_agent_id, workspace_id, workspace_path, native_refs_json, synced_counts_json, source_session_id, workflow_json, relay_max_turns, relay_checkpoint_json, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  members_json=excluded.members_json,
  lead_agent_id=excluded.lead_agent_id,
  workspace_id=excluded.workspace_id,
  workspace_path=excluded.workspace_path,
  native_refs_json=excluded.native_refs_json,
  synced_counts_json=excluded.synced_counts_json,
  source_session_id=excluded.source_session_id,
  workflow_json=excluded.workflow_json,
  relay_max_turns=excluded.relay_max_turns,
  relay_checkpoint_json=excluded.relay_checkpoint_json`,
		t.ID, t.Type, t.Name, t.AgentID, string(memJSON), t.LeadAgentID, t.WorkspaceID, t.WorkspacePath, string(refsJSON), string(syncedJSON), t.SourceSessionID, t.WorkflowJSON, t.RelayMaxTurns, t.RelayCheckpointJSON, time.Now().UnixMilli(),
	)
	if err == nil && s.hasFTS && strings.TrimSpace(t.Name) != "" {
		s.upsertFTS("thread", t.ID, s.ResolveEffectiveWorkspaceScope(t.WorkspaceID, t.WorkspacePath), t.Name, t.WorkspacePath)
	}
	return err
}

func (s *Store) AppendMessage(m MessageRow) error {
	_, err := s.AppendMessageWithID(m)
	return err
}

// UpdateMessageWorkflowMeta updates the persisted workflow_meta_json on the matching message row.
func (s *Store) UpdateMessageWorkflowMeta(threadID, sender string, ts int64, metaJSON string) error {
	if s == nil || threadID == "" || ts <= 0 {
		return nil
	}
	_, err := s.db.Exec(
		`UPDATE messages SET workflow_meta_json = ? WHERE id = (
			SELECT id FROM messages WHERE thread_id = ? AND sender = ? AND ts = ? ORDER BY id DESC LIMIT 1
		)`,
		metaJSON, threadID, sender, ts,
	)
	return err
}

func (s *Store) DeleteAgent(id string) error {
	if s == nil || id == "" {
		return nil
	}
	_, err := s.db.Exec(`DELETE FROM agents WHERE id = ?`, id)
	return err
}

func (s *Store) DeleteThread(threadID string) error {
	if s == nil || threadID == "" {
		return nil
	}
	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	for _, q := range []string{
		`DELETE FROM messages WHERE thread_id = ?`,
		`DELETE FROM memory_items WHERE thread_id = ?`,
		`DELETE FROM session_epochs WHERE thread_id = ?`,
		`DELETE FROM thread_memory_config WHERE thread_id = ?`,
		`DELETE FROM thread_read_cursors WHERE thread_id = ?`,
	} {
		if _, err := tx.Exec(q, threadID); err != nil {
			return err
		}
	}
	if s.hasFTS {
		_, _ = tx.Exec(`DELETE FROM memory_fts WHERE kind = 'thread' AND item_id = ?`, threadID)
		_, _ = tx.Exec(`DELETE FROM memory_fts WHERE kind = 'memory_item' AND item_id IN (SELECT id FROM memory_items WHERE thread_id = ?)`, threadID)
	}
	if s.hasTrigramFTS {
		_, _ = tx.Exec(`DELETE FROM memory_fts_trigram WHERE kind = 'thread' AND item_id = ?`, threadID)
		_, _ = tx.Exec(`DELETE FROM memory_fts_trigram WHERE kind = 'memory_item' AND item_id IN (SELECT id FROM memory_items WHERE thread_id = ?)`, threadID)
	}
	if _, err := tx.Exec(`DELETE FROM threads WHERE id = ?`, threadID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) ClearThreadMessages(threadID string) error {
	if s == nil || threadID == "" {
		return nil
	}
	_, err := s.db.Exec(`DELETE FROM messages WHERE thread_id = ?`, threadID)
	if err == nil {
		s.deleteFTS("thread", threadID)
	}
	return err
}

func (s *Store) refreshThreadFTS(threadID string) {
	if (!s.hasFTS && !s.hasTrigramFTS) || s.db == nil || threadID == "" {
		return
	}
	var name, wsID, wsPath string
	if err := s.db.QueryRow(`SELECT name, workspace_id, workspace_path FROM threads WHERE id = ?`, threadID).Scan(&name, &wsID, &wsPath); err != nil {
		return
	}
	// Index the full non-system message history (no LIMIT 12 truncation) with a generous rune budget.
	rows, err := s.db.Query(`SELECT text FROM messages WHERE thread_id = ? AND sender != 'system' ORDER BY id ASC`, threadID)
	if err != nil {
		return
	}
	const maxPerMsgRunes = 600
	const maxTotalRunes = 200000
	var parts []string
	totalRunes := 0
	for rows.Next() {
		var txt string
		if rows.Scan(&txt) == nil {
			txt = strings.TrimSpace(txt)
			if txt == "" {
				continue
			}
			runes := []rune(txt)
			if len(runes) > maxPerMsgRunes {
				txt = string(runes[:maxPerMsgRunes])
				runes = runes[:maxPerMsgRunes]
			}
			if totalRunes+len(runes) > maxTotalRunes {
				rem := maxTotalRunes - totalRunes
				if rem > 0 {
					parts = append(parts, string(runes[:rem]))
				}
				break
			}
			parts = append(parts, txt)
			totalRunes += len(runes)
		}
	}
	_ = rows.Close()
	if name == "" && len(parts) > 0 {
		firstRunes := []rune(parts[0])
		if len(firstRunes) > 80 {
			name = string(firstRunes[:80])
		} else {
			name = parts[0]
		}
	}
	s.upsertFTS("thread", threadID, s.ResolveEffectiveWorkspaceScope(wsID, wsPath), name, wsPath+" "+strings.Join(parts, " "))
}

func (s *Store) LoadAll() ([]AgentRow, []ThreadRow, map[string][]MessageRow, error) {
	if s == nil {
		return nil, nil, nil, nil
	}
	var agents []AgentRow
	rows, err := s.db.Query(`SELECT id, name, role, engine, COALESCE(model, ''), workspace_path, COALESCE(permission_mode, 'auto'), status, COALESCE(profile_json, ''), COALESCE(trusted_relay_targets_json, '[]'), COALESCE(is_platform_admin, 0) FROM agents ORDER BY created_at ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for rows.Next() {
		var a AgentRow
		var adminFlag int
		if err := rows.Scan(&a.ID, &a.Name, &a.Role, &a.Engine, &a.Model, &a.WorkspacePath, &a.PermissionMode, &a.Status, &a.ProfileJSON, &a.TrustedRelayTargetsJSON, &adminFlag); err == nil {
			a.Status = "idle"
			a.IsPlatformAdmin = adminFlag != 0
			if a.PermissionMode == "" {
				a.PermissionMode = "auto"
			}
			agents = append(agents, a)
		}
	}
	_ = rows.Close()

	var threads []ThreadRow
	trows, err := s.db.Query(`SELECT id, type, name, agent_id, members_json, lead_agent_id, workspace_id, workspace_path, native_refs_json, COALESCE(synced_counts_json, '{}'), source_session_id, COALESCE(workflow_json, ''), COALESCE(relay_max_turns, 0), COALESCE(relay_checkpoint_json, '') FROM threads ORDER BY created_at ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for trows.Next() {
		var t ThreadRow
		var memJSON, refsJSON, syncedJSON string
		if err := trows.Scan(&t.ID, &t.Type, &t.Name, &t.AgentID, &memJSON, &t.LeadAgentID, &t.WorkspaceID, &t.WorkspacePath, &refsJSON, &syncedJSON, &t.SourceSessionID, &t.WorkflowJSON, &t.RelayMaxTurns, &t.RelayCheckpointJSON); err == nil {
			_ = json.Unmarshal([]byte(memJSON), &t.Members)
			t.NativeRefs = map[string]string{}
			_ = json.Unmarshal([]byte(refsJSON), &t.NativeRefs)
			t.SyncedCounts = map[string]int{}
			_ = json.Unmarshal([]byte(syncedJSON), &t.SyncedCounts)
			threads = append(threads, t)
		}
	}
	_ = trows.Close()

	msgs := map[string][]MessageRow{}
	mrows, err := s.db.Query(`SELECT ` + messageRowSelectColumns + ` FROM messages ORDER BY id ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for mrows.Next() {
		if m, serr := scanMessageRow(mrows); serr == nil {
			msgs[m.ThreadID] = append(msgs[m.ThreadID], m)
		}
	}
	_ = mrows.Close()
	return agents, threads, msgs, nil
}

// GetThreadWithMessages reads a MuseDesk-native thread and its recent messages on demand.
func (s *Store) GetThreadWithMessages(threadID string, limit int) (*ThreadRow, []MessageRow, error) {
	if s == nil {
		return nil, nil, fmt.Errorf("store unavailable")
	}
	if limit <= 0 || limit > 200 {
		limit = 60
	}
	var t ThreadRow
	var memJSON, refsJSON, syncedJSON string
	err := s.db.QueryRow(`SELECT id, type, name, agent_id, members_json, lead_agent_id, workspace_id, workspace_path, native_refs_json, COALESCE(synced_counts_json, '{}'), source_session_id, COALESCE(workflow_json, ''), COALESCE(relay_max_turns, 0), COALESCE(relay_checkpoint_json, '') FROM threads WHERE id = ?`, threadID).Scan(
		&t.ID, &t.Type, &t.Name, &t.AgentID, &memJSON, &t.LeadAgentID, &t.WorkspaceID, &t.WorkspacePath, &refsJSON, &syncedJSON, &t.SourceSessionID, &t.WorkflowJSON, &t.RelayMaxTurns, &t.RelayCheckpointJSON,
	)
	if err == sql.ErrNoRows {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	_ = json.Unmarshal([]byte(memJSON), &t.Members)
	t.NativeRefs = map[string]string{}
	_ = json.Unmarshal([]byte(refsJSON), &t.NativeRefs)
	t.SyncedCounts = map[string]int{}
	_ = json.Unmarshal([]byte(syncedJSON), &t.SyncedCounts)

	rows, err := s.db.Query(`SELECT `+messageRowSelectColumns+` FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?`, threadID, limit)
	if err != nil {
		return &t, nil, err
	}
	defer func() { _ = rows.Close() }()
	var rev []MessageRow
	for rows.Next() {
		if m, serr := scanMessageRow(rows); serr == nil {
			rev = append(rev, m)
		}
	}
	msgs := make([]MessageRow, len(rev))
	for i := range rev {
		msgs[i] = rev[len(rev)-1-i]
	}
	return &t, msgs, nil
}
