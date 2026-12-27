package memorymcp

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestMemoryMCPCrossWorkspaceZeroLeakFailClosed(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	homeDir := filepath.Join(tmp, "home")
	wsCompPath := filepath.Join(tmp, "company-secret")
	wsPersPath := filepath.Join(tmp, "personal-side")
	_ = os.MkdirAll(wsCompPath, 0o755)
	_ = os.MkdirAll(wsPersPath, 0o755)
	_ = os.MkdirAll(filepath.Join(dataDir, "attachments"), 0o700)

	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	now := time.Now().UnixMilli()
	_ = st.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_company", Name: "公司项目", RootPath: wsCompPath, LastActiveAt: now})
	_ = st.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_personal", Name: "个人空间", RootPath: wsPersPath, LastActiveAt: now})

	// Seed Company Space A data (thread, imported session, doc, attachment, working memory)
	const companySecret = "CORP_SECRET_SALARY_PLAN_9911"
	_ = st.SaveThread(storage.ThreadRow{
		ID: "dm-corp-1", Type: "dm", Name: "公司机密会议", AgentID: "a_corp",
		WorkspaceID: "ws_company", WorkspacePath: wsCompPath,
	})
	_ = st.AppendMessage(storage.MessageRow{
		ThreadID: "dm-corp-1", From: "user", Text: "内部机密：" + companySecret,
		AttachmentsJSON: `[{"name":"corp_secret_sheet.png","localPath":"corp_secret_sheet.png"}]`,
		TS:              now,
	})
	_ = os.WriteFile(filepath.Join(dataDir, "attachments", "corp_secret_sheet.png"), []byte("png"), 0o600)

	codexFile := filepath.Join(tmp, "corp_codex.jsonl")
	_ = os.WriteFile(codexFile, []byte(`{"timestamp":"2026-12-27T10:00:00Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"`+companySecret+`"}]}}`+"\n"), 0o644)
	_ = st.UpsertImportedSession(storage.ImportedSessionRow{
		ID: "sess_corp_1", WorkspaceID: "ws_company", WorkspacePath: wsCompPath,
		SourceEngine: "codex", NativeSessionID: "cdx-corp", SourceFile: codexFile,
		Title: "公司机密评审", Preview: companySecret, MessageCount: 1, LastActiveAt: now,
	})
	_ = st.UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_corp_1", WorkspaceID: "ws_company", SourceEngine: "claude",
		Title: "公司核心设计", SourcePath: filepath.Join(wsCompPath, "secret.md"),
		Summary: companySecret, UpdatedAt: now,
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-corp-1", WorkspaceID: "ws_company", Slot: "constraint",
		Content: "公司红线：" + companySecret, Source: "user_locked", Locked: true, Status: storage.MemoryStatusActive,
	})

	// Seed Personal Space B data (including one active + one archived memory item)
	_ = st.SaveThread(storage.ThreadRow{
		ID: "dm-pers-1", Type: "dm", Name: "个人项目聊", AgentID: "a_pers",
		WorkspaceID: "ws_personal", WorkspacePath: wsPersPath,
	})
	_ = st.AppendMessage(storage.MessageRow{
		ThreadID: "dm-pers-1", From: "user", Text: "个人项目只做简洁中文版", TS: now,
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-pers-1", WorkspaceID: "ws_personal", Slot: "constraint",
		Content: "个人空间活跃规则：中文直白回复", Source: "user_locked", Locked: true, Status: storage.MemoryStatusActive,
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-pers-1", WorkspaceID: "ws_personal", Slot: "constraint",
		Content: "已归档旧规矩_ARCHIVED_SENTINEL", Source: "user_explicit", Status: storage.MemoryStatusArchived,
	})

	hub := &skillhub.Hub{HomeDir: homeDir}
	h := harvester.New(harvester.Config{HomeDir: homeDir, DataDir: dataDir}, st)
	srv := NewServer(dataDir, st, h, hub)
	srv.SetA2AConfig(A2AConfig{
		DataDir:        dataDir,
		CallerThreadID: "dm-pers-1",
		CallerAgentID:  "a_pers",
	})

	call := func(name string, args map[string]any) (string, bool) {
		raw, _ := json.Marshal(args)
		req := map[string]any{
			"jsonrpc": "2.0",
			"id":      1,
			"method":  "tools/call",
			"params":  map[string]any{"name": name, "arguments": json.RawMessage(raw)},
		}
		line, _ := json.Marshal(req)
		var out bytes.Buffer
		if err := srv.ServeStdio(strings.NewReader(string(line)+"\n"), &out); err != nil {
			t.Fatalf("ServeStdio %s: %v", name, err)
		}
		var resp struct {
			Result struct {
				IsError bool `json:"isError"`
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
		}
		if err := json.Unmarshal(out.Bytes(), &resp); err != nil || len(resp.Result.Content) == 0 {
			t.Fatalf("decode response for %s: %v raw=%s", name, err, out.String())
		}
		return resp.Result.Content[0].Text, resp.Result.IsError
	}

	// 1. Search sessions from Space B for Company secret / project -> 0 bytes leaked
	txt, isErr := call("musedesk_search_sessions", map[string]any{"query": companySecret, "project": "公司"})
	if isErr || strings.Contains(txt, companySecret) || strings.Contains(txt, "dm-corp-1") || strings.Contains(txt, "sess_corp_1") {
		t.Fatalf("LEAK in musedesk_search_sessions: isErr=%v text=%s", isErr, txt)
	}

	// 2. Direct read_session of Company thread & imported session -> 403 fail-closed
	for _, targetID := range []string{"dm-corp-1", "sess_corp_1"} {
		txt, isErr = call("musedesk_read_session", map[string]any{"sessionId": targetID})
		if !isErr || !strings.Contains(txt, "403") || strings.Contains(txt, companySecret) {
			t.Fatalf("LEAK in musedesk_read_session(%s): isErr=%v text=%s", targetID, isErr, txt)
		}
	}

	// 3. Search docs from Space B -> 0 company docs & 0 company attachment filenames
	txt, isErr = call("musedesk_search_docs", map[string]any{"query": ""})
	if isErr || strings.Contains(txt, companySecret) || strings.Contains(txt, "公司核心设计") || strings.Contains(txt, "corp_secret_sheet.png") {
		t.Fatalf("LEAK in musedesk_search_docs: isErr=%v text=%s", isErr, txt)
	}

	// 4. Direct read_turn on Company thread -> 403 fail-closed
	txt, isErr = call("musedesk_read_turn", map[string]any{"threadId": "dm-corp-1", "seq": 1})
	if !isErr || !strings.Contains(txt, "403") || strings.Contains(txt, companySecret) {
		t.Fatalf("LEAK in musedesk_read_turn: isErr=%v text=%s", isErr, txt)
	}

	// 5. Direct get_working_memory on Company thread -> 403 fail-closed
	txt, isErr = call("musedesk_get_working_memory", map[string]any{"threadId": "dm-corp-1"})
	if !isErr || !strings.Contains(txt, "403") || strings.Contains(txt, companySecret) {
		t.Fatalf("LEAK in musedesk_get_working_memory(company): isErr=%v text=%s", isErr, txt)
	}

	// 6. Own Space B working memory returns ONLY active items (excludes archived)
	txt, isErr = call("musedesk_get_working_memory", map[string]any{"threadId": "dm-pers-1"})
	if isErr || !strings.Contains(txt, "个人空间活跃规则") || strings.Contains(txt, "ARCHIVED_SENTINEL") {
		t.Fatalf("unexpected own working memory output: isErr=%v text=%s", isErr, txt)
	}

	// 7. Unknown caller thread -> Fail-Closed 403
	srvGhost := NewServer(dataDir, st, h, hub)
	srvGhost.SetA2AConfig(A2AConfig{DataDir: dataDir, CallerThreadID: "nonexistent-thread"})
	raw, _ := json.Marshal(map[string]any{"query": ""})
	req, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 9, "method": "tools/call",
		"params": map[string]any{"name": "musedesk_search_sessions", "arguments": json.RawMessage(raw)},
	})
	var ghostOut bytes.Buffer
	_ = srvGhost.ServeStdio(strings.NewReader(string(req)+"\n"), &ghostOut)
	if !strings.Contains(ghostOut.String(), "403") || strings.Contains(ghostOut.String(), companySecret) {
		t.Fatalf("expected unknown caller to fail closed with 403, got: %s", ghostOut.String())
	}
}
