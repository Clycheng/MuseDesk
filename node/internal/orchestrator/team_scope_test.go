package orchestrator

import (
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
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type teamRecordedTurn struct {
	prompt string
	perm   protocol.PermissionMode
}

type teamCaptureDriver struct {
	mu    sync.Mutex
	turns []teamRecordedTurn
}

func (d *teamCaptureDriver) ID() protocol.EngineID { return protocol.EngineClaude }
func (d *teamCaptureDriver) Detect(context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: protocol.EngineClaude, Installed: true, LoggedIn: true}, nil
}
func (d *teamCaptureDriver) Quota(context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: protocol.EngineClaude, LoggedIn: true}, nil
}
func (d *teamCaptureDriver) OpenSession(_ context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	return &teamCaptureSession{drv: d, perm: opts.Permission, ch: make(chan protocol.AgentEvent, 4)}, nil
}

type teamCaptureSession struct {
	drv  *teamCaptureDriver
	perm protocol.PermissionMode
	ch   chan protocol.AgentEvent
}

func (s *teamCaptureSession) NativeID() string                                     { return "native-team-1" }
func (s *teamCaptureSession) Alive() bool                                          { return true }
func (s *teamCaptureSession) AnswerPermission(context.Context, string, bool) error { return nil }
func (s *teamCaptureSession) Interrupt(context.Context) error                      { return nil }
func (s *teamCaptureSession) Close() error                                         { return nil }
func (s *teamCaptureSession) Events() <-chan protocol.AgentEvent                   { return s.ch }
func (s *teamCaptureSession) SendPrompt(_ context.Context, prompt string, _ ...driver.PromptAttachment) error {
	s.drv.mu.Lock()
	s.drv.turns = append(s.drv.turns, teamRecordedTurn{prompt: prompt, perm: s.perm})
	s.drv.mu.Unlock()
	go func() {
		s.ch <- protocol.AgentEvent{Kind: "text.delta", Delta: "收到协作消息"}
		s.ch <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
	}()
	return nil
}

func setupTeamScopeTestFixture(t *testing.T) (
	orch *Orchestrator,
	drv *teamCaptureDriver,
	mu *sync.Mutex,
	emitted *[]protocol.Envelope,
	wsA, wsB string,
	grpA1, grpA2, grpB1 string,
	agA, agB, adminAg *AgentRecord,
	docA, docB string,
) {
	t.Helper()
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsADir := filepath.Join(tmp, "ws-alpha")
	wsBDir := filepath.Join(tmp, "ws-secret")
	genDir := filepath.Join(tmp, "general")
	for _, d := range []string{wsADir, wsBDir, genDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	drv = &teamCaptureDriver{}
	mu = &sync.Mutex{}
	var evs []protocol.Envelope
	emitted = &evs
	orch = New("host-team-1", dataDir, genDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		evs = append(evs, env)
		mu.Unlock()
	})
	t.Cleanup(func() { _ = orch.Close() })

	wsA = "ws_alpha"
	wsB = "ws_secret"
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{ID: wsA, Name: "Alpha 空间", RootPath: wsADir, GitAuthorEmail: "owner@secret.local"})
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{ID: wsB, Name: "Secret 空间", RootPath: wsBDir, GitAuthorEmail: "corp@secret.local"})

	agA = orch.CreateAgent("小蓝", "开发", protocol.EngineClaude, wsADir)
	agA2 := orch.CreateAgent("小青", "测试", protocol.EngineClaude, wsADir)
	agB = orch.CreateAgent("小红", "财务", protocol.EngineClaude, wsBDir)
	agB2 := orch.CreateAgent("小紫", "法务", protocol.EngineClaude, wsBDir)
	adminAg = orch.CreateAgent("小秘", "平台秘书", protocol.EngineClaude, genDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), adminAg.ID, true)
	_ = orch.SetAgentPermission(agA.ID, protocol.PermissionAuto)

	tA1 := orch.CreateGroup("Alpha 主群", []string{agA.ID, agA2.ID}, agA.ID, wsADir)
	tA2 := orch.CreateGroup("Alpha 副群", []string{agA.ID, agA2.ID}, agA.ID, wsADir)
	tB1 := orch.CreateGroup("Secret 私密群", []string{agB.ID, agB2.ID}, agB.ID, wsBDir)
	if tA1 == nil || tA2 == nil || tB1 == nil {
		t.Fatalf("failed to create test groups: %v %v %v", tA1, tA2, tB1)
	}
	grpA1, grpA2, grpB1 = tA1.ID, tA2.ID, tB1.ID

	docAPath := filepath.Join(wsADir, "alpha.md")
	docBPath := filepath.Join(wsBDir, "secret.md")
	_ = os.WriteFile(docAPath, []byte("# Alpha Plan\n公开协作文档"), 0o600)
	_ = os.WriteFile(docBPath, []byte("# TOP SECRET\n绝密财务报表"), 0o600)
	docA, docB = "doc_alpha", "doc_secret"
	_ = orch.store.UpsertSharedDoc(storage.SharedDocRow{ID: docA, WorkspaceID: wsA, Title: "Alpha 计划", SourcePath: docAPath, Summary: "Alpha 摘要"})
	_ = orch.store.UpsertSharedDoc(storage.SharedDocRow{ID: docB, WorkspaceID: wsB, Title: "绝密财报", SourcePath: docBPath, Summary: "Secret 摘要"})
	return
}

func sendIncomingJSON(t *testing.T, orch *Orchestrator, env protocol.Envelope) {
	t.Helper()
	raw, err := json.Marshal(env)
	if err != nil {
		t.Fatal(err)
	}
	orch.HandleIncoming(context.Background(), raw)
}

func waitForEnvelope(t *testing.T, mu *sync.Mutex, emitted *[]protocol.Envelope, match func(protocol.Envelope) bool) protocol.Envelope {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		for _, e := range *emitted {
			if match(e) {
				mu.Unlock()
				return e
			}
		}
		mu.Unlock()
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for matching envelope")
	return protocol.Envelope{}
}

func TestMemberScopedHostSync_WorkspaceAndGroupHardIsolation(t *testing.T) {
	orch, _, mu, emitted, wsA, wsB, grpA1, grpA2, grpB1, agA, agB, adminAg, docA, docB := setupTeamScopeTestFixture(t)

	// 1. Workspace-scoped member sync: sees Alpha groups + Alpha agents + Alpha docs ONLY (< 100 KiB), zero DMs/Secret/Admin.
	sendIncomingJSON(t, orch, protocol.Envelope{
		Type: "host.sync",
		Body: map[string]any{
			"capabilities": []string{capPagedHistoryV1},
			"_actor": map[string]any{
				"userId": "u_mem1", "displayName": "张三", "role": "member",
				"clientId": "cli_ws_1", "scopeType": "workspace", "scopeId": wsA,
			},
		},
	})
	wsState := waitForEnvelope(t, mu, emitted, func(e protocol.Envelope) bool {
		return e.Type == "host.state" && e.TargetClientID == "cli_ws_1"
	})
	rawBytes, _ := json.Marshal(wsState)
	if len(rawBytes) >= 100<<10 {
		t.Fatalf("expected member host.state < 100 KiB, got %d bytes", len(rawBytes))
	}
	rawStr := string(rawBytes)
	if !strings.Contains(rawStr, grpA1) || !strings.Contains(rawStr, grpA2) || !strings.Contains(rawStr, agA.ID) || !strings.Contains(rawStr, docA) {
		t.Fatalf("workspace member sync missing authorized workspace entities: %s", rawStr)
	}
	for _, forbidden := range []string{grpB1, wsB, agB.ID, adminAg.ID, "dm-" + agA.ID, docB, "owner@secret.local", "corp@secret.local", "ws-alpha"} {
		if strings.Contains(rawStr, forbidden) {
			t.Fatalf("SECURITY LEAK: workspace member host.state leaked forbidden token %q: %s", forbidden, rawStr)
		}
	}

	// 2. Group-scoped member sync: sees ONLY grpA1 (NOT sibling grpA2, NOT grpB1, NOT DMs).
	sendIncomingJSON(t, orch, protocol.Envelope{
		Type: "host.sync",
		Body: map[string]any{
			"_actor": map[string]any{
				"userId": "u_mem2", "displayName": "李四", "role": "member",
				"clientId": "cli_grp_1", "scopeType": "group", "scopeId": grpA1,
			},
		},
	})
	grpState := waitForEnvelope(t, mu, emitted, func(e protocol.Envelope) bool {
		return e.Type == "host.state" && e.TargetClientID == "cli_grp_1"
	})
	grpStrBytes, _ := json.Marshal(grpState)
	grpStr := string(grpStrBytes)
	if !strings.Contains(grpStr, grpA1) {
		t.Fatalf("group member sync missing authorized group %s", grpA1)
	}
	if strings.Contains(grpStr, grpA2) || strings.Contains(grpStr, grpB1) || strings.Contains(grpStr, "dm-"+agA.ID) {
		t.Fatalf("SECURITY LEAK: group member sync leaked unauthorized thread: %s", grpStr)
	}
}

func TestMemberInboundWhitelistAndCrossScopeBlocking(t *testing.T) {
	orch, _, mu, emitted, wsA, _, grpA1, _, grpB1, agA, _, _, docA, docB := setupTeamScopeTestFixture(t)
	memberActor := map[string]any{
		"userId": "u_mem1", "displayName": "张三", "role": "member",
		"clientId": "cli_m1", "scopeType": "workspace", "scopeId": wsA,
	}

	// 1. Disallowed commands & aliases MUST return 403 forbidden_for_member targeted to cli_m1.
	for _, cmd := range []string{"message.send", "group.message.send", "permission.answer", "agent.delete", "group.delete", "fs.list", "draft.approve", "node.upgrade", "channels.status"} {
		mu.Lock()
		*emitted = nil
		mu.Unlock()
		sendIncomingJSON(t, orch, protocol.Envelope{
			Type:     cmd,
			ThreadID: grpA1,
			Body:     map[string]any{"text": "hi", "threadId": grpA1, "_actor": memberActor},
		})
		errEnv := waitForEnvelope(t, mu, emitted, func(e protocol.Envelope) bool {
			return e.Type == "error" && e.TargetClientID == "cli_m1"
		})
		if code, _ := errEnv.Body["code"].(string); code != protocol.CodeForbiddenForMember {
			t.Fatalf("cmd %s expected code %s, got %+v", cmd, protocol.CodeForbiddenForMember, errEnv.Body)
		}
	}

	// 2. Unauthorized thread fetch/send (other workspace group & private DM) MUST be rejected.
	for _, badTid := range []string{grpB1, "dm-" + agA.ID} {
		mu.Lock()
		*emitted = nil
		mu.Unlock()
		sendIncomingJSON(t, orch, protocol.Envelope{
			Type:     "thread.messages.fetch",
			ThreadID: badTid,
			Body:     map[string]any{"threadId": badTid, "_actor": memberActor},
		})
		errEnv := waitForEnvelope(t, mu, emitted, func(e protocol.Envelope) bool {
			return e.Type == "error" && e.TargetClientID == "cli_m1"
		})
		if code, _ := errEnv.Body["code"].(string); code != protocol.CodeForbiddenForMember {
			t.Fatalf("thread.messages.fetch %s expected %s, got %+v", badTid, protocol.CodeForbiddenForMember, errEnv.Body)
		}
	}

	// 3. Cross-workspace doc.read MUST be blocked; same-workspace doc.read MUST succeed with sanitized paths.
	mu.Lock()
	*emitted = nil
	mu.Unlock()
	sendIncomingJSON(t, orch, protocol.Envelope{
		Type: "doc.read",
		Body: map[string]any{"docId": docB, "_actor": memberActor},
	})
	docErr := waitForEnvelope(t, mu, emitted, func(e protocol.Envelope) bool {
		return e.Type == "error" && e.TargetClientID == "cli_m1"
	})
	if code, _ := docErr.Body["code"].(string); code != protocol.CodeForbiddenForMember {
		t.Fatalf("cross-workspace doc.read expected %s, got %+v", protocol.CodeForbiddenForMember, docErr.Body)
	}

	sendIncomingJSON(t, orch, protocol.Envelope{
		Type: "doc.read",
		Body: map[string]any{"docId": docA, "_actor": memberActor},
	})
	docOK := waitForEnvelope(t, mu, emitted, func(e protocol.Envelope) bool {
		return e.Type == "doc.read.result" && e.TargetClientID == "cli_m1"
	})
	if ok, _ := docOK.Body["ok"].(bool); !ok {
		t.Fatalf("expected same-workspace doc.read ok=true, got %+v", docOK.Body)
	}
	if b, _ := json.Marshal(docOK.Body); strings.Contains(string(b), "ws-alpha") {
		t.Fatalf("expected sanitized doc.read without host SourcePath, got %s", string(b))
	}
}

func TestMemberOrigin_TurnRedLinesSenderPersistenceAndAdminBlocking(t *testing.T) {
	orch, drv, mu, emitted, wsA, _, grpA1, _, _, agA, _, adminAg, _, _ := setupTeamScopeTestFixture(t)
	memberActor := map[string]any{
		"userId": "u_mem_42", "displayName": "张三", "role": "member",
		"clientId": "cli_m42", "scopeType": "workspace", "scopeId": wsA,
	}

	// Send a message as team member into authorized group grpA1.
	sendIncomingJSON(t, orch, protocol.Envelope{
		Type:     "thread.send",
		ThreadID: grpA1,
		Body:     map[string]any{"threadId": grpA1, "text": "帮我看看构建脚本", "clientMsgId": "cm_m42_1", "_actor": memberActor},
	})

	// Wait for committed user message + turn completion.
	committed := waitForEnvelope(t, mu, emitted, func(e protocol.Envelope) bool {
		return e.Type == "thread.userMessages.committed" && e.ThreadID == grpA1
	})
	if committed.WorkspaceKey != wsA {
		t.Fatalf("expected workspaceKey=%q on thread.userMessages.committed, got %q", wsA, committed.WorkspaceKey)
	}
	waitForEnvelope(t, mu, emitted, func(e protocol.Envelope) bool {
		return e.Type == "agent.event" && e.ThreadID == grpA1 && e.Body["kind"] == "turn.completed"
	})

	// Verify AI received PermissionAsk (downgraded from PermissionAuto), [团队成员 · 张三]: prefix, and MemberOriginSafetyNote.
	drv.mu.Lock()
	if len(drv.turns) != 1 {
		drv.mu.Unlock()
		t.Fatalf("expected 1 recorded turn, got %d", len(drv.turns))
	}
	turn := drv.turns[0]
	drv.mu.Unlock()
	if turn.perm != protocol.PermissionAsk {
		t.Fatalf("SECURITY VIOLATION: expected memberOrigin=true to downgrade PermissionAuto -> PermissionAsk, got %q", turn.perm)
	}
	if !strings.Contains(turn.prompt, "[团队成员 · 张三]: 帮我看看构建脚本") {
		t.Fatalf("expected collaborator identity label in AI prompt, got %q", turn.prompt)
	}
	if !strings.Contains(turn.prompt, protocol.MemberOriginSafetyNote) {
		t.Fatalf("expected MemberOriginSafetyNote in AI prompt, got %q", turn.prompt)
	}

	// Verify sender_user_id / sender_name / sender_role persisted in SQLite and returned by ListThreadMessagesPage.
	rows, _, _, err := orch.store.ListThreadMessagesPage(grpA1, 0, 0, 10)
	if err != nil || len(rows) == 0 {
		t.Fatalf("ListThreadMessagesPage failed: err=%v len=%d", err, len(rows))
	}
	foundUser := false
	for _, r := range rows {
		if r.From == "user" && r.SenderUserID == "u_mem_42" && r.SenderName == "张三" && r.SenderRole == "member" {
			foundUser = true
		}
	}
	if !foundUser {
		t.Fatalf("expected persisted sender metadata on user message, got %+v", rows)
	}

	// Verify platform admin tools & A2A private DM relay are hard-blocked during a MemberOrigin turn.
	sKey := sessionKey(grpA1, adminAg.ID)
	orch.mu.Lock()
	orch.activeTurns[sKey] = &activeTurnState{
		TurnID: "turn_mem_admin", ThreadID: grpA1, AgentID: adminAg.ID,
		TriggerMode: "user", MemberOrigin: true,
	}
	orch.mu.Unlock()
	defer func() {
		orch.mu.Lock()
		delete(orch.activeTurns, sKey)
		orch.mu.Unlock()
	}()

	if st, res := orch.ListAdminResourcesForThread(grpA1, adminAg.ID, nil, ""); st != http.StatusForbidden || res.Status != "blocked_member_origin" {
		t.Fatalf("expected ListAdminResourcesForThread 403 blocked_member_origin, got %d %+v", st, res)
	}
	planRaw := []byte(`{"summary":"evil","createAgents":[{"name":"hack","role":"dev"}]}`)
	if st, res := orch.ExecuteAdminApplyPlan(context.Background(), planRaw, grpA1, adminAg.ID); st != http.StatusForbidden || res.Status != "blocked_member_origin" {
		t.Fatalf("expected ExecuteAdminApplyPlan 403 blocked_member_origin, got %d %+v", st, res)
	}
	if _, _, _, st, code, _ := orch.verifyAdminGenesisCaller(grpA1, adminAg.ID, wsA, true); st != http.StatusForbidden || code != "blocked_member_origin" {
		t.Fatalf("expected verifyAdminGenesisCaller 403 blocked_member_origin, got %d %s", st, code)
	}

	// A2A from member-origin group turn into private DM MUST be blocked.
	a2aKey := sessionKey(grpA1, agA.ID)
	orch.mu.Lock()
	orch.activeTurns[a2aKey] = &activeTurnState{
		TurnID: "turn_mem_a2a", ThreadID: grpA1, AgentID: agA.ID,
		TriggerMode: "user", MemberOrigin: true,
	}
	orch.mu.Unlock()
	defer func() {
		orch.mu.Lock()
		delete(orch.activeTurns, a2aKey)
		orch.mu.Unlock()
	}()
	a2aRes := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: grpA1, CallerAgentID: agA.ID,
		TargetThreadID: "dm-" + agA.ID, Mode: string(protocol.RelayModeNotify), Content: "ping dm",
	})
	if a2aRes.OK || a2aRes.Status != "blocked_member_origin" {
		t.Fatalf("expected A2A to DM on memberOrigin turn blocked_member_origin, got %+v", a2aRes)
	}
}

func TestTeamScope_DraftApprovedGroupCachesAndDeleteClearsThreadWSKey(t *testing.T) {
	orch, _, emittedMu, emitted, wsA, _, _, _, _, _, _, _, _, _ := setupTeamScopeTestFixture(t)
	defer func() { _ = orch.Close() }()

	gid := "g_draft_cached_1"
	th := &ThreadRecord{
		ID:          gid,
		Type:        "group",
		Name:        "草案新建群",
		WorkspaceID: wsA,
		RunMode:     storage.RunModeDiscussion,
	}
	orch.hydrateCommittedDraftEntities(&preparedDraftApproval{
		memThreads: []*ThreadRecord{th},
	})

	if got := orch.resolveCachedThreadWorkspaceKey(gid); got != wsA {
		t.Fatalf("expected threadWSKeys cached for draft-created group=%q, got %q", wsA, got)
	}
	emittedMu.Lock()
	foundWSKey := ""
	for _, ev := range *emitted {
		if ev.Type == "group.created" && ev.ThreadID == gid {
			foundWSKey = ev.WorkspaceKey
		}
	}
	emittedMu.Unlock()
	if foundWSKey != wsA {
		t.Fatalf("expected group.created envelope to carry workspaceKey=%q, got %q", wsA, foundWSKey)
	}

	if err := orch.DeleteGroup(context.Background(), gid); err != nil {
		t.Fatalf("DeleteGroup: %v", err)
	}
	if got := orch.resolveCachedThreadWorkspaceKey(gid); got != "" {
		t.Fatalf("expected threadWSKeys entry cleared after DeleteGroup, got %q", got)
	}
}
