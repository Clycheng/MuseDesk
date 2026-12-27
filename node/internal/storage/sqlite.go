package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type AgentRow struct {
	ID                      string
	Name                    string
	Role                    string
	Engine                  string
	WorkspacePath           string
	PermissionMode          string
	Status                  string
	ProfileJSON             string
	TrustedRelayTargetsJSON string
	IsPlatformAdmin         bool
}

type ThreadRow struct {
	ID                  string
	Type                string
	Name                string
	AgentID             string
	Members             []string
	LeadAgentID         string
	WorkspaceID         string
	WorkspacePath       string
	NativeRefs          map[string]string
	SyncedCounts        map[string]int
	SourceSessionID     string
	WorkflowJSON        string
	RelayMaxTurns       int
	RelayCheckpointJSON string
}

type MessageRow struct {
	ThreadID          string
	From              string
	Engine            string
	Text              string
	Steps             string
	AttachmentsJSON   string
	CitationsJSON     string
	RelayMetaJSON     string
	RelayReceiptsJSON string
	AdminReceiptsJSON string
	WorkflowMetaJSON  string
	TS                int64
}

// PlatformAdminAuditRow represents an append-only local audit record for platform secretary control-plane actions.
type PlatformAdminAuditRow struct {
	ID                string `json:"id"`
	TS                int64  `json:"ts"`
	CallerAgentID     string `json:"callerAgentId"`
	CallerAgentName   string `json:"callerAgentName"`
	CallerThreadID    string `json:"callerThreadId"`
	ActionType        string `json:"actionType"`
	PlanSummary       string `json:"planSummary"`
	Decision          string `json:"decision"`
	ResultSummaryJSON string `json:"resultSummaryJson"`
	ErrorDetail       string `json:"errorDetail"`
}

// GlobalSessionHit is a compact search card returned by the Global Session Engine across
// both local terminal histories (CC / Codex / Antigravity) and MuseDesk-native threads.
type GlobalSessionHit struct {
	ID            string `json:"id"`
	Kind          string `json:"kind"` // "imported" | "thread"
	Engine        string `json:"engine"`
	WorkspaceID   string `json:"workspaceId,omitempty"`
	WorkspaceName string `json:"workspaceName,omitempty"`
	WorkspacePath string `json:"workspacePath,omitempty"`
	Title         string `json:"title"`
	Preview       string `json:"preview"`
	GitBranch     string `json:"gitBranch,omitempty"`
	MessageCount  int    `json:"messageCount"`
	LastActiveAt  int64  `json:"lastActiveAt"`
}

type WorkspaceRow struct {
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	RootPath       string   `json:"rootPath"`
	GitCommonDir   string   `json:"gitCommonDir,omitempty"`
	AllowedRoots   []string `json:"allowedRoots,omitempty"`
	DefaultEngine  string   `json:"defaultEngine,omitempty"`
	GitAuthorName  string   `json:"gitAuthorName,omitempty"`
	GitAuthorEmail string   `json:"gitAuthorEmail,omitempty"`
	AccentColor    string   `json:"accentColor,omitempty"`
	SessionCount   int      `json:"sessionCount"`
	DocCount       int      `json:"docCount"`
	LastActiveAt   int64    `json:"lastActiveAt"`
}

type ImportedSessionRow struct {
	ID              string `json:"id"`
	WorkspaceID     string `json:"workspaceId"`
	WorkspaceName   string `json:"workspaceName,omitempty"`
	WorkspacePath   string `json:"workspacePath"`
	SourceEngine    string `json:"sourceEngine"`
	NativeSessionID string `json:"nativeSessionId"`
	SourceFile      string `json:"sourceFile"`
	Title           string `json:"title"`
	Preview         string `json:"preview"`
	GitBranch       string `json:"gitBranch,omitempty"`
	MessageCount    int    `json:"messageCount"`
	LastActiveAt    int64  `json:"lastActiveAt"`
	FileMtime       int64  `json:"-"`
	FileSize        int64  `json:"-"`
	AdoptedThreadID string `json:"adoptedThreadId,omitempty"`
}

type SharedDocRow struct {
	ID              string `json:"id"`
	WorkspaceID     string `json:"workspaceId"`
	WorkspaceName   string `json:"workspaceName,omitempty"`
	SourceEngine    string `json:"sourceEngine"`
	SourceSessionID string `json:"sourceSessionId,omitempty"`
	Title           string `json:"title"`
	SourcePath      string `json:"sourcePath"`
	MirrorPath      string `json:"mirrorPath"`
	Pinned          bool   `json:"pinned"`
	Summary         string `json:"summary"`
	UpdatedAt       int64  `json:"updatedAt"`
}

type ArchiveStats struct {
	WorkspaceCount int            `json:"workspaceCount"`
	SessionCount   int            `json:"sessionCount"`
	DocCount       int            `json:"docCount"`
	AdoptedCount   int            `json:"adoptedCount"`
	ByEngine       map[string]int `json:"byEngine"`
}

type Store struct {
	db            *sql.DB
	hasFTS        bool
	hasTrigramFTS bool
}

func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, err
	}
	dbPath := filepath.Join(dataDir, "node.db")
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)", dbPath)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)

	schema := `
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  engine TEXT NOT NULL,
  workspace_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  agent_id TEXT NOT NULL DEFAULT '',
  members_json TEXT NOT NULL DEFAULT '[]',
  lead_agent_id TEXT NOT NULL DEFAULT '',
  workspace_path TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id TEXT NOT NULL,
  sender TEXT NOT NULL,
  engine TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  steps TEXT NOT NULL DEFAULT '',
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, id);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL UNIQUE,
  git_common_dir TEXT NOT NULL DEFAULT '',
  last_active_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS imported_sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  workspace_path TEXT NOT NULL,
  source_engine TEXT NOT NULL,
  native_session_id TEXT NOT NULL,
  source_file TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  preview TEXT NOT NULL DEFAULT '',
  git_branch TEXT NOT NULL DEFAULT '',
  message_count INTEGER NOT NULL DEFAULT 0,
  last_active_at INTEGER NOT NULL DEFAULT 0,
  file_mtime INTEGER NOT NULL DEFAULT 0,
  file_size INTEGER NOT NULL DEFAULT 0,
  adopted_thread_id TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_imported_ws ON imported_sessions(workspace_id, last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_imported_engine ON imported_sessions(source_engine, last_active_at DESC);

CREATE TABLE IF NOT EXISTS shared_docs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  source_engine TEXT NOT NULL,
  source_session_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  source_path TEXT NOT NULL UNIQUE,
  mirror_path TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_docs_ws ON shared_docs(workspace_id, pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'cron',
  cron_expr TEXT NOT NULL DEFAULT '',
  run_at_ms INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  fallback_engine INTEGER NOT NULL DEFAULT 1,
  notify_channels INTEGER NOT NULL DEFAULT 1,
  next_run_ms INTEGER NOT NULL DEFAULT 0,
  last_run_ms INTEGER NOT NULL DEFAULT 0,
  last_status TEXT NOT NULL DEFAULT '',
  last_summary TEXT NOT NULL DEFAULT '',
  run_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_schedules_next ON schedules(enabled, next_run_ms);

CREATE TABLE IF NOT EXISTS platform_admin_audit_logs (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  caller_agent_id TEXT NOT NULL,
  caller_agent_name TEXT NOT NULL DEFAULT '',
  caller_thread_id TEXT NOT NULL DEFAULT '',
  action_type TEXT NOT NULL,
  plan_summary TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL,
  result_summary_json TEXT NOT NULL DEFAULT '{}',
  error_detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_platform_admin_audit_ts ON platform_admin_audit_logs(ts DESC);
`
	if _, err := db.Exec(schema); err != nil {
		_ = db.Close()
		return nil, err
	}

	// Backward-compatible column migrations on existing tables
	for _, ddl := range []string{
		`ALTER TABLE agents ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'auto'`,
		`ALTER TABLE agents ADD COLUMN profile_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE agents ADD COLUMN trusted_relay_targets_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE agents ADD COLUMN is_platform_admin INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE threads ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE threads ADD COLUMN native_refs_json TEXT NOT NULL DEFAULT '{}'`,
		`ALTER TABLE threads ADD COLUMN synced_counts_json TEXT NOT NULL DEFAULT '{}'`,
		`ALTER TABLE threads ADD COLUMN source_session_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE threads ADD COLUMN workflow_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE threads ADD COLUMN relay_max_turns INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE threads ADD COLUMN relay_checkpoint_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE messages ADD COLUMN citations_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE messages ADD COLUMN relay_meta_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE messages ADD COLUMN relay_receipts_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE messages ADD COLUMN admin_receipts_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE messages ADD COLUMN workflow_meta_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE workspaces ADD COLUMN allowed_roots_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE workspaces ADD COLUMN default_engine TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE workspaces ADD COLUMN git_author_name TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE workspaces ADD COLUMN git_author_email TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE workspaces ADD COLUMN accent_color TEXT NOT NULL DEFAULT ''`,
	} {
		_, _ = db.Exec(ddl)
	}

	s := &Store{db: db}
	s.initFTSTables()
	if err := s.initMemoryTables(); err != nil {
		_ = db.Close()
		return nil, err
	}
	s.backfillFTSIfNeeded()
	return s, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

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
INSERT INTO agents(id, name, role, engine, workspace_path, permission_mode, status, profile_json, trusted_relay_targets_json, is_platform_admin, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  role=excluded.role,
  engine=excluded.engine,
  workspace_path=excluded.workspace_path,
  permission_mode=excluded.permission_mode,
  status=excluded.status,
  profile_json=excluded.profile_json,
  trusted_relay_targets_json=excluded.trusted_relay_targets_json,
  is_platform_admin=excluded.is_platform_admin`,
		a.ID, a.Name, a.Role, a.Engine, a.WorkspacePath, pm, a.Status, a.ProfileJSON, trustedJSON, adminFlag, time.Now().UnixMilli(),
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
	rows, err := s.db.Query(`
SELECT id, ts, caller_agent_id, caller_agent_name, caller_thread_id, action_type, plan_summary, decision, result_summary_json, error_detail
FROM platform_admin_audit_logs
ORDER BY ts DESC, rowid DESC
LIMIT ?`, limit)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var r PlatformAdminAuditRow
		if err := rows.Scan(
			&r.ID, &r.TS, &r.CallerAgentID, &r.CallerAgentName, &r.CallerThreadID,
			&r.ActionType, &r.PlanSummary, &r.Decision, &r.ResultSummaryJSON, &r.ErrorDetail,
		); err == nil {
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
	if s == nil {
		return nil
	}
	attJSON := m.AttachmentsJSON
	if attJSON == "" {
		attJSON = "[]"
	}
	citJSON := m.CitationsJSON
	if citJSON == "" {
		citJSON = "[]"
	}
	receiptsJSON := m.RelayReceiptsJSON
	if receiptsJSON == "" {
		receiptsJSON = "[]"
	}
	adminReceiptsJSON := m.AdminReceiptsJSON
	if adminReceiptsJSON == "" {
		adminReceiptsJSON = "[]"
	}
	_, err := s.db.Exec(
		`INSERT INTO messages(thread_id, sender, engine, text, steps, attachments_json, citations_json, relay_meta_json, relay_receipts_json, admin_receipts_json, workflow_meta_json, ts) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		m.ThreadID, m.From, m.Engine, m.Text, m.Steps, attJSON, citJSON, m.RelayMetaJSON, receiptsJSON, adminReceiptsJSON, m.WorkflowMetaJSON, m.TS,
	)
	if err == nil && s.hasFTS && m.From != "system" && strings.TrimSpace(m.Text) != "" {
		s.refreshThreadFTS(m.ThreadID)
	}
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
	rows, err := s.db.Query(`SELECT id, name, role, engine, workspace_path, COALESCE(permission_mode, 'auto'), status, COALESCE(profile_json, ''), COALESCE(trusted_relay_targets_json, '[]'), COALESCE(is_platform_admin, 0) FROM agents ORDER BY created_at ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for rows.Next() {
		var a AgentRow
		var adminFlag int
		if err := rows.Scan(&a.ID, &a.Name, &a.Role, &a.Engine, &a.WorkspacePath, &a.PermissionMode, &a.Status, &a.ProfileJSON, &a.TrustedRelayTargetsJSON, &adminFlag); err == nil {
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
	mrows, err := s.db.Query(`SELECT thread_id, sender, engine, text, steps, COALESCE(attachments_json, '[]'), COALESCE(citations_json, '[]'), COALESCE(relay_meta_json, ''), COALESCE(relay_receipts_json, '[]'), COALESCE(admin_receipts_json, '[]'), COALESCE(workflow_meta_json, ''), ts FROM messages ORDER BY id ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for mrows.Next() {
		var m MessageRow
		if err := mrows.Scan(&m.ThreadID, &m.From, &m.Engine, &m.Text, &m.Steps, &m.AttachmentsJSON, &m.CitationsJSON, &m.RelayMetaJSON, &m.RelayReceiptsJSON, &m.AdminReceiptsJSON, &m.WorkflowMetaJSON, &m.TS); err == nil {
			msgs[m.ThreadID] = append(msgs[m.ThreadID], m)
		}
	}
	_ = mrows.Close()
	return agents, threads, msgs, nil
}

func (s *Store) UpsertWorkspace(w WorkspaceRow) error {
	if s == nil {
		return nil
	}
	allowedJSON := "[]"
	if len(w.AllowedRoots) > 0 {
		clean := make([]string, 0, len(w.AllowedRoots))
		seen := map[string]bool{}
		for _, r := range w.AllowedRoots {
			p := strings.TrimSpace(r)
			if p != "" && !seen[p] {
				seen[p] = true
				clean = append(clean, p)
			}
		}
		if b, err := json.Marshal(clean); err == nil {
			allowedJSON = string(b)
		}
	}
	_, err := s.db.Exec(`
INSERT INTO workspaces(id, name, root_path, git_common_dir, allowed_roots_json, default_engine, git_author_name, git_author_email, accent_color, last_active_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=CASE WHEN excluded.name != '' THEN excluded.name ELSE workspaces.name END,
  root_path=CASE WHEN excluded.root_path != '' THEN excluded.root_path ELSE workspaces.root_path END,
  git_common_dir=CASE WHEN excluded.git_common_dir != '' THEN excluded.git_common_dir ELSE workspaces.git_common_dir END,
  allowed_roots_json=CASE WHEN excluded.allowed_roots_json != '[]' THEN excluded.allowed_roots_json ELSE workspaces.allowed_roots_json END,
  default_engine=CASE WHEN excluded.default_engine != '' THEN excluded.default_engine ELSE workspaces.default_engine END,
  git_author_name=CASE WHEN excluded.git_author_name != '' THEN excluded.git_author_name ELSE workspaces.git_author_name END,
  git_author_email=CASE WHEN excluded.git_author_email != '' THEN excluded.git_author_email ELSE workspaces.git_author_email END,
  accent_color=CASE WHEN excluded.accent_color != '' THEN excluded.accent_color ELSE workspaces.accent_color END,
  last_active_at=MAX(workspaces.last_active_at, excluded.last_active_at)`,
		w.ID, w.Name, w.RootPath, w.GitCommonDir, allowedJSON,
		strings.TrimSpace(w.DefaultEngine), strings.TrimSpace(w.GitAuthorName),
		strings.TrimSpace(w.GitAuthorEmail), strings.TrimSpace(w.AccentColor), w.LastActiveAt,
	)
	return err
}

// UpdateWorkspaceConfig explicitly updates workspace isolation & identity settings (allowing empty clears).
func (s *Store) UpdateWorkspaceConfig(id, name string, allowedRoots []string, defaultEngine, gitAuthorName, gitAuthorEmail, accentColor string) (*WorkspaceRow, error) {
	if s == nil || strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("workspace id is required")
	}
	clean := make([]string, 0, len(allowedRoots))
	seen := map[string]bool{}
	for _, r := range allowedRoots {
		p := strings.TrimSpace(r)
		if p != "" && !seen[p] {
			seen[p] = true
			clean = append(clean, p)
		}
	}
	allowedJSON := "[]"
	if b, err := json.Marshal(clean); err == nil {
		allowedJSON = string(b)
	}
	if strings.TrimSpace(name) != "" {
		_, err := s.db.Exec(`
UPDATE workspaces
SET name = ?, allowed_roots_json = ?, default_engine = ?, git_author_name = ?, git_author_email = ?, accent_color = ?
WHERE id = ?`,
			strings.TrimSpace(name), allowedJSON, strings.TrimSpace(defaultEngine),
			strings.TrimSpace(gitAuthorName), strings.TrimSpace(gitAuthorEmail),
			strings.TrimSpace(accentColor), strings.TrimSpace(id),
		)
		if err != nil {
			return nil, err
		}
	} else {
		_, err := s.db.Exec(`
UPDATE workspaces
SET allowed_roots_json = ?, default_engine = ?, git_author_name = ?, git_author_email = ?, accent_color = ?
WHERE id = ?`,
			allowedJSON, strings.TrimSpace(defaultEngine),
			strings.TrimSpace(gitAuthorName), strings.TrimSpace(gitAuthorEmail),
			strings.TrimSpace(accentColor), strings.TrimSpace(id),
		)
		if err != nil {
			return nil, err
		}
	}
	return s.GetWorkspace(id)
}

func scanWorkspaceRow(scanner interface{ Scan(dest ...any) error }) (WorkspaceRow, error) {
	var w WorkspaceRow
	var allowedJSON string
	err := scanner.Scan(
		&w.ID, &w.Name, &w.RootPath, &w.GitCommonDir,
		&allowedJSON, &w.DefaultEngine, &w.GitAuthorName, &w.GitAuthorEmail, &w.AccentColor,
		&w.LastActiveAt, &w.SessionCount, &w.DocCount,
	)
	if err != nil {
		return w, err
	}
	if strings.TrimSpace(allowedJSON) != "" && allowedJSON != "[]" {
		_ = json.Unmarshal([]byte(allowedJSON), &w.AllowedRoots)
	}
	return w, nil
}

func (s *Store) GetWorkspace(id string) (*WorkspaceRow, error) {
	if s == nil || strings.TrimSpace(id) == "" {
		return nil, nil
	}
	row := s.db.QueryRow(`
SELECT
  w.id,
  w.name,
  w.root_path,
  w.git_common_dir,
  COALESCE(w.allowed_roots_json, '[]'),
  COALESCE(w.default_engine, ''),
  COALESCE(w.git_author_name, ''),
  COALESCE(w.git_author_email, ''),
  COALESCE(w.accent_color, ''),
  w.last_active_at,
  (SELECT COUNT(*) FROM imported_sessions s WHERE s.workspace_id = w.id) AS scount,
  (SELECT COUNT(*) FROM shared_docs d WHERE d.workspace_id = w.id) AS dcount
FROM workspaces w
WHERE w.id = ?`, strings.TrimSpace(id))
	w, err := scanWorkspaceRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &w, nil
}

func (s *Store) GetWorkspaceByPath(rootPath string) (*WorkspaceRow, error) {
	if s == nil || strings.TrimSpace(rootPath) == "" {
		return nil, nil
	}
	clean := filepath.Clean(strings.TrimSpace(rootPath))
	row := s.db.QueryRow(`
SELECT
  w.id,
  w.name,
  w.root_path,
  w.git_common_dir,
  COALESCE(w.allowed_roots_json, '[]'),
  COALESCE(w.default_engine, ''),
  COALESCE(w.git_author_name, ''),
  COALESCE(w.git_author_email, ''),
  COALESCE(w.accent_color, ''),
  w.last_active_at,
  (SELECT COUNT(*) FROM imported_sessions s WHERE s.workspace_id = w.id) AS scount,
  (SELECT COUNT(*) FROM shared_docs d WHERE d.workspace_id = w.id) AS dcount
FROM workspaces w
WHERE w.root_path = ?`, clean)
	w, err := scanWorkspaceRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &w, nil
}

func (s *Store) ListWorkspaces() ([]WorkspaceRow, error) {
	out := make([]WorkspaceRow, 0)
	if s == nil {
		return out, nil
	}
	rows, err := s.db.Query(`
SELECT
  w.id,
  w.name,
  w.root_path,
  w.git_common_dir,
  COALESCE(w.allowed_roots_json, '[]'),
  COALESCE(w.default_engine, ''),
  COALESCE(w.git_author_name, ''),
  COALESCE(w.git_author_email, ''),
  COALESCE(w.accent_color, ''),
  w.last_active_at,
  (SELECT COUNT(*) FROM imported_sessions s WHERE s.workspace_id = w.id) AS scount,
  (SELECT COUNT(*) FROM shared_docs d WHERE d.workspace_id = w.id) AS dcount
FROM workspaces w
ORDER BY w.last_active_at DESC, scount DESC, w.name ASC`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		if w, err := scanWorkspaceRow(rows); err == nil {
			out = append(out, w)
		}
	}
	return out, nil
}

func (s *Store) GetImportedSessionByFile(sourceFile string) (*ImportedSessionRow, error) {
	if s == nil {
		return nil, nil
	}
	var r ImportedSessionRow
	err := s.db.QueryRow(`
SELECT id, workspace_id, workspace_path, source_engine, native_session_id, source_file, title, preview, git_branch, message_count, last_active_at, file_mtime, file_size, adopted_thread_id
FROM imported_sessions WHERE source_file = ?`, sourceFile).Scan(
		&r.ID, &r.WorkspaceID, &r.WorkspacePath, &r.SourceEngine, &r.NativeSessionID, &r.SourceFile,
		&r.Title, &r.Preview, &r.GitBranch, &r.MessageCount, &r.LastActiveAt, &r.FileMtime, &r.FileSize, &r.AdoptedThreadID,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) GetImportedSession(id string) (*ImportedSessionRow, error) {
	if s == nil {
		return nil, nil
	}
	var r ImportedSessionRow
	err := s.db.QueryRow(`
SELECT s.id, s.workspace_id, COALESCE(w.name, ''), s.workspace_path, s.source_engine, s.native_session_id, s.source_file, s.title, s.preview, s.git_branch, s.message_count, s.last_active_at, s.file_mtime, s.file_size, s.adopted_thread_id
FROM imported_sessions s
LEFT JOIN workspaces w ON w.id = s.workspace_id
WHERE s.id = ?`, id).Scan(
		&r.ID, &r.WorkspaceID, &r.WorkspaceName, &r.WorkspacePath, &r.SourceEngine, &r.NativeSessionID, &r.SourceFile,
		&r.Title, &r.Preview, &r.GitBranch, &r.MessageCount, &r.LastActiveAt, &r.FileMtime, &r.FileSize, &r.AdoptedThreadID,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) UpsertImportedSession(r ImportedSessionRow) error {
	if s == nil {
		return nil
	}
	_, err := s.db.Exec(`
INSERT INTO imported_sessions(
  id, workspace_id, workspace_path, source_engine, native_session_id, source_file,
  title, preview, git_branch, message_count, last_active_at, file_mtime, file_size, adopted_thread_id
)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(source_file) DO UPDATE SET
  workspace_id=excluded.workspace_id,
  workspace_path=excluded.workspace_path,
  source_engine=excluded.source_engine,
  native_session_id=excluded.native_session_id,
  title=excluded.title,
  preview=excluded.preview,
  git_branch=excluded.git_branch,
  message_count=excluded.message_count,
  last_active_at=excluded.last_active_at,
  file_mtime=excluded.file_mtime,
  file_size=excluded.file_size`,
		r.ID, r.WorkspaceID, r.WorkspacePath, r.SourceEngine, r.NativeSessionID, r.SourceFile,
		r.Title, r.Preview, r.GitBranch, r.MessageCount, r.LastActiveAt, r.FileMtime, r.FileSize, r.AdoptedThreadID,
	)
	if err == nil && s.hasFTS {
		s.upsertFTS("session", r.ID, s.ResolveEffectiveWorkspaceScope(r.WorkspaceID, r.WorkspacePath), r.Title, r.Preview+" "+r.GitBranch+" "+r.WorkspacePath)
	}
	return err
}

func (s *Store) MarkSessionAdopted(sessionID, threadID string) error {
	if s == nil {
		return nil
	}
	_, err := s.db.Exec(`UPDATE imported_sessions SET adopted_thread_id = ? WHERE id = ?`, threadID, sessionID)
	return err
}

func (s *Store) ListImportedSessions(workspaceID, engine, query string, limit int) ([]ImportedSessionRow, error) {
	out := make([]ImportedSessionRow, 0)
	if s == nil {
		return out, nil
	}
	if limit <= 0 || limit > 300 {
		limit = 120
	}
	conds := []string{"1=1"}
	args := []any{}
	if workspaceID != "" && workspaceID != "all" {
		conds = append(conds, "s.workspace_id = ?")
		args = append(args, workspaceID)
	}
	if engine != "" && engine != "all" {
		conds = append(conds, "s.source_engine = ?")
		args = append(args, engine)
	}
	q := strings.TrimSpace(query)
	if q != "" {
		like := "%" + q + "%"
		conds = append(conds, "(s.title LIKE ? OR s.preview LIKE ? OR s.workspace_path LIKE ? OR s.git_branch LIKE ? OR COALESCE(w.name,'') LIKE ?)")
		args = append(args, like, like, like, like, like)
	}
	args = append(args, limit)
	sqlText := fmt.Sprintf(`
SELECT s.id, s.workspace_id, COALESCE(w.name, ''), s.workspace_path, s.source_engine, s.native_session_id, s.source_file,
       s.title, s.preview, s.git_branch, s.message_count, s.last_active_at, s.file_mtime, s.file_size, s.adopted_thread_id
FROM imported_sessions s
LEFT JOIN workspaces w ON w.id = s.workspace_id
WHERE %s
ORDER BY s.last_active_at DESC
LIMIT ?`, strings.Join(conds, " AND "))

	rows, err := s.db.Query(sqlText, args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var r ImportedSessionRow
		if err := rows.Scan(
			&r.ID, &r.WorkspaceID, &r.WorkspaceName, &r.WorkspacePath, &r.SourceEngine, &r.NativeSessionID, &r.SourceFile,
			&r.Title, &r.Preview, &r.GitBranch, &r.MessageCount, &r.LastActiveAt, &r.FileMtime, &r.FileSize, &r.AdoptedThreadID,
		); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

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
	defer rows.Close()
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
		defer rows.Close()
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
	defer rows.Close()
	for rows.Next() {
		var eng string
		var cnt int
		if rows.Scan(&eng, &cnt) == nil {
			out[eng] = cnt
		}
	}
	return out
}

// Note: upsertFTS moved to fts.go (dual-channel unicode61 + trigram FTS5).

// IsPseudoWorkspace identifies synthetic scratch/task folders auto-created by Claude Desktop
// or Codex App (e.g. "Codex 任务区", "Claude 临时工作区", ~/.musedesk/general) so project
// pickers stay clean while their historical sessions remain 100% searchable globally.
func IsPseudoWorkspace(name, rootPath string) bool {
	n := strings.TrimSpace(name)
	p := filepath.ToSlash(strings.ToLower(strings.TrimSpace(rootPath)))
	if n == "Codex 任务区" || n == "Claude 临时工作区" || n == "通用工作区" {
		return true
	}
	if strings.Contains(p, "/documents/codex") ||
		strings.Contains(p, "/claude/scratch-workspaces") ||
		strings.Contains(p, "/.musedesk/general") ||
		strings.Contains(p, "/private/tmp/claude-") {
		return true
	}
	return false
}

// ListRealWorkspaces returns logical project workspaces excluding synthetic scratch dirs.
func (s *Store) ListRealWorkspaces() ([]WorkspaceRow, error) {
	all, err := s.ListWorkspaces()
	if err != nil {
		return all, err
	}
	out := make([]WorkspaceRow, 0, len(all))
	for _, w := range all {
		if IsPseudoWorkspace(w.Name, w.RootPath) {
			continue
		}
		out = append(out, w)
	}
	return out, nil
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
	err := s.db.QueryRow(`
SELECT id, type, name, agent_id, members_json, lead_agent_id, workspace_id, workspace_path, native_refs_json, COALESCE(synced_counts_json, '{}'), source_session_id, COALESCE(workflow_json, ''), COALESCE(relay_max_turns, 0), COALESCE(relay_checkpoint_json, '')
FROM threads WHERE id = ?`, threadID).Scan(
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

	rows, err := s.db.Query(`
SELECT thread_id, sender, engine, text, steps, COALESCE(attachments_json, '[]'), COALESCE(citations_json, '[]'), COALESCE(relay_meta_json, ''), COALESCE(relay_receipts_json, '[]'), ts
FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?`, threadID, limit)
	if err != nil {
		return &t, nil, err
	}
	defer rows.Close()
	var rev []MessageRow
	for rows.Next() {
		var m MessageRow
		if rows.Scan(&m.ThreadID, &m.From, &m.Engine, &m.Text, &m.Steps, &m.AttachmentsJSON, &m.CitationsJSON, &m.RelayMetaJSON, &m.RelayReceiptsJSON, &m.TS) == nil {
			rev = append(rev, m)
		}
	}
	msgs := make([]MessageRow, len(rev))
	for i := range rev {
		msgs[i] = rev[len(rev)-1-i]
	}
	return &t, msgs, nil
}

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
	ftsThreadScore := map[string]float64{}
	ftsSessionScore := map[string]float64{}
	if len(terms) > 0 {
		matches := s.searchDualFTS(workspaceID, []string{"thread", "session", "memory_item"}, terms, limit*6)
		for _, m := range matches {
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
	}

	seen := map[string]bool{}
	hitScores := map[string]float64{}

	// 1. Search MuseDesk-native threads (no LIMIT 60 truncation; scoped by workspaceID when set).
	if engLower == "" || engLower == "all" || engLower == "musedesk" {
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
	}

	// 2. Search imported sessions from Claude Code, Codex, and Antigravity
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
		defer rows.Close()
		for rows.Next() {
			var h GlobalSessionHit
			h.Kind = "imported"
			if rows.Scan(&h.ID, &h.Engine, &h.WorkspaceID, &h.WorkspaceName, &h.WorkspacePath,
				&h.Title, &h.Preview, &h.GitBranch, &h.MessageCount, &h.LastActiveAt) == nil {
				if !recordMatchesWorkspaceScope(workspaceID, h.WorkspaceID, h.WorkspacePath) {
					continue
				}
				if seen[h.ID] {
					continue
				}
				seen[h.ID] = true
				hitScores[h.ID] = ftsSessionScore[h.ID] + float64(scoreHit(h, terms))
				out = append(out, h)
			}
		}
	}

	// Sort combined results by FTS5 + keyword hit score then recency
	if len(out) > 1 {
		for i := 0; i < len(out); i++ {
			for j := i + 1; j < len(out); j++ {
				si := hitScores[out[i].ID]
				sj := hitScores[out[j].ID]
				if sj > si || (sj == si && out[j].LastActiveAt > out[i].LastActiveAt) {
					out[i], out[j] = out[j], out[i]
				}
			}
		}
	}
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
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

func matchesAnyTerm(haystack string, terms []string) bool {
	hl := strings.ToLower(haystack)
	for _, t := range terms {
		if strings.Contains(hl, strings.ToLower(t)) {
			return true
		}
	}
	return false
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
