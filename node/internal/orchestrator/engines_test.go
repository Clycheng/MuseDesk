package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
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
