package storage

import (
	"database/sql"
	"path/filepath"
	"testing"

	_ "modernc.org/sqlite"
)

func TestSQLiteProfileMigrationAndPersistence(t *testing.T) {
	dataDir := t.TempDir()
	dbPath := filepath.Join(dataDir, "node.db")

	// 1. Seed a legacy database WITHOUT profile_json column
	rawDB, err := sql.Open("sqlite", "file:"+dbPath)
	if err != nil {
		t.Fatalf("open raw legacy sqlite: %v", err)
	}
	_, err = rawDB.Exec(`
CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  engine TEXT NOT NULL,
  workspace_path TEXT NOT NULL,
  permission_mode TEXT NOT NULL DEFAULT 'auto',
  status TEXT NOT NULL DEFAULT 'idle',
  created_at INTEGER NOT NULL
);
INSERT INTO agents(id, name, role, engine, workspace_path, permission_mode, status, created_at)
VALUES('a_legacy', '老助手', '前端工程师', 'claude', '/tmp/ws', 'auto', 'idle', 1000);
`)
	if err != nil {
		_ = rawDB.Close()
		t.Fatalf("seed legacy schema: %v", err)
	}
	_ = rawDB.Close()

	// 2. Open with Store.Open -> must migrate smoothly and read legacy agent
	st, err := Open(dataDir)
	if err != nil {
		t.Fatalf("Store.Open failed on legacy DB: %v", err)
	}
	agents, _, _, err := st.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll failed after migration: %v", err)
	}
	if len(agents) != 1 || agents[0].ID != "a_legacy" || agents[0].ProfileJSON != "" {
		t.Fatalf("unexpected legacy agent after migration: %+v", agents)
	}

	// 3. Save new agent with profile_json and update legacy agent with profile_json
	profJSON := `{"summary":"负责产品与文档","strengths":["PRD 撰写","流程梳理"],"boundSkills":["oil-tone"]}`
	if err := st.SaveAgent(AgentRow{
		ID:             "a_new",
		Name:           "文档助手",
		Role:           "产品与文档",
		Engine:         "antigravity",
		WorkspacePath:  "/tmp/ws2",
		PermissionMode: "auto",
		Status:         "idle",
		ProfileJSON:    profJSON,
	}); err != nil {
		t.Fatalf("SaveAgent with profile failed: %v", err)
	}
	_ = st.Close()

	// 4. Reopen and verify persistence
	st2, err := Open(dataDir)
	if err != nil {
		t.Fatalf("reopen failed: %v", err)
	}
	agents2, _, _, err := st2.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll after reopen failed: %v", err)
	}
	if len(agents2) != 2 {
		t.Fatalf("expected 2 agents after reopen, got %d", len(agents2))
	}
	found := false
	for _, a := range agents2 {
		if a.ID == "a_new" {
			found = true
			if a.ProfileJSON != profJSON {
				t.Fatalf("expected persisted ProfileJSON %q, got %q", profJSON, a.ProfileJSON)
			}
		}
	}
	if !found {
		t.Fatal("expected a_new after reopen")
	}

	// 5. Clear profile_json and verify after reopening again
	if err := st2.SaveAgent(AgentRow{
		ID:             "a_new",
		Name:           "文档助手",
		Role:           "产品与文档",
		Engine:         "antigravity",
		WorkspacePath:  "/tmp/ws2",
		PermissionMode: "auto",
		Status:         "idle",
		ProfileJSON:    "",
	}); err != nil {
		t.Fatalf("clear profile SaveAgent failed: %v", err)
	}
	_ = st2.Close()

	st3, err := Open(dataDir)
	if err != nil {
		t.Fatalf("reopen 3 failed: %v", err)
	}
	defer st3.Close()
	agents3, _, _, err := st3.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll 3 failed: %v", err)
	}
	for _, a := range agents3 {
		if a.ID == "a_new" && a.ProfileJSON != "" {
			t.Fatalf("expected cleared ProfileJSON '', got %q", a.ProfileJSON)
		}
	}
}
