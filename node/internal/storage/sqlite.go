package storage

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

type AgentRow struct {
	ID                      string
	Name                    string
	Role                    string
	Engine                  string
	Model                   string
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
	ID                int64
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
	SenderUserID      string
	SenderName        string
	SenderRole        string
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
	dbPath        string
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
		`ALTER TABLE agents ADD COLUMN model TEXT NOT NULL DEFAULT ''`,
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
		`ALTER TABLE messages ADD COLUMN sender_user_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE messages ADD COLUMN sender_name TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE messages ADD COLUMN sender_role TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE workspaces ADD COLUMN allowed_roots_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE workspaces ADD COLUMN default_engine TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE workspaces ADD COLUMN git_author_name TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE workspaces ADD COLUMN git_author_email TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE workspaces ADD COLUMN accent_color TEXT NOT NULL DEFAULT ''`,
	} {
		_, _ = db.Exec(ddl)
	}

	s := &Store{db: db, dbPath: dbPath}
	s.initFTSTables()
	for _, initFn := range []func() error{s.initExtraTables, s.initReadCursorsTable, s.initEvolutionMetricsTable, s.initEvolutionDraftsTable, s.initEvolutionPatrolTables} {
		if err := initFn(); err != nil {
			_ = db.Close()
			return nil, err
		}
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
