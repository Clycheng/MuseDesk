package memorymcp

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestMemoryMCPServerToolsAndSmartSkills(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	homeDir := filepath.Join(tmp, "home")

	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	// Seed a workspace, an imported Codex session, a MuseDesk thread, and a global Skill.
	wsPath := filepath.Join(tmp, "fastgrowth")
	_ = os.MkdirAll(wsPath, 0o755)
	_ = st.UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_fg", Name: "fastgrowth", RootPath: wsPath, LastActiveAt: time.Now().UnixMilli(),
	})

	codexFile := filepath.Join(tmp, "codex_sess.jsonl")
	codexJSONL := strings.Join([]string{
		`{"timestamp":"2026-12-20T10:00:00Z","type":"session_meta","payload":{"id":"cdx-1","cwd":"` + wsPath + `"}}`,
		`{"timestamp":"2026-12-20T10:00:01Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"请帮我制定 Q1 增长定价方案"}]}}`,
		`{"timestamp":"2026-12-20T10:00:02Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"建议采用 3 档定价：个人免费、Pro $19/月、团队 $49/席位。"}]}}`,
	}, "\n") + "\n"
	_ = os.WriteFile(codexFile, []byte(codexJSONL), 0o644)

	_ = st.UpsertImportedSession(storage.ImportedSessionRow{
		ID:              "sess_cdx_pricing",
		WorkspaceID:     "ws_fg",
		WorkspacePath:   wsPath,
		SourceEngine:    "codex",
		NativeSessionID: "cdx-1",
		SourceFile:      codexFile,
		Title:           "Q1 增长定价方案讨论",
		Preview:         "建议采用 3 档定价：个人免费、Pro $19/月",
		MessageCount:    2,
		LastActiveAt:    time.Now().UnixMilli(),
	})

	_ = st.SaveThread(storage.ThreadRow{
		ID:            "dm-a1",
		Type:          "dm",
		Name:          "Google SSO 改造",
		AgentID:       "a1",
		WorkspaceID:   "ws_fg",
		WorkspacePath: wsPath,
	})
	_ = st.AppendMessage(storage.MessageRow{
		ThreadID: "dm-a1", From: "user", Text: "把 Google SSO 回调校验改成 PKCE", TS: time.Now().UnixMilli(),
	})
	_ = st.AppendMessage(storage.MessageRow{
		ThreadID: "dm-a1", From: "a1", Engine: "claude", Text: "已把 Google SSO 升级为 PKCE + state 防 CSRF 校验。", TS: time.Now().UnixMilli(),
	})

	// Create a global skill under ~/.agents/skills/apple-ui-polish/SKILL.md
	skillDir := filepath.Join(homeDir, ".agents", "skills", "apple-ui-polish")
	_ = os.MkdirAll(skillDir, 0o755)
	_ = os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte("---\nname: apple-ui-polish\ndescription: Polish interfaces with Apple-style fluid spring motion and typography\n---\n\n# Steps\n1. Use clean frosted surfaces.\n2. Use spring physics.\n"), 0o644)

	hub := &skillhub.Hub{HomeDir: homeDir}
	h := harvester.New(harvester.Config{HomeDir: homeDir, DataDir: dataDir}, st)
	srv := NewServer(dataDir, st, h, hub)

	reqs := []string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"musedesk_search_sessions","arguments":{"query":"定价方案"}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"musedesk_read_session","arguments":{"sessionId":"sess_cdx_pricing"}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"musedesk_search_sessions","arguments":{"query":"PKCE"}}}`,
		`{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"musedesk_read_session","arguments":{"sessionId":"dm-a1"}}}`,
		`{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"musedesk_list_skills","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"musedesk_read_skill","arguments":{"name":"apple-ui-polish"}}}`,
	}

	var out bytes.Buffer
	if err := srv.ServeStdio(strings.NewReader(strings.Join(reqs, "\n")+"\n"), &out); err != nil {
		t.Fatalf("ServeStdio failed: %v", err)
	}

	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 8 {
		t.Fatalf("expected 8 JSON-RPC responses (notification skipped), got %d:\n%s", len(lines), out.String())
	}

	extractText := func(line string) string {
		var env struct {
			Result struct {
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
		}
		if err := json.Unmarshal([]byte(line), &env); err != nil || len(env.Result.Content) == 0 {
			return ""
		}
		return env.Result.Content[0].Text
	}

	if got := extractText(lines[2]); !strings.Contains(got, "sess_cdx_pricing") {
		t.Errorf("search_sessions(定价方案) missed Codex session: %s", got)
	}
	if got := extractText(lines[3]); !strings.Contains(got, "Pro $19/月") {
		t.Errorf("read_session(sess_cdx_pricing) missed content: %s", got)
	}
	if got := extractText(lines[4]); !strings.Contains(got, "dm-a1") {
		t.Errorf("search_sessions(PKCE) missed MuseDesk thread: %s", got)
	}
	if got := extractText(lines[5]); !strings.Contains(got, "state 防 CSRF") {
		t.Errorf("read_session(dm-a1) missed MuseDesk turns: %s", got)
	}
	if got := extractText(lines[6]); !strings.Contains(got, "apple-ui-polish") {
		t.Errorf("list_skills missed apple-ui-polish: %s", got)
	}
	if got := extractText(lines[7]); !strings.Contains(got, "Use spring physics") {
		t.Errorf("read_skill missed SKILL.md body: %s", got)
	}
}

func TestMemoryMCPReadTurnAndWorkingMemory(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	homeDir := filepath.Join(tmp, "home")

	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	_ = st.SaveThread(storage.ThreadRow{
		ID:            "dm-mem",
		Type:          "dm",
		Name:          "Anti-Amnesia Engine",
		AgentID:       "a1",
		WorkspaceID:   "ws1",
		WorkspacePath: tmp,
	})

	baseTS := time.Now().UnixMilli()
	messages := []storage.MessageRow{
		{ThreadID: "dm-mem", From: "user", Text: "Turn 1: initial requirements", TS: baseTS + 1000},
		{ThreadID: "dm-mem", From: "a1", Engine: "claude", Text: "Turn 2: acknowledged requirements", TS: baseTS + 2000},
		{ThreadID: "dm-mem", From: "user", Text: "Turn 3: use WAL mode for SQLite", TS: baseTS + 3000},
		{ThreadID: "dm-mem", From: "a1", Engine: "claude", Text: "Turn 4: tried CGO sqlite3 and hit build failure on darwin/arm64", TS: baseTS + 4000},
		{ThreadID: "dm-mem", From: "user", Text: "Turn 5: EXACT ERROR constraint - never enable CGO, stick to modernc.org/sqlite", TS: baseTS + 5000},
		{ThreadID: "dm-mem", From: "a1", Engine: "claude", Text: "Turn 6: switched to modernc.org/sqlite and tests pass", TS: baseTS + 6000},
		{ThreadID: "dm-mem", From: "user", Text: "Turn 7: implement working memory MCP tools", TS: baseTS + 7000},
		{ThreadID: "dm-mem", From: "a1", Engine: "claude", Text: "Turn 8: implemented read_turn and get_working_memory", TS: baseTS + 8000},
	}
	for _, m := range messages {
		if err := st.AppendMessage(m); err != nil {
			t.Fatalf("AppendMessage: %v", err)
		}
	}

	// Seed 6-slot working memory + 1 stale item + 1 epoch
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-mem", Slot: "constraints", Content: "Never enable CGO; always use modernc.org/sqlite",
		Source: "user", Locked: true, RefSeq: 5,
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-mem", Slot: "decisions", Content: "Use WAL mode with SetMaxOpenConns(1)",
		Source: "auto", RefSeq: 3,
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-mem", Slot: "dead_ends", Content: "CGO mattn/go-sqlite3 failed on darwin/arm64",
		Source: "auto", RefSeq: 4,
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-mem", Slot: "working_set", Content: "Memory persistence layer",
		Source: "auto", Stale: true, FilePath: "node/internal/storage/memory.go", FileHash: "oldhash", RefSeq: 6,
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-mem", Slot: "facts", Content: "Go binary is installed at /Users/lucno/.local/go/bin/go",
		Source: "auto",
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-mem", Slot: "cursor", Content: "Add unit tests for MCP working memory tools",
		Source: "auto", RefSeq: 8,
	})
	_, _ = st.AppendSessionEpoch(storage.SessionEpoch{
		ThreadID: "dm-mem", Engine: "claude", Reason: "soft_threshold", ContextPercent: 72.4, CarriedCount: 6,
	})

	hub := &skillhub.Hub{HomeDir: homeDir}
	h := harvester.New(harvester.Config{HomeDir: homeDir, DataDir: dataDir}, st)
	srv := NewServer(dataDir, st, h, hub)

	reqs := []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"musedesk_read_turn","arguments":{"threadId":"dm-mem","seq":5,"window":1}}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"musedesk_read_turn","arguments":{"threadId":"dm-mem","seq":5,"window":0}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"musedesk_read_turn","arguments":{"threadId":"dm-mem","seq":99}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"musedesk_get_working_memory","arguments":{"threadId":"dm-mem"}}}`,
		`{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"musedesk_get_working_memory","arguments":{"threadId":"dm-empty"}}}`,
	}

	var out bytes.Buffer
	if err := srv.ServeStdio(strings.NewReader(strings.Join(reqs, "\n")+"\n"), &out); err != nil {
		t.Fatalf("ServeStdio failed: %v", err)
	}

	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 6 {
		t.Fatalf("expected 6 responses, got %d:\n%s", len(lines), out.String())
	}

	// 1. tools/list contains both new tools
	if !strings.Contains(lines[0], "musedesk_read_turn") || !strings.Contains(lines[0], "musedesk_get_working_memory") {
		t.Errorf("tools/list missing new working memory tools: %s", lines[0])
	}

	extract := func(line string) (string, bool) {
		var env struct {
			Result struct {
				IsError bool `json:"isError"`
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
		}
		if err := json.Unmarshal([]byte(line), &env); err != nil || len(env.Result.Content) == 0 {
			return "", true
		}
		return env.Result.Content[0].Text, env.Result.IsError
	}

	// 2. read_turn(seq=5, window=1) returns seq 4, 5 [TARGET], 6 verbatim and excludes seq 3 and 7
	txt, isErr := extract(lines[1])
	if isErr {
		t.Fatalf("read_turn(5,1) returned error: %s", txt)
	}
	for _, want := range []string{"[seq 4]", "[seq 5] [TARGET]", "[seq 6]", "EXACT ERROR constraint", "modernc.org/sqlite"} {
		if !strings.Contains(txt, want) {
			t.Errorf("read_turn(5,1) missing %q in:\n%s", want, txt)
		}
	}
	if strings.Contains(txt, "[seq 3]") || strings.Contains(txt, "[seq 7]") {
		t.Errorf("read_turn(5,1) leaked turns outside window:\n%s", txt)
	}

	// 3. read_turn(seq=5, window=0) returns only seq 5
	txt, isErr = extract(lines[2])
	if isErr {
		t.Fatalf("read_turn(5,0) returned error: %s", txt)
	}
	if !strings.Contains(txt, "[seq 5] [TARGET]") || strings.Contains(txt, "[seq 4]") || strings.Contains(txt, "[seq 6]") {
		t.Errorf("read_turn(5,0) should only include seq 5:\n%s", txt)
	}

	// 4. read_turn(seq=99) out of range -> isError=true
	txt, isErr = extract(lines[3])
	if !isErr || !strings.Contains(txt, "out of range") {
		t.Errorf("expected out-of-range error for seq 99, got isErr=%v text=%s", isErr, txt)
	}

	// 5. get_working_memory returns structured 6-slot ledger with stale warnings, locked tags, file paths, refs, and epoch info
	txt, isErr = extract(lines[4])
	if isErr {
		t.Fatalf("get_working_memory returned error: %s", txt)
	}
	for _, want := range []string{
		"Latest Epoch: #1",
		"Stale Warnings",
		"[STALE]",
		"[LOCKED]",
		"Constraints",
		"Decisions",
		"Dead Ends",
		"Working Set",
		"Facts",
		"Cursor",
		"Never enable CGO",
		"mattn/go-sqlite3",
		"file=`node/internal/storage/memory.go`",
		"[ref: seq 5]",
		"musedesk_read_turn",
	} {
		if !strings.Contains(txt, want) {
			t.Errorf("get_working_memory missing %q in:\n%s", want, txt)
		}
	}

	// 6. get_working_memory on empty thread returns non-error notice
	txt, isErr = extract(lines[5])
	if isErr || !strings.Contains(txt, "No working memory items") {
		t.Errorf("expected empty working memory notice, got isErr=%v text=%s", isErr, txt)
	}
}

func TestMemoryMCPReadTurnTruncationAndPluralStaleWorkingMemory(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	homeDir := filepath.Join(tmp, "home")

	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	_ = st.SaveThread(storage.ThreadRow{
		ID:            "dm-giant",
		Type:          "dm",
		Name:          "Giant Turn & Stale Test",
		AgentID:       "a1",
		WorkspaceID:   "ws1",
		WorkspacePath: tmp,
	})

	giantText := strings.Repeat("A", 30000)
	if err := st.AppendMessage(storage.MessageRow{
		ThreadID: "dm-giant",
		From:     "a1",
		Engine:   "claude",
		Text:     giantText,
		TS:       time.Now().UnixMilli(),
	}); err != nil {
		t.Fatalf("AppendMessage giant: %v", err)
	}

	uniqueStaleBody := "UNIQUE_STALE_FULL_BODY_SHOULD_APPEAR_ONLY_ONCE_IN_LEDGER_OUTPUT_1234567890_EXTRA_DETAIL"
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-giant", Slot: "working_sets", Content: uniqueStaleBody,
		Source: "auto_extracted", Stale: true, FilePath: "internal/storage/memory.go",
	})
	_, _ = st.UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-giant", Slot: "cursors", Content: "Next step after plural normalization",
		Source: "auto_extracted",
	})

	hub := &skillhub.Hub{HomeDir: homeDir}
	h := harvester.New(harvester.Config{HomeDir: homeDir, DataDir: dataDir}, st)
	srv := NewServer(dataDir, st, h, hub)

	// 1. read_turn on giant single message (written == 0) must truncate to ~6000 runes, not dump 30KB.
	txt, isErr := srv.toolReadTurn(map[string]any{"threadId": "dm-giant", "seq": 1, "window": 0})
	if isErr {
		t.Fatalf("toolReadTurn giant returned error: %s", txt)
	}
	if len(txt) > 8000 {
		t.Fatalf("expected giant message to be truncated well below 30KB, got %d bytes", len(txt))
	}
	if !strings.Contains(txt, "…") {
		t.Fatalf("expected truncation ellipsis in giant message response")
	}

	// 2. get_working_memory classifies plural slots (working_sets, cursors) and does NOT duplicate stale body.
	wm, isErr := srv.toolGetWorkingMemory(map[string]any{"threadId": "dm-giant"})
	if isErr {
		t.Fatalf("toolGetWorkingMemory returned error: %s", wm)
	}
	if !strings.Contains(wm, "Next step after plural normalization") {
		t.Fatalf("expected cursors item in working memory:\n%s", wm)
	}
	if strings.Contains(wm, "## Other Memory Items") {
		t.Fatalf("plural slots working_sets/cursors should not fall into Other Memory Items:\n%s", wm)
	}
	if cnt := strings.Count(wm, uniqueStaleBody); cnt != 1 {
		t.Fatalf("expected full stale content to appear exactly once (compact stale header + body), got %d occurrences:\n%s", cnt, wm)
	}
}

func TestMemoryMCPA2AToolsViaNodeIPCFileFallback(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	_ = os.MkdirAll(dataDir, 0o700)

	const wantToken = "test-secret-ipc-token-123456"
	var sawCallerAgent, sawCallerThread string
	ipcSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+wantToken {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"unauthorized"}`))
			return
		}
		switch r.URL.Path {
		case "/internal/a2a/targets":
			sawCallerAgent = r.URL.Query().Get("callerAgentId")
			sawCallerThread = r.URL.Query().Get("callerThreadId")
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"targets":[{"threadId":"dm-a2","type":"dm","name":"负责人","isTrustedPartner":true}]}`))
		case "/internal/a2a/send":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			w.Header().Set("Content-Type", "application/json")
			if body["targetThreadId"] == "dm-blocked" {
				_, _ = w.Write([]byte(`{"ok":false,"status":"blocked_hop_limit","hopCount":2,"message":"hop limit reached"}`))
				return
			}
			_, _ = w.Write([]byte(`{"ok":true,"status":"delivered","targetThreadId":"dm-a2","targetName":"负责人","mode":"notify","hopCount":1}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ipcSrv.Close()

	// Write node-ipc.json so memorymcp resolves endpoint via file fallback (Codex-compatible path)
	addr := strings.TrimPrefix(ipcSrv.URL, "http://")
	metaBytes, _ := json.Marshal(map[string]string{
		"network": "tcp",
		"addr":    addr,
		"token":   wantToken,
	})
	if err := os.WriteFile(filepath.Join(dataDir, "node-ipc.json"), metaBytes, 0o600); err != nil {
		t.Fatalf("write node-ipc.json: %v", err)
	}

	srv := NewServer(dataDir, nil, nil, nil)
	srv.SetA2AConfig(A2AConfig{
		DataDir:        dataDir,
		CallerAgentID:  "a_research",
		CallerThreadID: "dm-a_research",
	})

	reqs := []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"musedesk_list_targets","arguments":{"query":"负责"}}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"musedesk_send_message","arguments":{"targetThreadId":"dm-a2","content":"同步结论"}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"musedesk_send_message","arguments":{"targetThreadId":"dm-blocked","content":"超跳数"}}}`,
	}
	var out bytes.Buffer
	if err := srv.ServeStdio(strings.NewReader(strings.Join(reqs, "\n")+"\n"), &out); err != nil {
		t.Fatalf("ServeStdio: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 4 {
		t.Fatalf("expected 4 responses, got %d: %s", len(lines), out.String())
	}
	if !strings.Contains(lines[0], "musedesk_list_targets") || !strings.Contains(lines[0], "musedesk_send_message") {
		t.Fatalf("tools/list missing A2A tools: %s", lines[0])
	}
	if sawCallerAgent != "a_research" || sawCallerThread != "dm-a_research" {
		t.Fatalf("caller identity not forwarded: agent=%q thread=%q", sawCallerAgent, sawCallerThread)
	}
	if !strings.Contains(lines[1], "负责人") || !strings.Contains(lines[1], `"isError":false`) {
		t.Fatalf("list_targets failed: %s", lines[1])
	}
	if !strings.Contains(lines[2], "delivered") || !strings.Contains(lines[2], `"isError":false`) {
		t.Fatalf("send_message delivered failed: %s", lines[2])
	}
	// Guardrail block must return structured JSON with isError=false so LLM converges cleanly
	if !strings.Contains(lines[3], "blocked_hop_limit") || !strings.Contains(lines[3], `"isError":false`) {
		t.Fatalf("send_message guardrail block should return isError=false JSON: %s", lines[3])
	}
}

func TestMemoryMCPWorkflowUpdateToolAndUnauthorizedReject(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	_ = os.MkdirAll(dataDir, 0o700)

	const wantToken = "wf-ipc-token-123"
	var sawThread, sawAgent, sawAction string

	ipcSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+wantToken {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.URL.Path != "/internal/workflow/update" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		var body struct {
			CallerThreadID string `json:"callerThreadId"`
			CallerAgentID  string `json:"callerAgentId"`
			Action         string `json:"action"`
			Summary        string `json:"summary"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		sawThread = body.CallerThreadID
		sawAgent = body.CallerAgentID
		sawAction = body.Action
		w.Header().Set("Content-Type", "application/json")
		if body.CallerAgentID == "a_intruder" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"ok":false,"code":"workflow_unauthorized_caller","message":"forbidden"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true,"message":"recorded"}`))
	}))
	defer ipcSrv.Close()

	addr := strings.TrimPrefix(ipcSrv.URL, "http://")
	srv := NewServer(dataDir, nil, nil, nil)
	srv.SetA2AConfig(A2AConfig{
		DataDir:        dataDir,
		CallerAgentID:  "a_writer",
		CallerThreadID: "g_wf_1",
		IPCNetwork:     "tcp",
		IPCAddr:        addr,
		IPCToken:       wantToken,
	})

	reqs := []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"musedesk_workflow_update","arguments":{"action":"complete","summary":"初稿已完成","deliverableTitle":"小红书初稿"}}}`,
	}
	var out bytes.Buffer
	if err := srv.ServeStdio(strings.NewReader(strings.Join(reqs, "\n")+"\n"), &out); err != nil {
		t.Fatalf("ServeStdio: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 lines, got %d", len(lines))
	}
	if !strings.Contains(lines[0], "musedesk_workflow_update") {
		t.Fatalf("tools/list missing musedesk_workflow_update: %s", lines[0])
	}
	if sawThread != "g_wf_1" || sawAgent != "a_writer" || sawAction != "complete" {
		t.Fatalf("unexpected forwarded workflow update: thread=%q agent=%q action=%q", sawThread, sawAgent, sawAction)
	}
	if !strings.Contains(lines[1], `"isError":false`) || !strings.Contains(lines[1], "recorded") {
		t.Fatalf("expected success response, got: %s", lines[1])
	}

	// Verify 403 unauthorized caller returns isError=true
	srv2 := NewServer(dataDir, nil, nil, nil)
	srv2.SetA2AConfig(A2AConfig{
		DataDir:        dataDir,
		CallerAgentID:  "a_intruder",
		CallerThreadID: "g_wf_1",
		IPCNetwork:     "tcp",
		IPCAddr:        addr,
		IPCToken:       wantToken,
	})
	var out2 bytes.Buffer
	if err := srv2.ServeStdio(strings.NewReader(`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"musedesk_workflow_update","arguments":{"action":"complete","summary":"hack"}}}`+"\n"), &out2); err != nil {
		t.Fatalf("ServeStdio intruder: %v", err)
	}
	if !strings.Contains(out2.String(), `"isError":true`) || !strings.Contains(out2.String(), "403") {
		t.Fatalf("expected 403 error for unauthorized caller, got: %s", out2.String())
	}
}

func TestMemoryMCPPlatformAdminDynamicVisibilityAndIPC(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	if err := st.SaveAgent(storage.AgentRow{
		ID:              "a_sec",
		Name:            "林夏",
		Role:            "平台秘书",
		Engine:          "claude",
		WorkspacePath:   tmp,
		PermissionMode:  "auto",
		Status:          "idle",
		IsPlatformAdmin: false,
	}); err != nil {
		t.Fatalf("SaveAgent: %v", err)
	}

	const wantToken = "admin-ipc-token-xyz"
	var sawApplyRaw string
	ipcSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+wantToken {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/internal/admin/resources":
			isAdm, _ := st.IsAgentPlatformAdmin(r.URL.Query().Get("callerAgentId"))
			if !isAdm {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"ok":false,"status":"blocked_not_admin","message":"forbidden"}`))
				return
			}
			_, _ = w.Write([]byte(`{"ok":true,"status":"ok","agents":[]}`))
		case "/internal/admin/apply-plan":
			var env struct {
				CallerThreadID string          `json:"callerThreadId"`
				CallerAgentID  string          `json:"callerAgentId"`
				Plan           json.RawMessage `json:"plan"`
			}
			_ = json.NewDecoder(r.Body).Decode(&env)
			sawApplyRaw = string(env.Plan)
			isAdm, _ := st.IsAgentPlatformAdmin(env.CallerAgentID)
			if !isAdm {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"ok":false,"status":"blocked_not_admin","message":"forbidden"}`))
				return
			}
			_, _ = w.Write([]byte(`{"ok":true,"status":"applied","auditId":"audit_1"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ipcSrv.Close()

	srv := NewServer(dataDir, st, nil, nil)
	srv.SetA2AConfig(A2AConfig{
		DataDir:        dataDir,
		CallerAgentID:  "a_sec",
		CallerThreadID: "dm-a_sec",
		IPCNetwork:     "tcp",
		IPCAddr:        strings.TrimPrefix(ipcSrv.URL, "http://"),
		IPCToken:       wantToken,
	})

	runSingle := func(reqJSON string) string {
		var out bytes.Buffer
		if err := srv.ServeStdio(strings.NewReader(reqJSON+"\n"), &out); err != nil {
			t.Fatalf("ServeStdio: %v", err)
		}
		return strings.TrimSpace(out.String())
	}

	// 1. Non-admin: tools/list MUST NOT expose admin tools; direct call gets 403 isError=true.
	list1 := runSingle(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`)
	if strings.Contains(list1, "musedesk_admin_list_resources") || strings.Contains(list1, "musedesk_admin_apply_plan") {
		t.Fatalf("non-admin tools/list leaked platform admin tools: %s", list1)
	}
	callDenied := runSingle(`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"musedesk_admin_list_resources","arguments":{}}}`)
	if !strings.Contains(callDenied, `"isError":true`) || !strings.Contains(callDenied, "blocked_not_admin") {
		t.Fatalf("expected non-admin call blocked_not_admin, got: %s", callDenied)
	}

	// 2. Grant isPlatformAdmin in SQLite without restarting long-lived MCP server.
	if err := st.SaveAgent(storage.AgentRow{
		ID:              "a_sec",
		Name:            "林夏",
		Role:            "平台秘书",
		Engine:          "claude",
		WorkspacePath:   tmp,
		PermissionMode:  "auto",
		Status:          "idle",
		IsPlatformAdmin: true,
	}); err != nil {
		t.Fatalf("SaveAgent enable admin: %v", err)
	}
	list2 := runSingle(`{"jsonrpc":"2.0","id":3,"method":"tools/list"}`)
	if !strings.Contains(list2, "musedesk_admin_list_resources") || !strings.Contains(list2, "musedesk_admin_apply_plan") {
		t.Fatalf("enabled admin tools/list missing platform admin tools: %s", list2)
	}
	if !strings.Contains(list2, `"updateAgents"`) || !strings.Contains(list2, `"schedules"`) || !strings.Contains(list2, `"upsertSchedules"`) || !strings.Contains(list2, `"toggleSchedules"`) {
		t.Fatalf("enabled admin tools/list missing updateAgents or schedules schema: %s", list2)
	}
	callRes := runSingle(`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"musedesk_admin_list_resources","arguments":{"scopes":["agents"]}}}`)
	if !strings.Contains(callRes, `"isError":false`) || !strings.Contains(callRes, `"status\":\"ok\"`) {
		t.Fatalf("expected authorized list_resources success, got: %s", callRes)
	}
	callApply := runSingle(`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"musedesk_admin_apply_plan","arguments":{"summary":"batch test","hostId":"evil"}}}`)
	if !strings.Contains(callApply, `"isError":false`) || !strings.Contains(sawApplyRaw, `"hostId":"evil"`) {
		t.Fatalf("expected raw plan JSON preserved across MCP IPC, resp=%s saw=%s", callApply, sawApplyRaw)
	}

	// 3. Revoke isPlatformAdmin in SQLite -> immediately hidden again.
	if err := st.SaveAgent(storage.AgentRow{
		ID:              "a_sec",
		Name:            "林夏",
		Role:            "平台秘书",
		Engine:          "claude",
		WorkspacePath:   tmp,
		PermissionMode:  "auto",
		Status:          "idle",
		IsPlatformAdmin: false,
	}); err != nil {
		t.Fatalf("SaveAgent disable admin: %v", err)
	}
	list3 := runSingle(`{"jsonrpc":"2.0","id":6,"method":"tools/list"}`)
	if strings.Contains(list3, "musedesk_admin_list_resources") || strings.Contains(list3, "musedesk_admin_apply_plan") {
		t.Fatalf("revoked admin tools/list still exposed platform admin tools: %s", list3)
	}
}
