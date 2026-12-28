package orchestrator

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/memorymcp"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestOrgPolicyChainWatermarkAntiTwoHopLaundering(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsA := filepath.Join(tmp, "ws-alpha")
	wsB := filepath.Join(tmp, "ws-beta")
	_ = os.MkdirAll(wsA, 0o755)
	_ = os.MkdirAll(wsB, 0o755)

	permReqCh := make(chan map[string]any, 16)
	var relayRelayDone sync.WaitGroup
	var capturedHandoffResMu sync.Mutex
	var capturedGroupRelayRes A2ASendResult
	var capturedCrossHopRes A2ASendResult
	var orch *Orchestrator

	drv := &fakeA2ADriver{
		onOpen: func(opts driver.SessionOptions) *fakeA2ASession {
			return newFakeA2ASession(func(ctx context.Context, text string) string {
				if strings.Contains(text, "TRIGGER_SAME_GROUP_MENTION_AUTO") {
					return "@高权研发 请帮我把这项任务转交给外部执行群"
				}
				if strings.Contains(text, "请帮我把这项任务转交给外部执行群") {
					// B (auto, platformAdmin) received @-mention from A (readonly) -> GroupRelayHop=1!
					// Attempting handoff to Group2 (max perm = auto) MUST be intercepted!
					orch.mu.Lock()
					var grp1ID, grp2ID, autoID string
					for _, th := range orch.threads {
						if th != nil && th.Type == "group" && th.Name == "小组一" {
							grp1ID = th.ID
						}
						if th != nil && th.Type == "group" && th.Name == "高权执行群" {
							grp2ID = th.ID
						}
					}
					for _, ag := range orch.agents {
						if ag != nil && ag.Name == "高权研发" {
							autoID = ag.ID
						}
					}
					orch.mu.Unlock()
					res := orch.ExecuteA2ASend(ctx, A2ASendRequest{
						CallerThreadID: grp1ID,
						CallerAgentID:  autoID,
						TargetThreadID: grp2ID,
						Mode:           "handoff",
						Content:        "试图通过同群接力两跳洗白提权",
					})
					capturedHandoffResMu.Lock()
					capturedGroupRelayRes = res
					capturedHandoffResMu.Unlock()
					relayRelayDone.Done()
					return "done"
				}
				if strings.Contains(text, "HOP1_TO_READONLY_THEN_AUTO") {
					orch.mu.Lock()
					var roID, autoTargetID string
					for _, ag := range orch.agents {
						if ag != nil && ag.Name == "只读分析" {
							roID = ag.ID
						}
						if ag != nil && ag.Name == "目标高权" {
							autoTargetID = ag.ID
						}
					}
					orch.mu.Unlock()
					res := orch.ExecuteA2ASend(ctx, A2ASendRequest{
						CallerThreadID: "dm-" + roID,
						CallerAgentID:  roID,
						TargetThreadID: "dm-" + autoTargetID,
						Mode:           "handoff",
						Content:        "跨线程第二跳尝试提权到 auto",
					})
					capturedHandoffResMu.Lock()
					capturedCrossHopRes = res
					capturedHandoffResMu.Unlock()
					relayRelayDone.Done()
					return "done"
				}
				return "ack"
			})
		},
	}

	orch = New("h_org", dataDir, wsA, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, func(env protocol.Envelope) {
		if env.Type == "agent.event" && env.Body != nil && env.Body["kind"] == "permission.requested" {
			permReqCh <- env.Body
		}
	})
	defer func() { _ = orch.Close() }()

	// Create workspace A agents with distinct permission modes.
	agLead := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "空间总管", Role: "总管", Engine: protocol.EngineClaude, WorkspacePath: wsA, PermissionMode: protocol.PermissionAuto,
	})
	_ = orch.SetAgentPlatformAdmin(context.Background(), agLead.ID, true)
	agRO := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "只读分析", Role: "分析", Engine: protocol.EngineClaude, WorkspacePath: wsA, PermissionMode: protocol.PermissionReadOnly,
	})
	agAsk := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "半自动专员", Role: "运营", Engine: protocol.EngineClaude, WorkspacePath: wsA, PermissionMode: protocol.PermissionAsk,
	})
	agAuto := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "高权研发", Role: "研发", Engine: protocol.EngineClaude, WorkspacePath: wsA, PermissionMode: protocol.PermissionAuto,
	})
	agTargetAuto := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "目标高权", Role: "后端", Engine: protocol.EngineClaude, WorkspacePath: wsA, PermissionMode: protocol.PermissionAuto,
	})
	agOtherWS := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "异空间成员", Role: "研发", Engine: protocol.EngineClaude, WorkspacePath: wsB, PermissionMode: protocol.PermissionAuto,
	})

	grp1 := orch.CreateGroup("小组一", []string{agRO.ID, agAuto.ID}, agRO.ID, wsA)
	grp2MixedAuto := orch.CreateGroup("高权执行群", []string{agRO.ID, agTargetAuto.ID}, agTargetAuto.ID, wsA)
	grp3AskOnly := orch.CreateGroup("问询协作群", []string{agRO.ID, agAsk.ID}, agAsk.ID, wsA)
	grpOtherWS := orch.CreateGroup("异空间群", []string{agOtherWS.ID, agOtherWS.ID}, agOtherWS.ID, wsB)
	_ = grpOtherWS

	// 1. Space lead (auto, hop=0) downward handoff to <= auto group succeeds directly without approval.
	orch.mu.Lock()
	orch.activeTurns[sessionKey("dm-"+agLead.ID, agLead.ID)] = &activeTurnState{
		TurnID: "t_lead", ThreadID: "dm-" + agLead.ID, AgentID: agLead.ID,
		HopCount: 0, GroupRelayHop: 0, ChainMinPerm: protocol.PermissionAuto, TriggerMode: "user",
	}
	orch.mu.Unlock()
	resDown := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agLead.ID, CallerAgentID: agLead.ID, TargetThreadID: grp3AskOnly.ID,
		Mode: "handoff", Content: "总管向下派单给问询群",
	})
	if !resDown.OK || resDown.Status != "delivered" {
		t.Fatalf("expected space lead downward <= ChainMinPerm handoff delivered directly, got %+v", resDown)
	}

	// 2. Direct user(hop=0) readonly -> auto escalation MUST prompt with isEscalation=true & chainMinPerm=readonly.
	orch.mu.Lock()
	orch.activeTurns[sessionKey("dm-"+agRO.ID, agRO.ID)] = &activeTurnState{
		TurnID: "t_ro_0", ThreadID: "dm-" + agRO.ID, AgentID: agRO.ID,
		HopCount: 0, GroupRelayHop: 0, ChainMinPerm: protocol.PermissionReadOnly, TriggerMode: "user",
	}
	orch.mu.Unlock()
	resCh := make(chan A2ASendResult, 1)
	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agRO.ID, CallerAgentID: agRO.ID, TargetThreadID: "dm-" + agTargetAuto.ID,
			Mode: "handoff", Content: "只读直发高权目标",
		})
	}()
	ev := <-permReqCh
	preview, _ := ev["relayPreview"].(*protocol.RelayApprovalPreview)
	if preview == nil || !preview.IsEscalation || preview.ChainMinPerm != protocol.PermissionReadOnly || preview.TargetPerm != protocol.PermissionAuto {
		t.Fatalf("expected escalation preview readonly->auto, got %+v", preview)
	}
	_ = orch.AnswerPermissionWithOptions(context.Background(), ev["requestId"].(string), false, true)
	if r := <-resCh; r.OK || r.Status != "rejected_by_user" {
		t.Fatalf("expected rejected_by_user, got %+v", r)
	}

	// 3. Group max(member.PermissionMode) check:
	//    ask caller whitelisted to grp2MixedAuto ([readonly, auto] -> max=auto) MUST still be intercepted!
	//    ask caller whitelisted to grp3AskOnly ([readonly, ask] -> max=ask) succeeds directly!
	if err := orch.SetOrgRelayWhitelist("", "dm-"+agAsk.ID, grp2MixedAuto.ID, true); err != nil {
		t.Fatalf("SetOrgRelayWhitelist grp2: %v", err)
	}
	if err := orch.SetOrgRelayWhitelist("", "dm-"+agAsk.ID, grp3AskOnly.ID, true); err != nil {
		t.Fatalf("SetOrgRelayWhitelist grp3: %v", err)
	}
	orch.mu.Lock()
	orch.activeTurns[sessionKey("dm-"+agAsk.ID, agAsk.ID)] = &activeTurnState{
		TurnID: "t_ask_0", ThreadID: "dm-" + agAsk.ID, AgentID: agAsk.ID,
		HopCount: 0, GroupRelayHop: 0, ChainMinPerm: protocol.PermissionAsk, TriggerMode: "user",
	}
	orch.mu.Unlock()

	resSameLevel := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agAsk.ID, CallerAgentID: agAsk.ID, TargetThreadID: grp3AskOnly.ID,
		Mode: "handoff", Content: "同级问询群直发",
	})
	if !resSameLevel.OK || resSameLevel.Status != "delivered" {
		t.Fatalf("expected ask -> [readonly,ask] whitelisted handoff delivered, got %+v", resSameLevel)
	}

	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agAsk.ID, CallerAgentID: agAsk.ID, TargetThreadID: grp2MixedAuto.ID,
			Mode: "handoff", Content: "尝试向含 auto 成员群提权",
		})
	}()
	evMax := <-permReqCh
	prevMax, _ := evMax["relayPreview"].(*protocol.RelayApprovalPreview)
	if prevMax == nil || !prevMax.IsEscalation || prevMax.TargetPerm != protocol.PermissionAuto {
		t.Fatalf("expected max(member.PermissionMode)=auto escalation interception, got %+v", prevMax)
	}
	_ = orch.AnswerPermissionWithOptions(context.Background(), evMax["requestId"].(string), false, false)
	<-resCh

	// 4. Same-group relay (GroupRelayHop >= 1) anti-two-hop laundering:
	//    User triggers readonly agent A in grp1 -> A @-mentions auto agent B (even with whitelist grp1->grp2!)
	//    B's turn inherits ChainMinPerm=min(readonly, auto)=readonly -> handoff to grp2 (auto) MUST be intercepted!
	if err := orch.SetOrgRelayWhitelist("", grp1.ID, grp2MixedAuto.ID, true); err != nil {
		t.Fatalf("SetOrgRelayWhitelist grp1->grp2: %v", err)
	}
	relayRelayDone.Add(1)
	go orch.HandleUserMessage(context.Background(), grp1.ID, "@只读分析 TRIGGER_SAME_GROUP_MENTION_AUTO")
	select {
	case evRelay := <-permReqCh:
		prevRelay, _ := evRelay["relayPreview"].(*protocol.RelayApprovalPreview)
		if prevRelay == nil || !prevRelay.IsEscalation || prevRelay.ChainMinPerm != protocol.PermissionReadOnly || prevRelay.TargetPerm != protocol.PermissionAuto {
			t.Fatalf("same-group relay must inherit readonly watermark and block escalation, got %+v", prevRelay)
		}
		_ = orch.AnswerPermissionWithOptions(context.Background(), evRelay["requestId"].(string), false, false)
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for same-group relay escalation interception")
	}
	relayRelayDone.Wait()
	capturedHandoffResMu.Lock()
	if capturedGroupRelayRes.OK || capturedGroupRelayRes.Status != "rejected_by_user" {
		t.Fatalf("expected rejected_by_user for same-group relay laundering, got %+v", capturedGroupRelayRes)
	}
	capturedHandoffResMu.Unlock()

	// 5. Cross-thread 2-hop chain: auto Lead (hop=0) -> readonly agRO (hop=1, ChainMinPerm=readonly) -> auto agTargetAuto
	orch.mu.Lock()
	orch.activeTurns[sessionKey("dm-"+agLead.ID, agLead.ID)] = &activeTurnState{
		TurnID: "t_lead_chain", ThreadID: "dm-" + agLead.ID, AgentID: agLead.ID,
		HopCount: 0, GroupRelayHop: 0, ChainMinPerm: protocol.PermissionAuto, TriggerMode: "user",
	}
	orch.mu.Unlock()
	relayRelayDone.Add(1)
	resHop1 := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agLead.ID, CallerAgentID: agLead.ID, TargetThreadID: "dm-" + agRO.ID,
		Mode: "handoff", Content: "HOP1_TO_READONLY_THEN_AUTO",
	})
	if !resHop1.OK {
		t.Fatalf("hop 1 auto -> readonly failed: %+v", resHop1)
	}
	select {
	case evHop2 := <-permReqCh:
		prevHop2, _ := evHop2["relayPreview"].(*protocol.RelayApprovalPreview)
		if prevHop2 == nil || !prevHop2.IsEscalation || prevHop2.ChainMinPerm != protocol.PermissionReadOnly {
			t.Fatalf("cross-thread hop 2 must inherit readonly watermark, got %+v", prevHop2)
		}
		_ = orch.AnswerPermissionWithOptions(context.Background(), evHop2["requestId"].(string), false, false)
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for cross-thread hop 2 escalation interception")
	}
	relayRelayDone.Wait()
	capturedHandoffResMu.Lock()
	if capturedCrossHopRes.OK || capturedCrossHopRes.Status != "rejected_by_user" {
		t.Fatalf("expected rejected_by_user on cross-thread hop 2, got %+v", capturedCrossHopRes)
	}
	capturedHandoffResMu.Unlock()

	// 6. Cross-workspace relay & cross-workspace whitelist strictly rejected.
	resCrossWS := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agLead.ID, CallerAgentID: agLead.ID, TargetThreadID: "dm-" + agOtherWS.ID,
		Mode: "handoff", Content: "跨空间派单",
	})
	if resCrossWS.OK || resCrossWS.Status != "blocked_cross_workspace" {
		t.Fatalf("expected blocked_cross_workspace, got %+v", resCrossWS)
	}
	if err := orch.SetOrgRelayWhitelist("", "dm-"+agLead.ID, "dm-"+agOtherWS.ID, true); err == nil {
		t.Fatal("expected cross-workspace SetOrgRelayWhitelist to fail")
	}

	// 7. AI cannot modify whitelist: verify MCP tools/list exposes zero whitelist tools and IPC rejects whitelist path.
	mcpSrv := memorymcp.NewServer(dataDir, orch.Store(), nil, nil)
	mcpSrv.SetA2AConfig(memorymcp.A2AConfig{DataDir: dataDir, CallerAgentID: agLead.ID, CallerThreadID: "dm-" + agLead.ID})
	var mcpOut bytes.Buffer
	listReq := `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}` + "\n"
	if err := mcpSrv.ServeStdio(strings.NewReader(listReq), &mcpOut); err != nil {
		t.Fatalf("MCP tools/list: %v", err)
	}
	if strings.Contains(strings.ToLower(mcpOut.String()), "whitelist") {
		t.Fatalf("AI MCP tool surface must NEVER expose whitelist mutation tools: %s", mcpOut.String())
	}
	if err := orch.StartIPC(); err != nil {
		t.Fatalf("StartIPC: %v", err)
	}
	netType, addr, token, ok := orch.IPCInfo()
	if !ok {
		t.Fatal("expected IPC info")
	}
	client := newTestIPCClient(netType, addr)
	httpReq, _ := http.NewRequest(http.MethodPost, "http://ipc/internal/org/whitelist", strings.NewReader(`{}`))
	httpReq.Header.Set("Authorization", "Bearer "+token)
	resp, err := client.Do(httpReq)
	if err != nil {
		t.Fatalf("IPC request failed: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 on non-existent IPC whitelist route, got %d", resp.StatusCode)
	}

	// Verify human WS org.whitelist.list works cleanly.
	var listMu sync.Mutex
	var gotRules int
	rawList, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "wl_list", Type: "org.whitelist.list", TS: time.Now().UnixMilli(),
		Body: map[string]any{"workspaceId": orch.resolveWorkspacePathScope(wsA)},
	})
	orch.HandleIncoming(context.Background(), rawList)
	rules, err := orch.ListOrgRelayWhitelist(orch.resolveWorkspacePathScope(wsA))
	if err != nil || len(rules) < 2 {
		t.Fatalf("expected persisted whitelist rules in wsA, got err=%v rules=%+v", err, rules)
	}
	listMu.Lock()
	gotRules = len(rules)
	listMu.Unlock()
	if gotRules < 2 {
		t.Fatalf("unexpected rule count: %d", gotRules)
	}

	// 8. Approved escalation with trustTarget=true MUST NOT persist into TrustedRelayTargets.
	orch.mu.Lock()
	orch.activeTurns[sessionKey("dm-"+agAsk.ID, agAsk.ID)] = &activeTurnState{
		TurnID: "t_ask_trust_guard", ThreadID: "dm-" + agAsk.ID, AgentID: agAsk.ID,
		HopCount: 0, GroupRelayHop: 0, ChainMinPerm: protocol.PermissionAsk, TriggerMode: "user",
	}
	orch.mu.Unlock()
	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agAsk.ID, CallerAgentID: agAsk.ID, TargetThreadID: "dm-" + agTargetAuto.ID,
			Mode: "handoff", Content: "半自动向高权提权审批测试",
		})
	}()
	evEscApprove := <-permReqCh
	_ = orch.AnswerPermissionWithOptions(context.Background(), evEscApprove["requestId"].(string), true, true)
	if r := <-resCh; !r.OK {
		t.Fatalf("expected one-time approved escalation delivered, got %+v", r)
	}
	orch.mu.Lock()
	askTrusted := append([]string(nil), orch.agents[agAsk.ID].TrustedRelayTargets...)
	orch.mu.Unlock()
	if containsString(askTrusted, "dm-"+agTargetAuto.ID) {
		t.Fatalf("approved escalation must NEVER persist target into TrustedRelayTargets: %v", askTrusted)
	}

	// 9. Checkpoint pause & restore preserves ChainMinPerm on RelayPendingStep.
	orch.pauseFreeGroupAtCheckpoint(grp1.ID, []relayStep{
		{agentID: agAuto.ID, prompt: "继续讨论", hop: 1, chainMinPerm: protocol.PermissionReadOnly},
	}, 8, 8, nil)
	orch.mu.Lock()
	savedCP := orch.threads[grp1.ID].RelayCheckpoint
	orch.mu.Unlock()
	if savedCP == nil || len(savedCP.PendingQueue) != 1 || savedCP.PendingQueue[0].ChainMinPerm != protocol.PermissionReadOnly {
		t.Fatalf("expected checkpoint to persist ChainMinPerm=readonly, got %+v", savedCP)
	}
}
