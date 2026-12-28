package harvester

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/storage"
	_ "modernc.org/sqlite"
)

func TestHarvestAllThreeEnginesAndSharedDocs(t *testing.T) {
	root := t.TempDir()
	home := filepath.Join(root, "home")
	dataDir := filepath.Join(root, "data")
	projDir := filepath.Join(home, "Documents", "demo-app")
	if err := os.MkdirAll(projDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projDir, "CLAUDE.md"), []byte("# Demo App Rules\nAlways write Go tests.\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 1. Synthetic Claude Code session
	ccDir := filepath.Join(home, ".claude", "projects", "-demo-app")
	_ = os.MkdirAll(ccDir, 0o755)
	ccFile := filepath.Join(ccDir, "sess-cc-1.jsonl")
	ccLines := strings.Join([]string{
		`{"type":"custom-title","customTitle":"重构登录鉴权模块","sessionId":"sess-cc-1"}`,
		`{"type":"user","cwd":"` + projDir + `","gitBranch":"feat/auth","sessionId":"sess-cc-1","timestamp":"2026-12-22T10:00:00Z","message":{"role":"user","content":"帮我加上 JWT 刷新机制"}}`,
		`{"type":"assistant","cwd":"` + projDir + `","gitBranch":"feat/auth","sessionId":"sess-cc-1","timestamp":"2026-12-22T10:01:00Z","message":{"role":"assistant","content":[{"type":"thinking","text":"..."},{"type":"text","text":"好的，我先检查 auth.go。"}]}}`,
	}, "\n") + "\n"
	_ = os.WriteFile(ccFile, []byte(ccLines), 0o600)

	// 2. Synthetic Codex session
	cxDir := filepath.Join(home, ".codex", "sessions", "2026", "12", "22")
	_ = os.MkdirAll(cxDir, 0o755)
	cxFile := filepath.Join(cxDir, "rollout-2026-12-22-cx1.jsonl")
	cxLines := strings.Join([]string{
		`{"type":"session_meta","timestamp":"2026-12-22T11:00:00Z","payload":{"id":"thr-codex-99","cwd":"` + projDir + `"}}`,
		`{"type":"response_item","timestamp":"2026-12-22T11:00:01Z","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"system prompt"}]}}`,
		`{"type":"response_item","timestamp":"2026-12-22T11:00:02Z","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"把单测跑通并修复分页 bug"}]}}`,
		`{"type":"response_item","timestamp":"2026-12-22T11:01:00Z","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"已修复分页边界条件，全部测试通过。"}]}}`,
	}, "\n") + "\n"
	_ = os.WriteFile(cxFile, []byte(cxLines), 0o600)

	// 3. Synthetic Antigravity user conversation + subagent (should be filtered out) + artifact .md
	agyMain := filepath.Join(home, ".gemini", "antigravity", "brain", "conv-agy-main")
	_ = os.MkdirAll(filepath.Join(agyMain, ".system_generated", "logs"), 0o755)
	agyLines := strings.Join([]string{
		`{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"2026-12-22T12:00:00Z","content":"<USER_REQUEST>\n设计跨引擎记忆架构\n</USER_REQUEST>"}`,
		`{"type":"PLANNER_RESPONSE","source":"MODEL","created_at":"2026-12-22T12:01:00Z","content":"建议使用四层共享上下文加本地 SQLite 账本。"}`,
	}, "\n") + "\n"
	_ = os.WriteFile(filepath.Join(agyMain, ".system_generated", "logs", "transcript.jsonl"), []byte(agyLines), 0o600)
	_ = os.WriteFile(filepath.Join(agyMain, "architecture_plan.md"), []byte("# 跨引擎架构方案\n\n所有文档与会话统一共享。"), 0o600)

	agySub := filepath.Join(home, ".gemini", "antigravity", "brain", "conv-agy-subagent")
	_ = os.MkdirAll(filepath.Join(agySub, ".system_generated", "logs"), 0o755)
	_ = os.WriteFile(filepath.Join(agySub, ".system_generated", "logs", "transcript.jsonl"), []byte(`{"type":"SYSTEM_MESSAGE","source":"SYSTEM","content":"subagent prompt"}`+"\n"), 0o600)

	store, err := storage.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	h := New(Config{HomeDir: home, DataDir: dataDir}, store)
	stats, err := h.HarvestAll(context.Background())
	if err != nil {
		t.Fatal(err)
	}

	if stats.SessionCount != 3 {
		t.Fatalf("expected 3 real sessions (filtering subagent), got %d (%+v)", stats.SessionCount, stats.ByEngine)
	}
	if stats.ByEngine["claude"] != 1 || stats.ByEngine["codex"] != 1 || stats.ByEngine["antigravity"] != 1 {
		t.Fatalf("unexpected engine breakdown: %+v", stats.ByEngine)
	}
	if stats.DocCount < 2 {
		t.Fatalf("expected >= 2 shared docs (CLAUDE.md + architecture_plan.md), got %d", stats.DocCount)
	}

	// Verify CC + Codex sessions merged into the same demo-app workspace
	sessions, err := store.ListImportedSessions("all", "all", "", 50)
	if err != nil || len(sessions) != 3 {
		t.Fatalf("list sessions failed: %v len=%d", err, len(sessions))
	}
	var ccSess, cxSess, agySess *storage.ImportedSessionRow
	for i := range sessions {
		switch sessions[i].SourceEngine {
		case "claude":
			ccSess = &sessions[i]
		case "codex":
			cxSess = &sessions[i]
		case "antigravity":
			agySess = &sessions[i]
		}
	}
	if ccSess.WorkspaceID != cxSess.WorkspaceID {
		t.Fatalf("expected claude and codex in same workspace, got %s vs %s", ccSess.WorkspaceID, cxSess.WorkspaceID)
	}
	if ccSess.Title != "重构登录鉴权模块" {
		t.Fatalf("expected customTitle for claude, got %q", ccSess.Title)
	}
	if agySess.Title != "设计跨引擎记忆架构" {
		t.Fatalf("expected clean agy title, got %q", agySess.Title)
	}

	// Verify on-demand message reading for all 3 engines
	for _, s := range []*storage.ImportedSessionRow{ccSess, cxSess, agySess} {
		msgs, err := h.ReadSessionMessages(s, 20)
		if err != nil || len(msgs) != 2 {
			t.Fatalf("expected 2 normalized messages for %s, got %d (err=%v)", s.SourceEngine, len(msgs), err)
		}
	}

	// Verify custom shared doc creation + mirror persistence
	saved, err := h.SaveCustomDoc(ccSess.WorkspaceID, "团队发布规范", "# 团队发布规范\n发布前必须跑测试。", true)
	if err != nil || saved == nil || !saved.Pinned {
		t.Fatalf("save custom doc failed: %v %+v", err, saved)
	}
	body, err := h.ReadDocContent(saved)
	if err != nil || !strings.Contains(body, "发布前必须跑测试") {
		t.Fatalf("read custom doc failed: %v %q", err, body)
	}
}

func TestHarvestAntigravityCLIDirWorkspaceAttributionAndACPFilter(t *testing.T) {
	root := t.TempDir()
	home := filepath.Join(root, "home")
	dataDir := filepath.Join(root, "data")
	projDir := filepath.Join(home, "work", "cube-sungrow-app")
	if err := os.MkdirAll(projDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Simulate Linux Antigravity CLI-only installation: ~/.gemini/antigravity does NOT exist,
	// only ~/.gemini/antigravity-cli exists with brain/ and conversation_summaries.db.
	cliDir := filepath.Join(home, ".gemini", "antigravity-cli")
	realConvDir := filepath.Join(cliDir, "brain", "conv-cli-real")
	if err := os.MkdirAll(filepath.Join(realConvDir, ".system_generated", "logs"), 0o755); err != nil {
		t.Fatal(err)
	}
	realLines := strings.Join([]string{
		`{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"2026-12-28T09:00:00Z","content":"<USER_REQUEST>\n排查逆变器 Modbus 断连问题\n</USER_REQUEST>"}`,
		`{"type":"PLANNER_RESPONSE","source":"MODEL","created_at":"2026-12-28T09:01:00Z","content":"已定位心跳超时阈值过短导致重连抖动。"}`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(realConvDir, ".system_generated", "logs", "transcript.jsonl"), []byte(realLines), 0o600); err != nil {
		t.Fatal(err)
	}

	// Fallback transcript_full.jsonl when transcript.jsonl is absent.
	fullOnlyDir := filepath.Join(cliDir, "brain", "conv-cli-fullonly")
	if err := os.MkdirAll(filepath.Join(fullOnlyDir, ".system_generated", "logs"), 0o755); err != nil {
		t.Fatal(err)
	}
	fullLines := strings.Join([]string{
		`{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"2026-12-28T09:10:00Z","content":"整理发布变更清单"}`,
		`{"type":"PLANNER_RESPONSE","source":"MODEL","created_at":"2026-12-28T09:11:00Z","content":"已按模块汇总 3 项核心改动。"}`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(fullOnlyDir, ".system_generated", "logs", "transcript_full.jsonl"), []byte(fullLines), 0o600); err != nil {
		t.Fatal(err)
	}

	// MuseDesk internal ACP session (must be filtered out so MuseDesk does not self-ingest).
	acpDir := filepath.Join(cliDir, "brain", "conv-cli-musedesk-acp")
	if err := os.MkdirAll(filepath.Join(acpDir, ".system_generated", "logs"), 0o755); err != nil {
		t.Fatal(err)
	}
	acpLines := strings.Join([]string{
		`{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"2026-12-28T09:20:00Z","content":"<USER_REQUEST>\n<agent_identity>\nYou are MuseDesk 后端\n</agent_identity>\n开发功能\n</USER_REQUEST>"}`,
		`{"type":"PLANNER_RESPONSE","source":"MODEL","created_at":"2026-12-28T09:21:00Z","content":"收到"}`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(acpDir, ".system_generated", "logs", "transcript.jsonl"), []byte(acpLines), 0o600); err != nil {
		t.Fatal(err)
	}

	// Non-top-level subagent marked in conversation_summaries.db (must be filtered out).
	subDir := filepath.Join(cliDir, "brain", "conv-cli-sub")
	if err := os.MkdirAll(filepath.Join(subDir, ".system_generated", "logs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(subDir, ".system_generated", "logs", "transcript.jsonl"), []byte(realLines), 0o600); err != nil {
		t.Fatal(err)
	}

	// Create conversation_summaries.db with workspace_uris attribution.
	sumDBPath := filepath.Join(cliDir, "conversation_summaries.db")
	sumDB, err := sql.Open("sqlite", "file:"+filepath.ToSlash(sumDBPath))
	if err != nil {
		t.Fatal(err)
	}
	_, err = sumDB.Exec(`CREATE TABLE conversation_summaries (
		conversation_id text PRIMARY KEY,
		title text NOT NULL DEFAULT "",
		workspace_uris text NOT NULL DEFAULT "[]",
		non_top_level integer NOT NULL DEFAULT 0
	)`)
	if err != nil {
		t.Fatal(err)
	}
	projURI := (&url.URL{Scheme: "file", Path: filepath.ToSlash(projDir)}).String()
	wsURIsJSON, _ := json.Marshal([]string{projURI})
	if _, err := sumDB.Exec(
		`INSERT INTO conversation_summaries (conversation_id, title, workspace_uris, non_top_level) VALUES (?, ?, ?, ?), (?, ?, ?, ?)`,
		"conv-cli-real", "Modbus 断连排查", string(wsURIsJSON), 0,
		"conv-cli-sub", "Subagent Task", string(wsURIsJSON), 1,
	); err != nil {
		t.Fatal(err)
	}
	if err := sumDB.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := storage.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = store.Close() }()

	h := New(Config{HomeDir: home, DataDir: dataDir}, store)
	stats, err := h.HarvestAll(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if stats.ByEngine["antigravity"] != 2 {
		t.Fatalf("expected 2 antigravity CLI sessions (real + fullonly; filtered acp + sub), got %+v", stats.ByEngine)
	}

	sessions, err := store.ListImportedSessions("all", "antigravity", "", 20)
	if err != nil || len(sessions) != 2 {
		t.Fatalf("expected 2 antigravity sessions, got len=%d err=%v", len(sessions), err)
	}
	var realSess *storage.ImportedSessionRow
	for i := range sessions {
		if sessions[i].NativeSessionID == "conv-cli-real" {
			realSess = &sessions[i]
		}
	}
	if realSess == nil {
		t.Fatalf("missing conv-cli-real in %+v", sessions)
	}
	if realSess.WorkspaceID == SharedWorkspaceID || realSess.WorkspacePath != projDir {
		t.Fatalf("expected conv-cli-real attributed to project workspace %q, got id=%q path=%q", projDir, realSess.WorkspaceID, realSess.WorkspacePath)
	}
	msgs, err := h.ReadSessionMessages(realSess, 20)
	if err != nil || len(msgs) != 2 {
		t.Fatalf("expected 2 messages for conv-cli-real, got %d err=%v", len(msgs), err)
	}
}
