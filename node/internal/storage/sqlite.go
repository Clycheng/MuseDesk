package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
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
}

type ThreadRow struct {
	ID              string
	Type            string
	Name            string
	AgentID         string
	Members         []string
	LeadAgentID     string
	WorkspaceID     string
	WorkspacePath   string
	NativeRefs      map[string]string
	SyncedCounts    map[string]int
	SourceSessionID string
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
	TS                int64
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
	ID           string `json:"id"`
	Name         string `json:"name"`
	RootPath     string `json:"rootPath"`
	GitCommonDir string `json:"gitCommonDir,omitempty"`
	SessionCount int    `json:"sessionCount"`
	DocCount     int    `json:"docCount"`
	LastActiveAt int64  `json:"lastActiveAt"`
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
	db     *sql.DB
	hasFTS bool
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
		`ALTER TABLE threads ADD COLUMN workspace_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE threads ADD COLUMN native_refs_json TEXT NOT NULL DEFAULT '{}'`,
		`ALTER TABLE threads ADD COLUMN synced_counts_json TEXT NOT NULL DEFAULT '{}'`,
		`ALTER TABLE threads ADD COLUMN source_session_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE messages ADD COLUMN citations_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE messages ADD COLUMN relay_meta_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE messages ADD COLUMN relay_receipts_json TEXT NOT NULL DEFAULT '[]'`,
	} {
		_, _ = db.Exec(ddl)
	}

	hasFTS := false
	if _, err := db.Exec(`CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(kind UNINDEXED, item_id UNINDEXED, workspace_id UNINDEXED, title, body)`); err == nil {
		hasFTS = true
	}

	s := &Store{db: db, hasFTS: hasFTS}
	if err := s.initMemoryTables(); err != nil {
		_ = db.Close()
		return nil, err
	}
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
	_, err := s.db.Exec(`
INSERT INTO agents(id, name, role, engine, workspace_path, permission_mode, status, profile_json, trusted_relay_targets_json, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  role=excluded.role,
  engine=excluded.engine,
  workspace_path=excluded.workspace_path,
  permission_mode=excluded.permission_mode,
  status=excluded.status,
  profile_json=excluded.profile_json,
  trusted_relay_targets_json=excluded.trusted_relay_targets_json`,
		a.ID, a.Name, a.Role, a.Engine, a.WorkspacePath, pm, a.Status, a.ProfileJSON, trustedJSON, time.Now().UnixMilli(),
	)
	return err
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
INSERT INTO threads(id, type, name, agent_id, members_json, lead_agent_id, workspace_id, workspace_path, native_refs_json, synced_counts_json, source_session_id, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  members_json=excluded.members_json,
  lead_agent_id=excluded.lead_agent_id,
  workspace_id=excluded.workspace_id,
  workspace_path=excluded.workspace_path,
  native_refs_json=excluded.native_refs_json,
  synced_counts_json=excluded.synced_counts_json,
  source_session_id=excluded.source_session_id`,
		t.ID, t.Type, t.Name, t.AgentID, string(memJSON), t.LeadAgentID, t.WorkspaceID, t.WorkspacePath, string(refsJSON), string(syncedJSON), t.SourceSessionID, time.Now().UnixMilli(),
	)
	if err == nil && s.hasFTS && strings.TrimSpace(t.Name) != "" {
		s.upsertFTS("thread", t.ID, t.WorkspaceID, t.Name, t.WorkspacePath)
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
	_, err := s.db.Exec(
		`INSERT INTO messages(thread_id, sender, engine, text, steps, attachments_json, citations_json, relay_meta_json, relay_receipts_json, ts) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		m.ThreadID, m.From, m.Engine, m.Text, m.Steps, attJSON, citJSON, m.RelayMetaJSON, receiptsJSON, m.TS,
	)
	if err == nil && s.hasFTS && m.From != "system" && strings.TrimSpace(m.Text) != "" {
		s.refreshThreadFTS(m.ThreadID)
	}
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
	if err == nil && s.hasFTS {
		_, _ = s.db.Exec(`DELETE FROM memory_fts WHERE kind = 'thread' AND item_id = ?`, threadID)
	}
	return err
}

func (s *Store) refreshThreadFTS(threadID string) {
	if !s.hasFTS || s.db == nil || threadID == "" {
		return
	}
	var name, wsID, wsPath string
	if err := s.db.QueryRow(`SELECT name, workspace_id, workspace_path FROM threads WHERE id = ?`, threadID).Scan(&name, &wsID, &wsPath); err != nil {
		return
	}
	rows, err := s.db.Query(`SELECT text FROM messages WHERE thread_id = ? AND sender != 'system' ORDER BY id DESC LIMIT 12`, threadID)
	if err != nil {
		return
	}
	var parts []string
	for rows.Next() {
		var txt string
		if rows.Scan(&txt) == nil && strings.TrimSpace(txt) != "" {
			if len(txt) > 360 {
				txt = txt[:360]
			}
			parts = append(parts, txt)
		}
	}
	_ = rows.Close()
	if name == "" && len(parts) > 0 {
		name = parts[len(parts)-1]
		if len(name) > 80 {
			name = name[:80]
		}
	}
	s.upsertFTS("thread", threadID, wsID, name, wsPath+" "+strings.Join(parts, " "))
}

func (s *Store) LoadAll() ([]AgentRow, []ThreadRow, map[string][]MessageRow, error) {
	if s == nil {
		return nil, nil, nil, nil
	}
	var agents []AgentRow
	rows, err := s.db.Query(`SELECT id, name, role, engine, workspace_path, COALESCE(permission_mode, 'auto'), status, COALESCE(profile_json, ''), COALESCE(trusted_relay_targets_json, '[]') FROM agents ORDER BY created_at ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for rows.Next() {
		var a AgentRow
		if err := rows.Scan(&a.ID, &a.Name, &a.Role, &a.Engine, &a.WorkspacePath, &a.PermissionMode, &a.Status, &a.ProfileJSON, &a.TrustedRelayTargetsJSON); err == nil {
			a.Status = "idle"
			if a.PermissionMode == "" {
				a.PermissionMode = "auto"
			}
			agents = append(agents, a)
		}
	}
	_ = rows.Close()

	var threads []ThreadRow
	trows, err := s.db.Query(`SELECT id, type, name, agent_id, members_json, lead_agent_id, workspace_id, workspace_path, native_refs_json, COALESCE(synced_counts_json, '{}'), source_session_id FROM threads ORDER BY created_at ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for trows.Next() {
		var t ThreadRow
		var memJSON, refsJSON, syncedJSON string
		if err := trows.Scan(&t.ID, &t.Type, &t.Name, &t.AgentID, &memJSON, &t.LeadAgentID, &t.WorkspaceID, &t.WorkspacePath, &refsJSON, &syncedJSON, &t.SourceSessionID); err == nil {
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
	mrows, err := s.db.Query(`SELECT thread_id, sender, engine, text, steps, COALESCE(attachments_json, '[]'), COALESCE(citations_json, '[]'), COALESCE(relay_meta_json, ''), COALESCE(relay_receipts_json, '[]'), ts FROM messages ORDER BY id ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for mrows.Next() {
		var m MessageRow
		if err := mrows.Scan(&m.ThreadID, &m.From, &m.Engine, &m.Text, &m.Steps, &m.AttachmentsJSON, &m.CitationsJSON, &m.RelayMetaJSON, &m.RelayReceiptsJSON, &m.TS); err == nil {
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
	_, err := s.db.Exec(`
INSERT INTO workspaces(id, name, root_path, git_common_dir, last_active_at)
VALUES(?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  root_path=excluded.root_path,
  git_common_dir=CASE WHEN excluded.git_common_dir != '' THEN excluded.git_common_dir ELSE workspaces.git_common_dir END,
  last_active_at=MAX(workspaces.last_active_at, excluded.last_active_at)`,
		w.ID, w.Name, w.RootPath, w.GitCommonDir, w.LastActiveAt,
	)
	return err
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
		var w WorkspaceRow
		if err := rows.Scan(&w.ID, &w.Name, &w.RootPath, &w.GitCommonDir, &w.LastActiveAt, &w.SessionCount, &w.DocCount); err == nil {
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
		s.upsertFTS("session", r.ID, r.WorkspaceID, r.Title, r.Preview+" "+r.GitBranch+" "+r.WorkspacePath)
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
	if workspaceID != "" && workspaceID != "all" {
		conds = append(conds, "(d.workspace_id = ? OR d.workspace_id = 'ws_shared')")
		args = append(args, workspaceID)
	}
	q := strings.TrimSpace(query)
	if q != "" {
		like := "%" + q + "%"
		conds = append(conds, "(d.title LIKE ? OR d.summary LIKE ? OR d.source_path LIKE ?)")
		args = append(args, like, like, like)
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
			d.Pinned = pin != 0
			out = append(out, d)
		}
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

func (s *Store) upsertFTS(kind, itemID, wsID, title, body string) {
	if !s.hasFTS || s.db == nil {
		return
	}
	_, _ = s.db.Exec(`DELETE FROM memory_fts WHERE kind = ? AND item_id = ?`, kind, itemID)
	_, _ = s.db.Exec(`INSERT INTO memory_fts(kind, item_id, workspace_id, title, body) VALUES(?, ?, ?, ?, ?)`, kind, itemID, wsID, title, body)
}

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
SELECT id, type, name, agent_id, members_json, lead_agent_id, workspace_id, workspace_path, native_refs_json, COALESCE(synced_counts_json, '{}'), source_session_id
FROM threads WHERE id = ?`, threadID).Scan(
		&t.ID, &t.Type, &t.Name, &t.AgentID, &memJSON, &t.LeadAgentID, &t.WorkspaceID, &t.WorkspacePath, &refsJSON, &syncedJSON, &t.SourceSessionID,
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

// SearchGlobalSessions searches across BOTH local terminal sessions (Claude Code, Codex,
// Antigravity) and MuseDesk-native threads. Combines multi-term matching (great for Chinese/CJK
// and English keywords) with recency sorting so engines can pick only the 1-3 sessions needed.
func (s *Store) SearchGlobalSessions(query, project, engine string, limit int) ([]GlobalSessionHit, error) {
	out := make([]GlobalSessionHit, 0)
	if s == nil {
		return out, nil
	}
	if limit <= 0 || limit > 30 {
		limit = 8
	}
	terms := splitSearchTerms(query)
	projLower := strings.ToLower(strings.TrimSpace(project))
	engLower := strings.ToLower(strings.TrimSpace(engine))

	seen := map[string]bool{}

	// 1. Search MuseDesk-native threads first (if engine filter allows or matches)
	if engLower == "" || engLower == "all" || engLower == "musedesk" {
		type rawThread struct {
			id, typ, name, wsID, wsName, wsPath, lastTxt string
			mcnt                                         int
			lastTS                                       int64
		}
		var candThreads []rawThread
		trows, err := s.db.Query(`
SELECT t.id, t.type, t.name, t.workspace_id, COALESCE(w.name, ''), t.workspace_path,
       (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id AND m.sender != 'system') AS mcnt,
       COALESCE((SELECT MAX(m.ts) FROM messages m WHERE m.thread_id = t.id), t.created_at) AS last_ts,
       COALESCE((SELECT m.text FROM messages m WHERE m.thread_id = t.id AND m.sender != 'system' ORDER BY m.id DESC LIMIT 1), '') AS last_txt
FROM threads t
LEFT JOIN workspaces w ON w.id = t.workspace_id
ORDER BY last_ts DESC
LIMIT 60`)
		if err == nil {
			for trows.Next() {
				var rt rawThread
				if trows.Scan(&rt.id, &rt.typ, &rt.name, &rt.wsID, &rt.wsName, &rt.wsPath, &rt.mcnt, &rt.lastTS, &rt.lastTxt) == nil && rt.mcnt > 0 {
					candThreads = append(candThreads, rt)
				}
			}
			_ = trows.Close()
		}
		for _, rt := range candThreads {
			if projLower != "" && !strings.Contains(strings.ToLower(rt.wsName+" "+rt.wsPath), projLower) {
				continue
			}
			title := strings.TrimSpace(rt.name)
			if title == "" {
				title = "MuseDesk 会话 " + rt.id
			}
			if len(terms) > 0 {
				// Check title + recent message corpus for CJK & English terms (safe after trows.Close)
				matched := matchesAnyTerm(title+" "+rt.lastTxt+" "+rt.wsName+" "+rt.wsPath, terms)
				if !matched {
					for _, term := range terms {
						var hit int
						_ = s.db.QueryRow(`SELECT 1 FROM messages WHERE thread_id = ? AND text LIKE ? LIMIT 1`, rt.id, "%"+term+"%").Scan(&hit)
						if hit == 1 {
							matched = true
							break
						}
					}
				}
				if !matched {
					continue
				}
			}
			preview := strings.Join(strings.Fields(rt.lastTxt), " ")
			if len(preview) > 180 {
				preview = preview[:180] + "…"
			}
			seen[rt.id] = true
			out = append(out, GlobalSessionHit{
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
			})
		}
	}

	// 2. Search imported sessions from Claude Code, Codex, and Antigravity
	conds := []string{"1=1"}
	args := []any{}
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
		orParts := make([]string, 0, len(terms))
		for _, term := range terms {
			like := "%" + term + "%"
			orParts = append(orParts, "(s.title LIKE ? OR s.preview LIKE ? OR s.workspace_path LIKE ? OR s.git_branch LIKE ? OR COALESCE(w.name,'') LIKE ?)")
			args = append(args, like, like, like, like, like)
		}
		conds = append(conds, "("+strings.Join(orParts, " OR ")+")")
	}
	args = append(args, limit*2)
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
				if seen[h.ID] {
					continue
				}
				seen[h.ID] = true
				out = append(out, h)
			}
		}
	}

	// Sort combined results by keyword hit score (if query given) then recency
	if len(out) > 1 {
		for i := 0; i < len(out); i++ {
			for j := i + 1; j < len(out); j++ {
				si := scoreHit(out[i], terms)
				sj := scoreHit(out[j], terms)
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
