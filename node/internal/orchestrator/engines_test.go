package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type stubBuiltinDriver struct {
	id       protocol.EngineID
	loggedIn bool
}

func (s *stubBuiltinDriver) ID() protocol.EngineID { return s.id }
func (s *stubBuiltinDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{
		Engine:    s.id,
		Installed: true,
		LoggedIn:  s.loggedIn,
	}, nil
}
func (s *stubBuiltinDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{
		Engine:   s.id,
		LoggedIn: s.loggedIn,
		Buckets:  []protocol.QuotaBucket{},
	}, nil
}
func (s *stubBuiltinDriver) OpenSession(_ context.Context, _ driver.SessionOptions) (driver.EngineSession, error) {
	return &stubSimpleSession{id: s.id, events: make(chan protocol.AgentEvent, 16)}, nil
}

type stubSimpleSession struct {
	id     protocol.EngineID
	events chan protocol.AgentEvent
}

func (s *stubSimpleSession) NativeID() string { return "native-" + string(s.id) }
func (s *stubSimpleSession) Alive() bool      { return true }
func (s *stubSimpleSession) SendPrompt(_ context.Context, text string, _ ...driver.PromptAttachment) error {
	go func() {
		s.events <- protocol.AgentEvent{Kind: "turn.started", TurnID: "t1", Engine: s.id}
		s.events <- protocol.AgentEvent{Kind: "message.delta", TurnID: "t1", Engine: s.id, Delta: "Builtin reply: " + text}
		s.events <- protocol.AgentEvent{Kind: "turn.completed", TurnID: "t1", Engine: s.id, Status: "completed"}
	}()
	return nil
}
func (s *stubSimpleSession) AnswerPermission(_ context.Context, _ string, _ bool) error { return nil }
func (s *stubSimpleSession) Interrupt(_ context.Context) error                          { return nil }
func (s *stubSimpleSession) Events() <-chan protocol.AgentEvent                         { return s.events }
func (s *stubSimpleSession) Close() error                                               { return nil }

func TestOrchestratorEnginesWSSHotReloadAntiAmnesiaAndFallback(t *testing.T) {
	baseDir := t.TempDir()
	dataDir := filepath.Join(baseDir, "data")
	wsDir := filepath.Join(baseDir, "ws")

	var capturedSysMu sync.Mutex
	var capturedSystemPrompts []string
	secretKey := "sk-orch-secret-never-leak-1234"

	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req map[string]any
		_ = json.NewDecoder(r.Body).Decode(&req)
		if stream, _ := req["stream"].(bool); !stream {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"OK"}}]}`))
			return
		}
		if msgs, ok := req["messages"].([]any); ok && len(msgs) > 0 {
			if first, ok := msgs[0].(map[string]any); ok && first["role"] == "system" {
				if sys, ok := first["content"].(string); ok {
					capturedSysMu.Lock()
					capturedSystemPrompts = append(capturedSystemPrompts, sys)
					capturedSysMu.Unlock()
				}
			}
		}
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		_, _ = fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"API 思考中\"}}]}\n\n")
		_, _ = fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"收到，我是 DeepSeek 助手！\"}}]}\n\n")
		_, _ = fmt.Fprint(w, "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":60,\"completion_tokens\":20,\"total_tokens\":80}}\n\n")
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		if flusher != nil {
			flusher.Flush()
		}
	}))
	defer apiSrv.Close()

	var envMu sync.Mutex
	var envs []protocol.Envelope
	emit := func(e protocol.Envelope) {
		envMu.Lock()
		envs = append(envs, e)
		envMu.Unlock()
	}

	waitForEnv := func(typ string) protocol.Envelope {
		t.Helper()
		deadline := time.Now().Add(4 * time.Second)
		for time.Now().Before(deadline) {
			envMu.Lock()
			for i := len(envs) - 1; i >= 0; i-- {
				if envs[i].Type == typ {
					e := envs[i]
					envMu.Unlock()
					return e
				}
			}
			envMu.Unlock()
			time.Sleep(15 * time.Millisecond)
		}
		t.Fatalf("timed out waiting for envelope %q", typ)
		return protocol.Envelope{}
	}

	drvs := map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude:      &stubBuiltinDriver{id: protocol.EngineClaude, loggedIn: true},
		protocol.EngineCodex:       &stubBuiltinDriver{id: protocol.EngineCodex, loggedIn: false},
		protocol.EngineAntigravity: &stubBuiltinDriver{id: protocol.EngineAntigravity, loggedIn: false},
	}

	orch := New("h_test", dataDir, wsDir, drvs, nil, emit)
	defer orch.Close()

	// Seed lastEngines via DetectAll so built-in Claude is recognized as logged in.
	detected := orch.DetectAll(context.Background())
	if len(detected) != 3 {
		t.Fatalf("expected 3 builtin engines, got %d", len(detected))
	}

	sendCmd := func(typ string, body map[string]any) {
		raw, _ := json.Marshal(protocol.Envelope{
			V:    1,
			ID:   "cmd",
			Type: typ,
			TS:   time.Now().UnixMilli(),
			Body: body,
		})
		orch.HandleIncoming(context.Background(), raw)
	}

	// 1. Test before save (engines.test).
	sendCmd("engines.test", map[string]any{
		"kind":     "api_openai",
		"provider": "deepseek",
		"baseUrl":  apiSrv.URL + "/v1",
		"model":    "deepseek-chat",
		"apiKey":   secretKey,
	})
	testRes := waitForEnv("engines.test.result")
	if ok, _ := testRes.Body["ok"].(bool); !ok {
		t.Fatalf("expected engines.test ok, got %+v", testRes.Body)
	}

	// 2. Upsert custom API engine (hot reload without restart).
	sendCmd("engines.upsert", map[string]any{
		"id":          "deepseek",
		"displayName": "DeepSeek",
		"kind":        "api_openai",
		"provider":    "deepseek",
		"baseUrl":     apiSrv.URL + "/v1",
		"model":       "deepseek-chat",
		"apiKey":      secretKey,
	})
	upsertRes := waitForEnv("engines.upsert.result")
	if ok, _ := upsertRes.Body["ok"].(bool); !ok {
		t.Fatalf("expected engines.upsert ok, got %+v", upsertRes.Body)
	}

	// 3. List engines and verify zero plaintext API key anywhere in emitted envelopes.
	sendCmd("engines.list", map[string]any{})
	listRes := waitForEnv("engines.list.result")
	if ok, _ := listRes.Body["ok"].(bool); !ok {
		t.Fatalf("expected engines.list ok, got %+v", listRes.Body)
	}
	envMu.Lock()
	allBytes, _ := json.Marshal(envs)
	envMu.Unlock()
	if strings.Contains(string(allBytes), secretKey) {
		t.Fatalf("plaintext API key leaked in WSS envelopes!")
	}

	// 4. Create Agent with custom API engine and AgentProfile, run turn, verify Anti-Amnesia + Profile injection.
	ag := orch.CreateAgentWithProfile("深度助手", "调研分析", protocol.EngineID("deepseek"), wsDir, &protocol.AgentProfile{
		Summary:   "擅长竞品分析和长文归纳",
		Strengths: []string{"竞品对比", "资料归纳"},
	})
	reply := orch.runAgentTurn(context.Background(), "dm-"+ag.ID, ag.ID, "请做个简要分析", nil, nil)
	if !strings.Contains(reply, "DeepSeek 助手") {
		t.Fatalf("unexpected API agent reply: %q", reply)
	}
	capturedSysMu.Lock()
	if len(capturedSystemPrompts) == 0 || !strings.Contains(capturedSystemPrompts[0], "擅长竞品分析和长文归纳") {
		t.Fatalf("expected <agent_profile> injected into API system prompt, got %+v", capturedSystemPrompts)
	}
	capturedSysMu.Unlock()

	// 5. Switch agent from custom API engine to built-in Claude and back.
	if err := orch.SwitchAgentEngine(ag.ID, protocol.EngineClaude); err != nil {
		t.Fatalf("SwitchAgentEngine to claude: %v", err)
	}
	replyBuiltin := orch.runAgentTurn(context.Background(), "dm-"+ag.ID, ag.ID, "继续", nil, nil)
	if !strings.Contains(replyBuiltin, "Builtin reply") {
		t.Fatalf("expected builtin reply after switch, got %q", replyBuiltin)
	}
	if err := orch.SwitchAgentEngine(ag.ID, protocol.EngineID("deepseek")); err != nil {
		t.Fatalf("SwitchAgentEngine back to deepseek: %v", err)
	}

	// 6. Group chat mixed handoff: built-in Claude + custom API DeepSeek.
	agBuiltin := orch.CreateAgentWithProfile("内置总管", "全栈开发", protocol.EngineClaude, wsDir, nil)
	grp := orch.CreateGroup("混合协同群", []string{agBuiltin.ID, ag.ID}, agBuiltin.ID, wsDir)
	if grp == nil {
		t.Fatal("failed to create mixed group")
	}
	grpReply := orch.runAgentTurn(context.Background(), grp.ID, ag.ID, "@深度助手 请同步一下", nil, nil)
	if !strings.Contains(grpReply, "DeepSeek 助手") {
		t.Fatalf("unexpected mixed group reply: %q", grpReply)
	}

	// 7. Delete custom engine while bound to agent -> must auto-fallback to logged-in built-in Claude & persist.
	sendCmd("engines.delete", map[string]any{"id": "deepseek"})
	delRes := waitForEnv("engines.delete.result")
	if ok, _ := delRes.Body["ok"].(bool); !ok {
		t.Fatalf("expected engines.delete ok, got %+v", delRes.Body)
	}
	if fb, _ := delRes.Body["fallbackEngine"].(string); fb != "claude" {
		t.Fatalf("expected fallbackEngine=claude, got %q", fb)
	}
	orch.mu.Lock()
	afterEngine := orch.agents[ag.ID].Engine
	orch.mu.Unlock()
	if afterEngine != protocol.EngineClaude {
		t.Fatalf("expected affected agent engine to fallback to claude, got %q", afterEngine)
	}
}

func TestOrchestratorAPIToolsOfficeFlowCitationsAndReadonlyPermission(t *testing.T) {
	baseDir := t.TempDir()
	t.Setenv("HOME", baseDir)
	dataDir := filepath.Join(baseDir, "data")
	wsDir := filepath.Join(baseDir, "ws")
	skillsDir := filepath.Join(baseDir, ".agents", "skills")
	_ = os.MkdirAll(wsDir, 0o755)
	_ = os.MkdirAll(filepath.Join(skillsDir, "oil-tone"), 0o755)
	_ = os.WriteFile(filepath.Join(wsDir, "Q4销售明细.csv"), []byte("region,amount\n华东,50000\n华南,30000\n"), 0o644)
	_ = os.WriteFile(filepath.Join(skillsDir, "oil-tone", "SKILL.md"), []byte("---\nname: oil-tone\ndescription: Clear prose\n---\nWrite directly.\n"), 0o644)

	var step atomic.Int32
	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req map[string]any
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "text/event-stream")
		switch step.Add(1) {
		case 1:
			// Call fs_read, skill_read, and memory_search in one step.
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"tool_calls":[`+
				`{"index":0,"id":"c1","type":"function","function":{"name":"fs_read","arguments":"{\"path\":\"Q4销售明细.csv\"}"}},`+
				`{"index":1,"id":"c2","type":"function","function":{"name":"skill_read","arguments":"{\"name\":\"oil-tone\"}"}},`+
				`{"index":2,"id":"c3","type":"function","function":{"name":"memory_search","arguments":"{\"query\":\"发版策略\"}"}}`+
				`]},"finish_reason":"tool_calls"}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		case 2:
			// Write summary report back to workspace.
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"tool_calls":[`+
				`{"index":0,"id":"c4","type":"function","function":{"name":"fs_write","arguments":"{\"path\":\"Q4复盘总结.md\",\"content\":\"# Q4 复盘\\n总营收 80000\"}"}}`+
				`]},"finish_reason":"tool_calls"}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		default:
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"content":"已读取 Q4销售明细.csv 并生成 Q4复盘总结.md。"}}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		}
	}))
	defer apiSrv.Close()

	var envMu sync.Mutex
	var envs []protocol.Envelope
	emit := func(e protocol.Envelope) {
		envMu.Lock()
		envs = append(envs, e)
		envMu.Unlock()
	}

	hub, err := skillhub.NewDefault()
	if err != nil {
		t.Fatalf("skillhub.NewDefault: %v", err)
	}
	orch := New("h_tools", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{}, hub, emit)
	defer orch.Close()

	// Seed shared doc so memory_search returns a real match.
	_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID:           "doc_rel",
		WorkspaceID:  "ws_shared",
		SourceEngine: "musedesk",
		Title:        "发版策略说明",
		SourcePath:   "/docs/release.md",
		Summary:      "EPIC-03 三项 Story 完成后统一发版",
		UpdatedAt:    time.Now().UnixMilli(),
	})

	// Upsert engine with enableTools=true (default).
	rawUpsert, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "u1", Type: "engines.upsert", TS: time.Now().UnixMilli(),
		Body: map[string]any{
			"id":          "deepseek",
			"displayName": "DeepSeek",
			"kind":        "api_openai",
			"provider":    "deepseek",
			"baseUrl":     apiSrv.URL + "/v1",
			"model":       "deepseek-chat",
			"apiKey":      "sk-orch-tools-1234",
			"enableTools": true,
		},
	})
	orch.HandleIncoming(context.Background(), rawUpsert)
	time.Sleep(80 * time.Millisecond)

	ag := orch.CreateAgentWithProfile("办公分析", "日常总管", protocol.EngineID("deepseek"), wsDir, nil)

	// Verify SetAgentPermission supports readonly without coercing back to auto.
	if err := orch.SetAgentPermission(ag.ID, protocol.PermissionReadOnly); err != nil {
		t.Fatalf("SetAgentPermission readonly: %v", err)
	}
	orch.mu.Lock()
	gotPerm := orch.agents[ag.ID].PermissionMode
	orch.mu.Unlock()
	if gotPerm != protocol.PermissionReadOnly {
		t.Fatalf("expected readonly persisted, got %q", gotPerm)
	}
	// Switch back to auto for full read+write office flow.
	if err := orch.SetAgentPermission(ag.ID, protocol.PermissionAuto); err != nil {
		t.Fatalf("SetAgentPermission auto: %v", err)
	}

	reply := orch.runAgentTurn(context.Background(), "dm-"+ag.ID, ag.ID, "请分析 Q4销售明细.csv 并生成总结", nil, nil)
	if !strings.Contains(reply, "Q4复盘总结.md") {
		t.Fatalf("unexpected reply: %q", reply)
	}
	written, err := os.ReadFile(filepath.Join(wsDir, "Q4复盘总结.md"))
	if err != nil || !strings.Contains(string(written), "80000") {
		t.Fatalf("expected Q4复盘总结.md written to workspace: err=%v content=%q", err, string(written))
	}

	// Verify memory.retrieved emitted both Skill (oil-tone) and Memory citations.
	envMu.Lock()
	rawAll, _ := json.Marshal(envs)
	envMu.Unlock()
	allStr := string(rawAll)
	if !strings.Contains(allStr, "已加载 Skill：oil-tone") {
		t.Fatalf("expected skill citation in memory.retrieved events, got: %s", allStr)
	}
	if !strings.Contains(allStr, "已检索跨端历史与共享文档") {
		t.Fatalf("expected memory_search citation in memory.retrieved events, got: %s", allStr)
	}
}

func TestInterruptThreadClearsPendingPermissions(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)

	wsDir := t.TempDir()
	dataDir := filepath.Join(homeDir, ".musedesk", "data")

	// Mock API server that triggers fs_write so ask mode blocks waiting for permission approval.
	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"tool_calls":[`+
			`{"index":0,"id":"c_ask","type":"function","function":{"name":"fs_write","arguments":"{\"path\":\"draft.md\",\"content\":\"hello\"}"}}`+
			`]},"finish_reason":"tool_calls"}]}`+"\n\n")
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer apiSrv.Close()

	var envMu sync.Mutex
	var envs []protocol.Envelope
	permReqCh := make(chan string, 1)
	emit := func(e protocol.Envelope) {
		envMu.Lock()
		envs = append(envs, e)
		envMu.Unlock()
		if e.Type == "agent.event" && e.Body != nil && e.Body["kind"] == "permission.requested" {
			if reqID, _ := e.Body["requestId"].(string); reqID != "" {
				select {
				case permReqCh <- reqID:
				default:
				}
			}
		}
	}

	hub, err := skillhub.NewDefault()
	if err != nil {
		t.Fatalf("skillhub.NewDefault: %v", err)
	}
	orch := New("h_int", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{}, hub, emit)
	defer orch.Close()

	rawUpsert, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "u_int", Type: "engines.upsert", TS: time.Now().UnixMilli(),
		Body: map[string]any{
			"id":          "deepseek",
			"displayName": "DeepSeek",
			"kind":        "api_openai",
			"provider":    "deepseek",
			"baseUrl":     apiSrv.URL + "/v1",
			"model":       "deepseek-chat",
			"apiKey":      "sk-orch-int-1234",
			"enableTools": true,
		},
	})
	orch.HandleIncoming(context.Background(), rawUpsert)
	time.Sleep(80 * time.Millisecond)

	ag := orch.CreateAgentWithProfile("审批测试", "日常总管", protocol.EngineID("deepseek"), wsDir, nil)
	if err := orch.SetAgentPermission(ag.ID, protocol.PermissionAsk); err != nil {
		t.Fatalf("SetAgentPermission ask: %v", err)
	}

	threadID := "dm-" + ag.ID
	turnDone := make(chan struct{})
	go func() {
		defer close(turnDone)
		orch.runAgentTurn(context.Background(), threadID, ag.ID, "帮我写个 draft.md", nil, nil)
	}()

	var reqID string
	select {
	case reqID = <-permReqCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for permission.requested")
	}

	orch.mu.Lock()
	_, inPerm := orch.permIndex[reqID]
	gotAid := orch.permAgentIndex[reqID]
	orch.mu.Unlock()
	if !inPerm || gotAid != ag.ID {
		t.Fatalf("expected permIndex & permAgentIndex populated for %s, got inPerm=%v aid=%q", reqID, inPerm, gotAid)
	}

	// Interrupt while waiting for permission approval.
	orch.InterruptThread(context.Background(), threadID)

	orch.mu.Lock()
	permLen := len(orch.permIndex)
	permAgentLen := len(orch.permAgentIndex)
	agentStatus := orch.agents[ag.ID].Status
	orch.mu.Unlock()
	if permLen != 0 || permAgentLen != 0 {
		t.Fatalf("expected permIndex & permAgentIndex cleared after InterruptThread, got permLen=%d permAgentLen=%d", permLen, permAgentLen)
	}
	if agentStatus != "idle" {
		t.Fatalf("expected agent status idle after InterruptThread, got %q", agentStatus)
	}
	if err := orch.AnswerPermission(context.Background(), reqID, true); err == nil {
		t.Fatalf("expected AnswerPermission on interrupted request to fail with not found")
	}

	select {
	case <-turnDone:
	case <-time.After(5 * time.Second):
		t.Fatal("blocked turn did not return promptly after InterruptThread")
	}

	// Verify turn.completed (status: interrupted) was emitted and draft.md was NOT written.
	envMu.Lock()
	rawAll, _ := json.Marshal(envs)
	envMu.Unlock()
	if !strings.Contains(string(rawAll), `"status":"interrupted"`) {
		t.Fatalf("expected interrupted turn.completed event, got: %s", string(rawAll))
	}
	if _, err := os.Stat(filepath.Join(wsDir, "draft.md")); !os.IsNotExist(err) {
		t.Fatalf("interrupted write must not create draft.md")
	}
}

// TestOrchestratorPluginCLILifecycle verifies AC-3 end-to-end:
// engines.test (pre/post-save) -> engines.upsert hot-registration -> multi-turn 3-layer memory
// & <agent_profile> injection -> cross-engine hot switch & group @ handoff -> delete fallback migration.
func TestOrchestratorPluginCLILifecycle(t *testing.T) {
	if os.Getenv("GO_WANT_ORCH_PLUGIN_HELPER") == "1" {
		args := os.Args
		sep := -1
		for i, a := range args {
			if a == "--" {
				sep = i
				break
			}
		}
		if sep >= 0 && sep+1 < len(args) {
			switch args[sep+1] {
			case "version":
				fmt.Println("orch-mock-cli v1.9.0")
				os.Exit(0)
			case "chat":
				all, _ := io.ReadAll(os.Stdin)
				text := string(all)
				hasProfile := strings.Contains(text, "agent_profile") || strings.Contains(text, "测试规程")
				hasMemory := strings.Contains(text, "L0") || strings.Contains(text, "发版文档") || strings.Contains(text, "必须用中文")
				fmt.Printf("MOCK_PLUGIN_REPLY profile=%v memory=%v len=%d", hasProfile, hasMemory, len(text))
				os.Exit(0)
			}
		}
		os.Exit(2)
	}

	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)
	wsDir := t.TempDir()
	dataDir := filepath.Join(homeDir, ".musedesk", "data")

	var envMu sync.Mutex
	var envs []protocol.Envelope
	emit := func(e protocol.Envelope) {
		envMu.Lock()
		envs = append(envs, e)
		envMu.Unlock()
	}

	// Provide a built-in fallback driver (claude) so delete migration has a ready fallback.
	fallbackDrv := &stubBuiltinDriver{id: protocol.EngineClaude, loggedIn: true}
	orch := New("h_pcli", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: fallbackDrv,
	}, nil, emit)
	defer orch.Close()
	_ = orch.DetectAll(context.Background())

	// Seed L0 shared doc so 3-layer memory BootstrapCtx includes it.
	_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID:           "doc_pcli_1",
		WorkspaceID:  "ws_shared",
		SourceEngine: "musedesk",
		Title:        "发版文档",
		SourcePath:   "/docs/release.md",
		Summary:      "必须用中文回复",
		UpdatedAt:    time.Now().UnixMilli(),
	})

	// 1. Pre-save engines.test probe
	rawTestPre, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "t_pre", Type: "engines.test", TS: time.Now().UnixMilli(),
		Body: map[string]any{
			"displayName": "Mock Plugin CLI",
			"kind":        "plugin_cli",
			"provider":    "kimi_cli",
			"command":     os.Args[0],
			"args":        []string{"-test.run=^TestOrchestratorPluginCLILifecycle$", "--", "chat"},
			"versionArgs": []string{"-test.run=^TestOrchestratorPluginCLILifecycle$", "--", "version"},
			"promptMode":  "stdin",
			"outputMode":  "plain_stream",
			"env": map[string]string{
				"GO_WANT_ORCH_PLUGIN_HELPER": "1",
				"SECRET_PLUGIN_KEY":          "sk-orch-plugin-super-secret",
			},
		},
	})
	orch.HandleIncoming(context.Background(), rawTestPre)

	waitEnv := func(pred func(protocol.Envelope) bool, desc string) protocol.Envelope {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			envMu.Lock()
			for _, e := range envs {
				if pred(e) {
					envMu.Unlock()
					return e
				}
			}
			envMu.Unlock()
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("timed out waiting for %s", desc)
		return protocol.Envelope{}
	}

	preEv := waitEnv(func(e protocol.Envelope) bool {
		return e.Type == "engines.test.result" && e.Body["id"] == ""
	}, "pre-save engines.test.result")
	preTestOK, _ := preEv.Body["ok"].(bool)
	preTestVer, _ := preEv.Body["version"].(string)
	if !preTestOK || preTestVer != "orch-mock-cli v1.9.0" {
		t.Fatalf("expected pre-save engines.test ok with version orch-mock-cli v1.9.0, got body=%+v", preEv.Body)
	}

	// 2. Hot-register plugin_cli via engines.upsert and verify zero plaintext secret in outbound result.
	rawUpsert, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "u_pcli", Type: "engines.upsert", TS: time.Now().UnixMilli(),
		Body: map[string]any{
			"id":          "kimi-cli",
			"displayName": "Kimi CLI",
			"kind":        "plugin_cli",
			"provider":    "kimi_cli",
			"command":     os.Args[0],
			"args":        []string{"-test.run=^TestOrchestratorPluginCLILifecycle$", "--", "chat"},
			"versionArgs": []string{"-test.run=^TestOrchestratorPluginCLILifecycle$", "--", "version"},
			"promptMode":  "stdin",
			"outputMode":  "plain_stream",
			"timeoutSec":  60,
			"env": map[string]string{
				"GO_WANT_ORCH_PLUGIN_HELPER": "1",
				"SECRET_PLUGIN_KEY":          "sk-orch-plugin-super-secret",
			},
		},
	})
	orch.HandleIncoming(context.Background(), rawUpsert)
	waitEnv(func(e protocol.Envelope) bool {
		return e.Type == "engines.upsert.result" && e.Body["ok"] == true
	}, "engines.upsert.result")

	// 2b. Post-save engines.test omitting env MUST reuse stored secret env and succeed.
	rawTestPost, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "t_post", Type: "engines.test", TS: time.Now().UnixMilli(),
		Body: map[string]any{
			"id":      "kimi-cli",
			"kind":    "plugin_cli",
			"command": os.Args[0],
		},
	})
	orch.HandleIncoming(context.Background(), rawTestPost)
	postEv := waitEnv(func(e protocol.Envelope) bool {
		return e.Type == "engines.test.result" && e.Body["id"] == "kimi-cli"
	}, "post-save engines.test.result")

	envMu.Lock()
	rawAllBytes, _ := json.Marshal(envs)
	envMu.Unlock()
	postTestOK, _ := postEv.Body["ok"].(bool)
	if strings.Contains(string(rawAllBytes), "sk-orch-plugin-super-secret") {
		t.Fatalf("SECURITY VIOLATION: outbound envelopes leaked plugin_cli env secret!")
	}
	if !postTestOK {
		t.Fatalf("expected post-save engines.test preserving stored env to succeed, got body=%+v", postEv.Body)
	}

	// 3. Create Agent with <agent_profile> on plugin_cli and run 2 turns verifying memory & profile injection.
	ag1 := orch.CreateAgentWithProfile("插件员工", "全栈开发", protocol.EngineID("kimi-cli"), wsDir, &protocol.AgentProfile{
		Summary:      "专注自动化交付",
		Instructions: "测试规程：必须用中文回答",
	})
	dmTid := "dm-" + ag1.ID
	reply1 := orch.runAgentTurn(context.Background(), dmTid, ag1.ID, "第一轮：必须用中文回复", nil, nil)
	if !strings.Contains(reply1, "MOCK_PLUGIN_REPLY") || !strings.Contains(reply1, "profile=true") {
		t.Fatalf("expected plugin_cli reply with injected profile, got: %q", reply1)
	}
	reply2 := orch.runAgentTurn(context.Background(), dmTid, ag1.ID, "第二轮追问", nil, nil)
	if !strings.Contains(reply2, "MOCK_PLUGIN_REPLY") || !strings.Contains(reply2, "memory=true") {
		t.Fatalf("expected stateless turn 2 to re-bootstrap 3-layer memory, got: %q", reply2)
	}

	// 4. Group @ handoff + cross-engine hot-switch.
	ag2 := orch.CreateAgentWithProfile("审稿员工", "代码审查", protocol.EngineClaude, wsDir, nil)
	grp := orch.CreateGroup("多引擎混排群", []string{ag1.ID, ag2.ID}, ag1.ID, wsDir)
	grpReply := orch.runAgentTurn(context.Background(), grp.ID, ag1.ID, "@插件员工 请先处理", nil, nil)
	if !strings.Contains(grpReply, "MOCK_PLUGIN_REPLY") {
		t.Fatalf("expected plugin_cli to participate in group thread, got: %q", grpReply)
	}
	if err := orch.SwitchAgentEngine(ag2.ID, protocol.EngineID("kimi-cli")); err != nil {
		t.Fatalf("SwitchAgentEngine claude -> kimi-cli: %v", err)
	}
	if err := orch.SwitchAgentEngine(ag2.ID, protocol.EngineClaude); err != nil {
		t.Fatalf("SwitchAgentEngine kimi-cli -> claude: %v", err)
	}

	// 5. Delete plugin_cli -> affected ag1 automatically migrates to fallback (claude).
	rawDel, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "d_pcli", Type: "engines.delete", TS: time.Now().UnixMilli(),
		Body: map[string]any{"id": "kimi-cli"},
	})
	orch.HandleIncoming(context.Background(), rawDel)
	waitEnv(func(e protocol.Envelope) bool {
		return e.Type == "engines.delete.result" && e.Body["deletedId"] == "kimi-cli"
	}, "engines.delete.result")

	orch.mu.Lock()
	migratedEngine := orch.agents[ag1.ID].Engine
	orch.mu.Unlock()
	if migratedEngine != protocol.EngineClaude {
		t.Fatalf("expected ag1 to migrate to fallback engine claude on delete, got %q", migratedEngine)
	}
}

// TestOrchestratorPickFallbackUsesCacheNoSubprocess verifies CR-0303-N2:
// pickFallbackEngineLocked uses cached o.lastEngines status (and in-process QuickReady fallback)
// without spawning blocking --version subprocesses while holding o.mu.
func TestOrchestratorPickFallbackUsesCacheNoSubprocess(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)
	wsDir := t.TempDir()
	dataDir := filepath.Join(homeDir, ".musedesk", "data")

	orch := New("h_fallback", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{}, nil, func(protocol.Envelope) {})
	defer orch.Close()

	// Configure a plugin CLI whose versionArgs would take significant time if Detect() were spawned under o.mu.
	slowDrv := driver.NewPluginCLIDriver(config.CustomEngineConfig{
		ID:          "slow-plugin",
		DisplayName: "Slow Plugin",
		Kind:        protocol.EngineKindPluginCLI,
		Command:     os.Args[0],
		VersionArgs: []string{"-test.run=^TestOrchestratorPickFallbackUsesCacheNoSubprocess$"},
		Enabled:     true,
	}, filepath.Join(dataDir, "tmp"))

	enabled := true
	orch.mu.Lock()
	orch.drivers["slow-plugin"] = slowDrv
	orch.customOrder = []protocol.EngineID{"slow-plugin"}
	orch.lastEngines = []protocol.EngineStatus{
		{
			Engine:   "slow-plugin",
			Kind:     protocol.EngineKindPluginCLI,
			LoggedIn: true,
			Enabled:  &enabled,
		},
	}

	start := time.Now()
	fb := orch.pickFallbackEngineLocked("deleted-engine")
	elapsed := time.Since(start)
	orch.mu.Unlock()

	if fb != "slow-plugin" {
		t.Fatalf("expected fallback slow-plugin from cache, got %q", fb)
	}
	if elapsed > 200*time.Millisecond {
		t.Fatalf("pickFallbackEngineLocked took %v (must not spawn subprocess under o.mu)", elapsed)
	}

	// Also verify uncached plugin CLI uses in-process QuickReady without spawning subprocess.
	orch.mu.Lock()
	orch.lastEngines = nil
	startUncached := time.Now()
	fbUncached := orch.pickFallbackEngineLocked("deleted-engine")
	elapsedUncached := time.Since(startUncached)
	orch.mu.Unlock()

	if fbUncached != "slow-plugin" {
		t.Fatalf("expected uncached fallback slow-plugin via QuickReady, got %q", fbUncached)
	}
	if elapsedUncached > 200*time.Millisecond {
		t.Fatalf("uncached pickFallbackEngineLocked took %v (must not spawn subprocess under o.mu)", elapsedUncached)
	}
}
