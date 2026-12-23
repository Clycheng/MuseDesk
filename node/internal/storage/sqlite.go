package storage

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

type AgentRow struct {
	ID            string
	Name          string
	Role          string
	Engine        string
	WorkspacePath string
	Status        string
}

type ThreadRow struct {
	ID            string
	Type          string
	Name          string
	AgentID       string
	Members       []string
	LeadAgentID   string
	WorkspacePath string
}

type MessageRow struct {
	ThreadID string
	From     string
	Engine   string
	Text     string
	Steps    string
	TS       int64
}

type Store struct {
	db *sql.DB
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
`
	if _, err := db.Exec(schema); err != nil {
		_ = db.Close()
		return nil, err
	}
	return &Store{db: db}, nil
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
	_, err := s.db.Exec(`
INSERT INTO agents(id, name, role, engine, workspace_path, status, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  role=excluded.role,
  engine=excluded.engine,
  workspace_path=excluded.workspace_path,
  status=excluded.status`,
		a.ID, a.Name, a.Role, a.Engine, a.WorkspacePath, a.Status, time.Now().UnixMilli(),
	)
	return err
}

func (s *Store) SaveThread(t ThreadRow) error {
	if s == nil {
		return nil
	}
	memJSON, _ := json.Marshal(t.Members)
	_, err := s.db.Exec(`
INSERT INTO threads(id, type, name, agent_id, members_json, lead_agent_id, workspace_path, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  members_json=excluded.members_json,
  lead_agent_id=excluded.lead_agent_id,
  workspace_path=excluded.workspace_path`,
		t.ID, t.Type, t.Name, t.AgentID, string(memJSON), t.LeadAgentID, t.WorkspacePath, time.Now().UnixMilli(),
	)
	return err
}

func (s *Store) AppendMessage(m MessageRow) error {
	if s == nil {
		return nil
	}
	_, err := s.db.Exec(
		`INSERT INTO messages(thread_id, sender, engine, text, steps, ts) VALUES(?, ?, ?, ?, ?, ?)`,
		m.ThreadID, m.From, m.Engine, m.Text, m.Steps, m.TS,
	)
	return err
}

func (s *Store) LoadAll() ([]AgentRow, []ThreadRow, map[string][]MessageRow, error) {
	if s == nil {
		return nil, nil, nil, nil
	}
	var agents []AgentRow
	rows, err := s.db.Query(`SELECT id, name, role, engine, workspace_path, status FROM agents ORDER BY created_at ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for rows.Next() {
		var a AgentRow
		if err := rows.Scan(&a.ID, &a.Name, &a.Role, &a.Engine, &a.WorkspacePath, &a.Status); err == nil {
			a.Status = "idle"
			agents = append(agents, a)
		}
	}
	_ = rows.Close()

	var threads []ThreadRow
	trows, err := s.db.Query(`SELECT id, type, name, agent_id, members_json, lead_agent_id, workspace_path FROM threads ORDER BY created_at ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for trows.Next() {
		var t ThreadRow
		var memJSON string
		if err := trows.Scan(&t.ID, &t.Type, &t.Name, &t.AgentID, &memJSON, &t.LeadAgentID, &t.WorkspacePath); err == nil {
			_ = json.Unmarshal([]byte(memJSON), &t.Members)
			threads = append(threads, t)
		}
	}
	_ = trows.Close()

	msgs := map[string][]MessageRow{}
	mrows, err := s.db.Query(`SELECT thread_id, sender, engine, text, steps, ts FROM messages ORDER BY id ASC`)
	if err != nil {
		return nil, nil, nil, err
	}
	for mrows.Next() {
		var m MessageRow
		if err := mrows.Scan(&m.ThreadID, &m.From, &m.Engine, &m.Text, &m.Steps, &m.TS); err == nil {
			msgs[m.ThreadID] = append(msgs[m.ThreadID], m)
		}
	}
	_ = mrows.Close()
	return agents, threads, msgs, nil
}
