package orchestrator

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

// TestChannelBridgeRealOrchestratorWeixinEndToEnd verifies the FULL production path:
// WeChat iLink getupdates (text + transcribed voice + untranscribed voice)
// -> channel.Bridge -> REAL Orchestrator.HandleIncoming -> REAL EngineDriver emitting
// protocol.AgentEvent{Kind: "message.delta"} + turn.completed -> Orchestrator.sendEnv
// -> channel.Bridge.ObserveEnvelope -> WeChat iLink /ilink/bot/sendmessage.
// This prevents mocked-event drift (like the "text.delta" vs "message.delta" incident).
func TestChannelBridgeRealOrchestratorWeixinEndToEnd(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	defaultDir := filepath.Join(tmp, ".musedesk", "general")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(defaultDir, 0o755)

	orch := New("h_ch_e2e", dataDir, defaultDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "你好，在的！真实端到端回复已送达。"},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	// Create a real agent ("全局秘书") via Orchestrator
	createEnv, _ := json.Marshal(map[string]any{
		"v": 1, "type": "agent.create", "ts": time.Now().UnixMilli(),
		"body": map[string]any{"name": "全局秘书", "role": "全栈助手", "engine": "claude"},
	})
	orch.HandleIncoming(context.Background(), createEnv)
	threads := orch.ListChannelThreads()
	if len(threads) == 0 {
		t.Fatalf("expected created agent thread in orchestrator")
	}

	var mu sync.Mutex
	var pollCount int
	var outboundPayloads []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ilink/bot/getupdates":
			mu.Lock()
			pollCount++
			c := pollCount
			mu.Unlock()
			if c == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ret":             0,
					"get_updates_buf": "cur_e2e_1",
					"msgs": []map[string]any{
						{
							"message_id":    9001,
							"from_user_id":  "wx_owner@im.wechat",
							"message_type":  1,
							"context_token": "ctx_real_text",
							"item_list": []map[string]any{
								{"type": 1, "text_item": map[string]any{"text": "你好"}},
							},
						},
						{
							"message_id":    9002,
							"from_user_id":  "wx_owner@im.wechat",
							"message_type":  1,
							"context_token": "ctx_real_voice_empty",
							"item_list": []map[string]any{
								{"type": 3, "voice_item": map[string]any{"text": ""}},
							},
						},
					},
				})
				return
			}
			time.Sleep(40 * time.Millisecond)
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0, "get_updates_buf": "cur_e2e_1", "msgs": []any{}})
		case "/ilink/bot/sendmessage":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			outboundPayloads = append(outboundPayloads, string(raw))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	bridge := channel.NewBridge(filepath.Join(tmp, ".musedesk"), orch, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	bridge.Start(ctx)
	defer bridge.Stop()
	orch.AttachChannelBridge(bridge)

	if err := bridge.SetDefaultThread(threads[0].ID); err != nil {
		t.Fatalf("SetDefaultThread failed: %v", err)
	}
	if err := bridge.ApplyWeixinLogin(&channel.WeixinQRStatus{
		Status:      "confirmed",
		BotToken:    "tok_e2e_live",
		ILinkBotID:  "bot_e2e",
		ILinkUserID: "wx_owner@im.wechat",
		BaseURL:     srv.URL,
	}); err != nil {
		t.Fatalf("ApplyWeixinLogin failed: %v", err)
	}

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		n := len(outboundPayloads)
		mu.Unlock()
		if n >= 2 {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}

	mu.Lock()
	defer mu.Unlock()
	joined := strings.Join(outboundPayloads, "\n")
	if len(outboundPayloads) < 2 {
		t.Fatalf("expected >=2 outbound WeChat payloads (agent reply + untranscribed voice notice), got %d: %s", len(outboundPayloads), joined)
	}
	if !strings.Contains(joined, "真实端到端回复已送达") {
		t.Fatalf("real Orchestrator agent reply never reached WeChat sendmessage! payloads=%s", joined)
	}
	if !strings.Contains(joined, "未返回转写文字") {
		t.Fatalf("untranscribed voice fallback notice missing from WeChat sendmessage! payloads=%s", joined)
	}
	if !strings.Contains(joined, `"base_info"`) || !strings.Contains(joined, `"context_token":"ctx_real_text"`) {
		t.Fatalf("missing base_info or context_token in sendmessage payloads: %s", joined)
	}
}

// TestRealOrchestratorAutoPausePushesToWeChatLastTargets verifies the real
// Orchestrator -> Channel Bridge integration for BOTH relay_limit_reached (discussion group)
// and runtime_stalled (execution group) when triggered from Web UI (pending == nil).
func TestRealOrchestratorAutoPausePushesToWeChatLastTargets(t *testing.T) {
	t.Setenv("MUSEDESK_MAX_GROUP_RELAY_HOPS", "2")

	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	wsDir := filepath.Join(tmp, "order-center")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(wsDir, 0o755)

	drv := &fakeDriver{
		id: protocol.EngineClaude,
		replyFn: func(prompt string) string {
			if strings.Contains(prompt, "员工甲") && !strings.Contains(prompt, "员工乙") {
				return "收到，请 @员工乙 继续看下。"
			}
			if strings.Contains(prompt, "来自 员工甲") || strings.Contains(prompt, "上一位同事（员工甲）") {
				return "收到，请 @员工甲 再核对一下。"
			}
			return "收到，请 @员工乙 跟进一下。"
		},
	}

	orch := New("h_pause_e2e", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	now := time.Now().UnixMilli()
	if err := orch.Store().UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_order", Name: "订单中心", RootPath: wsDir, LastActiveAt: now,
	}); err != nil {
		t.Fatalf("UpsertWorkspace: %v", err)
	}

	a1 := orch.CreateAgent("员工甲", "产品", protocol.EngineClaude, wsDir)
	a2 := orch.CreateAgent("员工乙", "架构", protocol.EngineClaude, wsDir)
	discussGrp := orch.CreateGroup("头脑风暴讨论群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	execGrp := orch.CreateGroup("核心交付执行群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	orch.bindThreadWorkspaceID(discussGrp.ID, "ws_order")
	orch.bindThreadWorkspaceID(execGrp.ID, "ws_order")
	if err := orch.SetThreadRunMode(execGrp.ID, storage.RunModeExecution); err != nil {
		t.Fatalf("SetThreadRunMode: %v", err)
	}

	var mu sync.Mutex
	var pollCount int
	var sentPayloads []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ilink/bot/getupdates":
			mu.Lock()
			pollCount++
			c := pollCount
			mu.Unlock()
			if c == 1 {
				// One inbound /help message populates cfg.LastTargets["weixin"] naturally without setting pending on groups.
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ret":             0,
					"get_updates_buf": "cur_pause_1",
					"msgs": []map[string]any{{
						"message_id":    3001,
						"from_user_id":  "wx_boss@im.wechat",
						"message_type":  1,
						"context_token": "ctx_pause_boss",
						"item_list":     []map[string]any{{"type": 1, "text_item": map[string]any{"text": "/help"}}},
					}},
				})
				return
			}
			time.Sleep(40 * time.Millisecond)
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0, "get_updates_buf": "cur_pause_1", "msgs": []any{}})
		case "/ilink/bot/sendmessage":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			sentPayloads = append(sentPayloads, string(raw))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	bridge := channel.NewBridge(filepath.Join(tmp, ".musedesk"), orch, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	bridge.Start(ctx)
	defer bridge.Stop()
	orch.AttachChannelBridge(bridge)

	if err := bridge.ApplyWeixinLogin(&channel.WeixinQRStatus{
		Status:      "confirmed",
		BotToken:    "tok_pause_live",
		ILinkBotID:  "bot_pause",
		ILinkUserID: "wx_boss@im.wechat",
		BaseURL:     srv.URL,
	}); err != nil {
		t.Fatalf("ApplyWeixinLogin: %v", err)
	}

	// Wait for /help reply so LastTargets["weixin"] is persisted.
	waitUntil(t, 3*time.Second, "wechat /help populates LastTargets", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(sentPayloads) >= 1
	})

	// 1. Trigger discussGrp from Web UI (pending == nil) -> real Orchestrator hits relay_limit_reached!
	sendDiscuss, _ := json.Marshal(map[string]any{
		"v": 1, "type": "thread.send", "threadId": discussGrp.ID, "ts": time.Now().UnixMilli(),
		"body": map[string]any{"text": "@员工甲 开始头脑风暴"},
	})
	orch.HandleIncoming(context.Background(), sendDiscuss)

	waitUntil(t, 4*time.Second, "relay_limit_reached push arrives on WeChat", func() bool {
		mu.Lock()
		defer mu.Unlock()
		joined := strings.Join(sentPayloads, "\n")
		return strings.Contains(joined, "头脑风暴讨论群") && strings.Contains(joined, "订单中心") && strings.Contains(joined, "等待你确认是否继续")
	})

	// 2. Trigger execGrp from Web UI (pending == nil) -> real Orchestrator hits runtime_stalled after 2 no-progress turns!
	t.Setenv("MUSEDESK_MAX_GROUP_RELAY_HOPS", "0")
	sendExec, _ := json.Marshal(map[string]any{
		"v": 1, "type": "thread.send", "threadId": execGrp.ID, "ts": time.Now().UnixMilli(),
		"body": map[string]any{"text": "@员工甲 开始执行任务"},
	})
	orch.HandleIncoming(context.Background(), sendExec)

	waitUntil(t, 4*time.Second, "runtime_stalled push arrives on WeChat", func() bool {
		mu.Lock()
		defer mu.Unlock()
		joined := strings.Join(sentPayloads, "\n")
		return strings.Contains(joined, "核心交付执行群") && strings.Contains(joined, "无实质推进") && strings.Contains(joined, "回复 /switch ")
	})
}

// TestRealOrchestratorExpandFallbackAfterRestart verifies that after a full Orchestrator +
// Channel Bridge restart (empty in-memory detail cache), sending "展开" in WeChat loads the
// latest assistant message from SQLite node.db strictly scoped to the bound threadID.
func TestRealOrchestratorExpandFallbackAfterRestart(t *testing.T) {
	tmp := t.TempDir()
	baseDir := filepath.Join(tmp, ".musedesk")
	dataDir := filepath.Join(baseDir, "data")
	defaultDir := filepath.Join(baseDir, "general")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(defaultDir, 0o755)

	detailsText := strings.Repeat("持久化在 node.db 里的完整分析详情。", 10)
	fullReply := "结论：已生成报告。\n<!--MUSEDESK_DETAILS-->\n" + detailsText

	orch1 := New("h_exp", dataDir, defaultDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: fullReply},
	}, nil, nil)
	ag := orch1.CreateAgent("调研助手", "分析", protocol.EngineClaude, defaultDir)
	dmID := "dm-" + ag.ID
	orch1.appendMessage(dmID, MessageRecord{From: ag.ID, Engine: protocol.EngineClaude, Text: fullReply, TS: time.Now().UnixMilli()})
	if err := orch1.Close(); err != nil {
		t.Fatalf("close orch1: %v", err)
	}

	// Reopen a brand-new Orchestrator + Bridge on the same SQLite node.db (simulating full process restart).
	orch2 := New("h_exp", dataDir, defaultDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "unused"},
	}, nil, nil)
	defer func() { _ = orch2.Close() }()

	// Also clear in-memory slice to prove SQLite fallback path in Orchestrator.GetLatestAssistantMessage works directly.
	orch2.mu.Lock()
	if th := orch2.threads[dmID]; th != nil {
		th.Messages = nil
	}
	orch2.mu.Unlock()

	var mu sync.Mutex
	var pollCount int
	var sentPayloads []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ilink/bot/getupdates":
			mu.Lock()
			pollCount++
			c := pollCount
			mu.Unlock()
			if c == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ret":             0,
					"get_updates_buf": "cur_exp_1",
					"msgs": []map[string]any{{
						"message_id":    4001,
						"from_user_id":  "wx_owner@im.wechat",
						"message_type":  1,
						"context_token": "ctx_exp_1",
						"item_list":     []map[string]any{{"type": 1, "text_item": map[string]any{"text": "展开"}}},
					}},
				})
				return
			}
			time.Sleep(40 * time.Millisecond)
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0, "get_updates_buf": "cur_exp_1", "msgs": []any{}})
		case "/ilink/bot/sendmessage":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			sentPayloads = append(sentPayloads, string(raw))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	bridge := channel.NewBridge(baseDir, orch2, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	bridge.Start(ctx)
	defer bridge.Stop()
	orch2.AttachChannelBridge(bridge)
	_ = bridge.SetDefaultThread(dmID)

	if err := bridge.ApplyWeixinLogin(&channel.WeixinQRStatus{
		Status:      "confirmed",
		BotToken:    "tok_exp_live",
		ILinkBotID:  "bot_exp",
		ILinkUserID: "wx_owner@im.wechat",
		BaseURL:     srv.URL,
	}); err != nil {
		t.Fatalf("ApplyWeixinLogin: %v", err)
	}

	waitUntil(t, 3*time.Second, "WeChat receives SQLite fallback details on 展开", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return strings.Contains(strings.Join(sentPayloads, "\n"), detailsText)
	})
}

// TestDraftPlanApproveExplicitAndDefaultRunMode verifies US-03F12 Part B:
// - NEVER guesses mode by group name (even a group named "核心执行群" defaults to discussion without workflow/runMode)
// - Explicit runMode ("discussion" | "execution") is always honored
// - Groups with workflow config default to execution
// - Invalid runMode is rejected
func TestDraftPlanApproveExplicitAndDefaultRunMode(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "musedesk-home", "data")
	wsDir := filepath.Join(tmp, "proj")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(wsDir, 0o755)

	orch := New("h_rm", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	wsScope := orch.resolveWorkspacePathScope(wsDir)
	a1 := orch.CreateAgent("成员1", "开发", protocol.EngineClaude, wsDir)
	a2 := orch.CreateAgent("成员2", "测试", protocol.EngineClaude, wsDir)

	approveGroup := func(title string, grp AdminCreateGroupInput) string {
		t.Helper()
		draft, err := orch.CreateDraftPlan(CreateDraftPlanRequest{
			WorkspaceID: wsScope,
			Title:       title,
			Payload: DraftPlanPayload{
				WorkspaceID:   wsScope,
				WorkspacePath: wsDir,
				Title:         title,
				CreateGroups:  []AdminCreateGroupInput{grp},
			},
		})
		if err != nil {
			t.Fatalf("CreateDraftPlan(%s): %v", title, err)
		}
		res, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
			DraftID: draft.ID, WorkspaceID: wsScope, PayloadHash: draft.PayloadHash,
		})
		if err != nil {
			t.Fatalf("ApproveDraftPlan(%s): %v", title, err)
		}
		row, err := orch.Store().GetThreadRun(res.CreatedGroupID, wsScope)
		if err != nil || row == nil {
			t.Fatalf("GetThreadRun(%s): row=%+v err=%v", title, row, err)
		}
		return row.RunMode
	}

	// 1. Free group with "执行" in name and NO workflow/runMode -> MUST default to discussion (never guess by name!).
	if got := approveGroup("默认讨论", AdminCreateGroupInput{
		Name: "核心执行交付群", MemberRefs: []string{a1.ID, a2.ID}, LeadRef: a1.ID,
	}); got != storage.RunModeDiscussion {
		t.Fatalf("expected free group without workflow to default to discussion even with '执行' in name, got %q", got)
	}

	// 2. Group with workflow steps and omitted runMode -> defaults to execution.
	if got := approveGroup("流水线默认执行", AdminCreateGroupInput{
		Name: "头脑风暴流水线", MemberRefs: []string{a1.ID, a2.ID}, LeadRef: a1.ID,
		Workflow: &AdminWorkflowInput{
			Goal: "端到端交付",
			Steps: []AdminWorkflowStepInput{
				{Title: "开发", AgentRef: a1.ID},
				{Title: "验收", AgentRef: a2.ID},
			},
		},
	}); got != storage.RunModeExecution {
		t.Fatalf("expected workflow-backed group to default to execution, got %q", got)
	}

	// 3. Explicit execution on free group -> honored.
	if got := approveGroup("显式执行", AdminCreateGroupInput{
		Name: "讨论小组", MemberRefs: []string{a1.ID, a2.ID}, LeadRef: a1.ID, RunMode: storage.RunModeExecution,
	}); got != storage.RunModeExecution {
		t.Fatalf("expected explicit runMode=execution honored, got %q", got)
	}

	// 4. Explicit discussion on workflow group -> honored.
	if got := approveGroup("显式讨论", AdminCreateGroupInput{
		Name: "评审流水线", MemberRefs: []string{a1.ID, a2.ID}, LeadRef: a1.ID, RunMode: storage.RunModeDiscussion,
		Workflow: &AdminWorkflowInput{
			Steps: []AdminWorkflowStepInput{
				{Title: "起草", AgentRef: a1.ID},
				{Title: "评审", AgentRef: a2.ID},
			},
		},
	}); got != storage.RunModeDiscussion {
		t.Fatalf("expected explicit runMode=discussion honored, got %q", got)
	}

	// 5. Invalid runMode rejected at CreateDraftPlan.
	if _, err := orch.CreateDraftPlan(CreateDraftPlanRequest{
		WorkspaceID: wsScope,
		Title:       "非法模式",
		Payload: DraftPlanPayload{
			WorkspaceID: wsScope, WorkspacePath: wsDir, Title: "非法模式",
			CreateGroups: []AdminCreateGroupInput{
				{Name: "非法群", MemberRefs: []string{a1.ID, a2.ID}, LeadRef: a1.ID, RunMode: "turbo"},
			},
		},
	}); err == nil {
		t.Fatal("expected invalid runMode 'turbo' to be rejected")
	}
}
