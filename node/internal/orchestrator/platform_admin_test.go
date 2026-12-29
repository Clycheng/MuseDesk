package orchestrator

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/syncvault"
)

func setupPlatformAdminTestOrch(t *testing.T) (*Orchestrator, string, *[]protocol.Envelope, *sync.Mutex) {
	t.Helper()
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	wsDir := filepath.Join(tmp, "workspace")
	homeDir := filepath.Join(tmp, "home")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(wsDir, 0o755)
	_ = os.MkdirAll(homeDir, 0o755)

	hub := &skillhub.Hub{HomeDir: homeDir}
	_ = hub.EnsureOfficialSkills()

	var evMu sync.Mutex
	var events []protocol.Envelope
	drv := &fakeDriver{id: protocol.EngineClaude}
	orch := New("host-admin-test", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, hub, func(env protocol.Envelope) {
		evMu.Lock()
		events = append(events, env)
		evMu.Unlock()
	})
	orch.SetNodeVersion("0.6.5")
	if err := orch.StartIPC(); err != nil {
		t.Fatalf("StartIPC: %v", err)
	}
	t.Cleanup(func() { _ = orch.Close() })

	// Seed a registered workspace for L1/L2 tests.
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{
		ID:           "ws_market",
		Name:         "市场调研项目",
		RootPath:     wsDir,
		LastActiveAt: time.Now().UnixMilli(),
	})

	// Seed engine status (including sensitive fields on driver/config to verify redaction).
	orch.mu.Lock()
	binPath := "/usr/local/bin/secret-claude-bin"
	acctLabel := "owner-private@example.com"
	orch.lastEngines = []protocol.EngineStatus{
		{
			Engine:       protocol.EngineClaude,
			Installed:    true,
			LoggedIn:     true,
			BinPath:      &binPath,
			AccountLabel: &acctLabel,
			DisplayName:  "Claude Code",
			Kind:         protocol.EngineKindBuiltinCLI,
		},
	}
	orch.mu.Unlock()

	return orch, wsDir, &events, &evMu
}

func ipcRequest(t *testing.T, orch *Orchestrator, method, path string, body []byte) (int, []byte) {
	t.Helper()
	network, addr, token, ok := orch.IPCInfo()
	if !ok {
		t.Fatalf("IPC not running")
	}
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	client := &http.Client{
		Transport: &http.Transport{
			DisableKeepAlives: true,
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return dialer.DialContext(ctx, network, addr)
			},
		},
		Timeout: 10 * time.Second,
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequest(method, "http://musedesk.local"+path, reader)
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("IPC %s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, raw
}

func TestPlatformAdminAuthorizationAtomicTransferAndRevocation(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)

	agA := orch.CreateAgent("林夏", "大管家", protocol.EngineClaude, wsDir)
	agB := orch.CreateAgent("陆远", "协调官", protocol.EngineClaude, wsDir)

	// Normal agents must NOT have platform admin primer or access.
	if strings.Contains(orch.buildCapabilityPrimer(agA.ID), "musedesk_admin_") {
		t.Fatalf("non-admin primer leaked platform admin tool names")
	}
	if orch.IsAgentPlatformAdmin(agA.ID) {
		t.Fatalf("expected agA non-admin by default")
	}

	// Grant platform admin to A via explicit Web envelope path.
	rawGrant, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "env_grant", Type: "agent.setPlatformAdmin", AgentID: agA.ID,
		Body: map[string]any{"agentId": agA.ID, "enabled": true},
	})
	orch.HandleIncoming(context.Background(), rawGrant)
	if !orch.IsAgentPlatformAdmin(agA.ID) {
		t.Fatalf("expected agA to be platform admin after grant")
	}
	if !strings.Contains(orch.buildCapabilityPrimer(agA.ID), "musedesk_admin_apply_plan") {
		t.Fatalf("expected authorized admin primer to describe platform control plane")
	}
	if isAdm, err := orch.store.IsAgentPlatformAdmin(agA.ID); err != nil || !isAdm {
		t.Fatalf("expected SQLite is_platform_admin=1 for agA, got %v err=%v", isAdm, err)
	}

	// Start a pending L2 plan for A so we can verify atomic transfer cancels A's pending approval.
	dmA := "dm-" + agA.ID
	orch.mu.Lock()
	orch.activeTurns[sessionKey(dmA, agA.ID)] = &activeTurnState{
		TurnID: "turn_a", ThreadID: dmA, AgentID: agA.ID, TriggerMode: "user", HopCount: 0,
	}
	orch.mu.Unlock()

	planJSON := []byte(`{"summary":"待移交测试","createAgents":[{"name":"小陈","role":"调研员"}]}`)
	doneCh := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, res := orch.ExecuteAdminApplyPlan(context.Background(), planJSON, dmA, agA.ID)
		doneCh <- res
	}()

	// Wait for pending permission to register.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		orch.mu.Lock()
		n := len(orch.adminPendingPerms)
		orch.mu.Unlock()
		if n == 1 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}

	// Transfer platform admin to B -> A must be revoked atomically and its pending approval canceled.
	if err := orch.SetAgentPlatformAdmin(context.Background(), agB.ID, true); err != nil {
		t.Fatalf("SetAgentPlatformAdmin transfer: %v", err)
	}
	if orch.IsAgentPlatformAdmin(agA.ID) {
		t.Fatalf("expected agA revoked after atomic transfer to agB")
	}
	if !orch.IsAgentPlatformAdmin(agB.ID) {
		t.Fatalf("expected agB enabled after atomic transfer")
	}

	select {
	case res := <-doneCh:
		if res.OK || res.Status != "blocked_not_admin" {
			t.Fatalf("expected agA pending plan canceled with blocked_not_admin on transfer, got %+v", res)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for canceled pending plan on transfer")
	}

	// Verify permission.resolved(interrupted) was emitted.
	evMu.Lock()
	sawResolved := false
	for _, ev := range *events {
		if ev.Type == "agent.event" && ev.Body["kind"] == "permission.resolved" && ev.Body["decision"] == "interrupted" {
			sawResolved = true
		}
	}
	evMu.Unlock()
	if !sawResolved {
		t.Fatalf("expected permission.resolved(interrupted) event after transfer revocation")
	}

	// Revoke B -> immediate 403 on L1 & L2.
	if err := orch.SetAgentPlatformAdmin(context.Background(), agB.ID, false); err != nil {
		t.Fatalf("SetAgentPlatformAdmin revoke: %v", err)
	}
	code, res := orch.ListAdminResources(agB.ID, nil, "")
	if code != http.StatusForbidden || res.Status != "blocked_not_admin" {
		t.Fatalf("expected 403 blocked_not_admin after revoke, got code=%d res=%+v", code, res)
	}
}

func TestPlatformAdminL1InventoryBothChannelsAndRedaction(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	_, _, ipcToken, _ := orch.IPCInfo()

	normalAg := orch.CreateAgent("普通员工", "开发", protocol.EngineClaude, wsDir)
	adminAg := orch.CreateAgent("林夏", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), adminAg.ID, true)
	_ = orch.CreateGroup("现有项目群", []string{normalAg.ID, adminAg.ID}, adminAg.ID, wsDir)

	// Non-admin IPC call returns 403.
	code, raw := ipcRequest(t, orch, http.MethodGet, "/internal/admin/resources?callerAgentId="+normalAg.ID, nil)
	if code != http.StatusForbidden || !strings.Contains(string(raw), "blocked_not_admin") {
		t.Fatalf("expected non-admin IPC L1 403, got %d %s", code, string(raw))
	}

	// Authorized IPC L1 full call.
	code, raw = ipcRequest(t, orch, http.MethodGet, "/internal/admin/resources?callerAgentId="+adminAg.ID, nil)
	if code != http.StatusOK {
		t.Fatalf("expected authorized IPC L1 200, got %d %s", code, string(raw))
	}
	rawStr := string(raw)
	// Redaction checks: zero sensitive fields leaked.
	for _, forbidden := range []string{ipcToken, "secret-claude-bin", "owner-private@example.com", "node-ipc.sock", "apiKey"} {
		if forbidden != "" && strings.Contains(rawStr, forbidden) {
			t.Fatalf("L1 inventory leaked sensitive value %q: %s", forbidden, rawStr)
		}
	}

	var parsed AdminResourcesResult
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("unmarshal L1 result: %v", err)
	}
	if !parsed.OK || len(parsed.Workspaces) != 1 || parsed.Workspaces[0].WorkspaceID != "ws_market" || len(parsed.Agents) != 2 || len(parsed.Groups) != 1 || len(parsed.Skills) == 0 || len(parsed.Engines) == 0 || parsed.Node == nil {
		t.Fatalf("unexpected L1 inventory completeness: %+v", parsed)
	}

	// API callback channel with scopes + query filter must match identically.
	apiOut, err := orch.apiAdminListResources("dm-"+adminAg.ID, adminAg.ID)(context.Background(), []string{"agents", "skills"}, "weekly-report")
	if err != nil {
		t.Fatalf("apiAdminListResources: %v", err)
	}
	var apiParsed AdminResourcesResult
	if err := json.Unmarshal([]byte(apiOut), &apiParsed); err != nil {
		t.Fatalf("unmarshal API L1 result: %v", err)
	}
	if !apiParsed.OK || len(apiParsed.Groups) != 0 || apiParsed.Node != nil || len(apiParsed.Skills) == 0 {
		t.Fatalf("unexpected scoped/filtered API L1 result: %+v", apiParsed)
	}
}

func TestPlatformAdminL2BatchCreate3AgentsAndWorkflowGroup(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)

	existingLead := orch.CreateAgent("MuseDesk 负责人", "架构师", protocol.EngineClaude, wsDir)
	secretary := orch.CreateAgent("林夏", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	// Register active direct user turn (hopCount=0).
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
		TurnID: "turn_batch_1", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "user", HopCount: 0,
	}
	orch.mu.Unlock()

	plan := map[string]any{
		"summary": "为市场调研项目新建 3 位专职员工并组建 3 步自动化项目群",
		"createAgents": []map[string]any{
			{
				"clientRef":      "ref_researcher",
				"name":           "苏澄",
				"role":           "竞品研究员",
				"workspaceId":    "ws_market",
				"permissionMode": "readonly",
				"profile": map[string]any{
					"summary":      "擅长竞品拆解与行业数据整理",
					"instructions": "先核实信源再输出结论",
					"skillRefs":    []map[string]any{{"id": "market-research", "source": "official"}},
					"grad":         2,
				},
			},
			{
				"clientRef":      "ref_analyst",
				"name":           "周野",
				"role":           "数据分析师",
				"workspaceId":    "ws_market",
				"permissionMode": "ask",
				"profile": map[string]any{
					"summary":   "擅长表格分析与趋势拆解",
					"skillRefs": []map[string]any{{"id": "spreadsheet-insights", "source": "official"}},
					"grad":      4,
				},
			},
			{
				"clientRef":      "ref_editor",
				"name":           "沈清",
				"role":           "质量主编",
				"workspaceId":    "ws_market",
				"permissionMode": "auto",
			},
		},
		"createGroups": []map[string]any{
			{
				"name":        "市场调研推进组",
				"workspaceId": "ws_market",
				"memberRefs":  []string{"ref_researcher", "ref_analyst", existingLead.ID},
				"leadRef":     existingLead.ID,
				"workflow": map[string]any{
					"gateMode": "checkpoint",
					"goal":     "完成 Q1 竞品矩阵与定价建议报告",
					"steps": []map[string]any{
						{"title": "行业竞品收集", "agentRef": "ref_researcher"},
						{"title": "数据拆解与对比", "agentRef": "ref_analyst"},
						{"title": "终稿质检把关", "agentRef": existingLead.ID, "isReviewStep": true, "rejectTargetStepIndex": 0},
					},
				},
			},
		},
	}
	rawPlan, _ := json.Marshal(plan)

	resCh := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, res := orch.ExecuteAdminApplyPlan(context.Background(), rawPlan, secThread, secretary.ID)
		resCh <- res
	}()

	// Wait for single permission.requested event.
	var reqID string
	var preview *protocol.AdminPlanPreview
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && reqID == "" {
		evMu.Lock()
		for _, ev := range *events {
			if ev.Type == "agent.event" && ev.Body["kind"] == "permission.requested" && ev.Body["permissionKind"] == "platform_admin_plan" {
				reqID, _ = ev.Body["requestId"].(string)
				if p, ok := ev.Body["adminPlanPreview"].(*protocol.AdminPlanPreview); ok {
					preview = p
				}
			}
		}
		evMu.Unlock()
		if reqID == "" {
			time.Sleep(15 * time.Millisecond)
		}
	}
	if reqID == "" || preview == nil {
		t.Fatalf("expected single platform_admin_plan permission.requested with preview")
	}
	if len(preview.CreateAgents) != 3 || len(preview.CreateGroups) != 1 || !preview.CreateGroups[0].HasWorkflow || len(preview.CreateGroups[0].Steps) != 3 {
		t.Fatalf("unexpected adminPlanPreview: %+v", preview)
	}
	// Preview must NEVER contain raw host absolute workspace path.
	previewBytes, _ := json.Marshal(preview)
	if strings.Contains(string(previewBytes), wsDir) {
		t.Fatalf("adminPlanPreview leaked absolute host path %q: %s", wsDir, string(previewBytes))
	}

	// Verify host.state exposes activeAdminPermissions while suspended.
	orch.handleSync(context.Background())
	evMu.Lock()
	sawActivePerm := false
	for _, ev := range *events {
		if ev.Type == "host.state" {
			if list, ok := ev.Body["activeAdminPermissions"].([]ActiveAdminPermissionSnapshot); ok && len(list) == 1 && list[0].RequestID == reqID {
				sawActivePerm = true
			}
		}
	}
	evMu.Unlock()
	if !sawActivePerm {
		t.Fatalf("expected host.state to include activeAdminPermissions while pending")
	}

	// Approve the plan!
	if err := orch.AnswerPermission(context.Background(), reqID, true); err != nil {
		t.Fatalf("AnswerPermission: %v", err)
	}

	var res AdminApplyPlanResult
	select {
	case res = <-resCh:
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for approved batch execution")
	}
	if !res.OK || res.Status != "applied" || len(res.CreatedAgents) != 3 || len(res.CreatedGroups) != 1 {
		t.Fatalf("unexpected apply result: %+v", res)
	}

	// Verify exact permission modes preserved (no silent escalation to auto) & workflow goal preserved.
	orch.mu.Lock()
	r1 := orch.agents[res.CreatedAgents[0].AgentID]
	r2 := orch.agents[res.CreatedAgents[1].AgentID]
	grp := orch.threads[res.CreatedGroups[0].ThreadID]
	pendingLeft := len(orch.adminPendingPerms)
	turnReceipts := append([]protocol.AdminReceipt(nil), orch.activeTurns[sessionKey(secThread, secretary.ID)].AdminReceipts...)
	orch.mu.Unlock()

	if pendingLeft != 0 {
		t.Fatalf("expected 0 pending admin perms after approval, got %d", pendingLeft)
	}
	if r1 == nil || r1.PermissionMode != protocol.PermissionReadOnly || r2 == nil || r2.PermissionMode != protocol.PermissionAsk {
		t.Fatalf("permission modes were not preserved: r1=%+v r2=%+v", r1, r2)
	}
	if grp == nil || grp.Workflow == nil || grp.Workflow.Goal != "完成 Q1 竞品矩阵与定价建议报告" || len(grp.Workflow.Steps) != 3 {
		t.Fatalf("automated group workflow not preserved: %+v", grp)
	}
	if grp.Workflow.Steps[0].AgentID != r1.ID || grp.Workflow.Steps[1].AgentID != r2.ID || grp.Workflow.Steps[2].AgentID != existingLead.ID {
		t.Fatalf("workflow steps not mapped to real agent IDs: %+v", grp.Workflow.Steps)
	}
	if len(turnReceipts) != 1 || turnReceipts[0].Status != "applied" {
		t.Fatalf("expected 1 admin receipt recorded on active turn, got %+v", turnReceipts)
	}

	// Verify source: "platform_admin" on agent.created & group.created, plus admin.receipt & permission.resolved.
	evMu.Lock()
	createdAgentSrcCount := 0
	createdGroupSrcCount := 0
	sawReceiptEvent := false
	sawApprovedEvent := false
	for _, ev := range *events {
		if ev.Type == "agent.created" && ev.Body["source"] == "platform_admin" {
			createdAgentSrcCount++
		}
		if ev.Type == "group.created" && ev.Body["source"] == "platform_admin" {
			createdGroupSrcCount++
		}
		if ev.Type == "agent.event" && ev.Body["kind"] == "admin.receipt" {
			sawReceiptEvent = true
		}
		if ev.Type == "agent.event" && ev.Body["kind"] == "permission.resolved" && ev.Body["decision"] == "approved" {
			sawApprovedEvent = true
		}
	}
	evMu.Unlock()
	if createdAgentSrcCount != 3 || createdGroupSrcCount != 1 || !sawReceiptEvent || !sawApprovedEvent {
		t.Fatalf("missing expected events: agentSrc=%d groupSrc=%d receipt=%v approved=%v", createdAgentSrcCount, createdGroupSrcCount, sawReceiptEvent, sawApprovedEvent)
	}

	// Persist message with empty text + AdminReceipts and verify survival across SQLite reload.
	orch.appendMessage(secThread, MessageRecord{
		From:          secretary.ID,
		Engine:        protocol.EngineClaude,
		Text:          "",
		AdminReceipts: turnReceipts,
		TS:            time.Now().UnixMilli(),
	})
	_, _, reloadedMsgs, err := orch.store.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll: %v", err)
	}
	foundPersisted := false
	for _, m := range reloadedMsgs[secThread] {
		if strings.Contains(m.AdminReceiptsJSON, res.CreatedGroups[0].ThreadID) {
			foundPersisted = true
		}
	}
	if !foundPersisted {
		t.Fatalf("AdminReceipts did not persist in SQLite messages.admin_receipts_json")
	}

	// Test InterruptThread cleanly releases a pending approval without creating anything.
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
		TurnID: "turn_batch_2", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "user", HopCount: 0,
	}
	orch.mu.Unlock()
	intCh := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), []byte(`{"summary":"将被中断","createAgents":[{"name":"临时工","role":"测试"}]}`), secThread, secretary.ID)
		intCh <- r
	}()
	deadline = time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		orch.mu.Lock()
		n := len(orch.adminPendingPerms)
		orch.mu.Unlock()
		if n == 1 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	orch.InterruptThread(context.Background(), secThread)
	select {
	case r := <-intCh:
		if r.OK || r.Status != "rejected_by_user" {
			t.Fatalf("expected interrupted plan rejected cleanly, got %+v", r)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("InterruptThread failed to unblock pending admin approval")
	}
}

func TestPlatformAdminFiveSecurityGuardrailsAndImmutableAudit(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)

	secretary := orch.CreateAgent("林夏", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	setUserTurn := func() {
		orch.mu.Lock()
		orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
			TurnID: "turn_sec", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "user", HopCount: 0,
		}
		orch.mu.Unlock()
	}
	setUserTurn()

	// Red Line 1: Cross-account tenant boundary keys (top-level and nested).
	for _, payload := range []string{
		`{"summary":"cross","userId":"u_other","createAgents":[{"name":"A","role":"R"}]}`,
		`{"summary":"cross","hostId":"h_other","createAgents":[{"name":"A","role":"R"}]}`,
		`{"summary":"cross","createAgents":[{"name":"A","role":"R","account_id":"acc_2"}]}`,
		`{"summary":"cross","createGroups":[{"name":"G","tenantId":"t_2","memberRefs":["a","b"]}]}`,
	} {
		code, res := orch.ExecuteAdminApplyPlan(context.Background(), []byte(payload), secThread, secretary.ID)
		if code != http.StatusBadRequest || res.Status != "blocked_tenant_boundary" {
			t.Fatalf("expected blocked_tenant_boundary for %s, got code=%d res=%+v", payload, code, res)
		}
	}

	// Red Line 2: Path security guard (sensitive dirs, filesystem root, dataDir, other user home, UNC, ADS, symlink).
	symlinkDir := filepath.Join(wsDir, "link_to_data")
	_ = os.Symlink(orch.dataDir, symlinkDir)
	gitDir := filepath.Join(wsDir, ".git")
	_ = os.MkdirAll(gitDir, 0o755)
	fakeSSH := filepath.Join(wsDir, ".ssh")
	_ = os.MkdirAll(fakeSSH, 0o755)

	otherUserHome := "/Users/otheruser_blocked"
	if runtime.GOOS == "linux" {
		otherUserHome = "/home/otheruser_blocked"
	} else if runtime.GOOS == "windows" {
		otherUserHome = `C:\Users\otheruser_blocked`
	}

	unsafePaths := []string{
		"/",
		orch.dataDir,
		gitDir,
		fakeSSH,
		symlinkDir,
		otherUserHome,
		`\\evilserver\share\dir`,
		`C:\work\folder:Zone.Identifier`,
		filepath.Join(wsDir, "CON"),
		filepath.Join(wsDir, "engines.json"),
		"relative/path/not/abs",
	}
	for _, p := range unsafePaths {
		raw, _ := json.Marshal(map[string]any{
			"summary": "unsafe path check",
			"createAgents": []map[string]any{
				{"name": "探路者", "role": "测试", "workspacePath": p},
			},
		})
		code, res := orch.ExecuteAdminApplyPlan(context.Background(), raw, secThread, secretary.ID)
		if code != http.StatusBadRequest || res.Status != "blocked_unsafe_path" {
			t.Fatalf("expected blocked_unsafe_path for %q, got code=%d res=%+v", p, code, res)
		}
	}

	// Red Line 3A: Privilege escalation (isPlatformAdmin: true or illegal permissionMode).
	for _, payload := range []string{
		`{"summary":"esc","createAgents":[{"name":"A","role":"R","isPlatformAdmin":true}]}`,
		`{"summary":"esc","is_platform_admin":true,"createAgents":[{"name":"A","role":"R"}]}`,
		`{"summary":"esc","createAgents":[{"name":"A","role":"R","permissionMode":"full_access"}]}`,
	} {
		code, res := orch.ExecuteAdminApplyPlan(context.Background(), []byte(payload), secThread, secretary.ID)
		if code != http.StatusForbidden || res.Status != "blocked_privilege_escalation" {
			t.Fatalf("expected blocked_privilege_escalation for %s, got code=%d res=%+v", payload, code, res)
		}
	}

	// Red Line 3B: No active turn blocked; relayed/non-user active turns route to immutable draft_plans
	// (zero direct execution, zero 10-min synchronous permission.requested blocking).
	orch.mu.Lock()
	delete(orch.activeTurns, sessionKey(secThread, secretary.ID))
	orch.mu.Unlock()
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), []byte(`{"summary":"no-turn","createAgents":[{"name":"A","role":"R"}]}`), secThread, secretary.ID); code != http.StatusForbidden || res.Status != "blocked_relayed_turn" {
		t.Fatalf("expected blocked_relayed_turn for nil activeTurn, got code=%d res=%+v", code, res)
	}
	for _, meta := range []*activeTurnState{
		{TurnID: "t1", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "notify", HopCount: 1},
		{TurnID: "t2", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "handoff", HopCount: 1},
		{TurnID: "t3", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "user", HopCount: 1},
		{TurnID: "t4", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "user", HopCount: 0, GroupRelayHop: 1},
	} {
		orch.mu.Lock()
		orch.activeTurns[sessionKey(secThread, secretary.ID)] = meta
		orch.mu.Unlock()
		code, res := orch.ExecuteAdminApplyPlan(context.Background(), []byte(`{"summary":"relay","createAgents":[{"name":"A","role":"R"}]}`), secThread, secretary.ID)
		if code != http.StatusOK || !res.OK || res.Status != "draft_created" || res.DraftID == "" || res.PayloadHash == "" {
			t.Fatalf("expected draft_created for non-user turn meta=%+v, got code=%d res=%+v", meta, code, res)
		}
	}

	// Verify NONE of Red Lines 1-3 ever triggered an approval card!
	evMu.Lock()
	for _, ev := range *events {
		if ev.Type == "agent.event" && ev.Body["kind"] == "permission.requested" {
			t.Fatalf("fail-closed violation: guardrail-blocked plan still emitted permission.requested")
		}
	}
	evMu.Unlock()

	// Red Line 4: Plan count limit (>AdminMaxCreateAgents agents or >AdminMaxCreateGroups groups) & per-turn rate limit (max 2 prompts, max 1 applied).
	setUserTurn()
	tooManyAgents := make([]map[string]any, AdminMaxCreateAgents+1)
	for i := range tooManyAgents {
		tooManyAgents[i] = map[string]any{"name": "员工", "role": "岗位"}
	}
	rawTooMany, _ := json.Marshal(map[string]any{"summary": "too many", "createAgents": tooManyAgents})
	code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawTooMany, secThread, secretary.ID)
	if code != http.StatusBadRequest || res.Status != "blocked_plan_limit" {
		t.Fatalf("expected blocked_plan_limit for %d agents, got %d %+v", AdminMaxCreateAgents+1, code, res)
	}

	// Decline twice in the same turn -> 3rd attempt must hit 429 blocked_rate_limit.
	validSingle := []byte(`{"summary":"限流测试","createAgents":[{"name":"小王","role":"运营"}]}`)
	for attempt := 0; attempt < 2; attempt++ {
		ch := make(chan AdminApplyPlanResult, 1)
		go func() {
			_, r := orch.ExecuteAdminApplyPlan(context.Background(), validSingle, secThread, secretary.ID)
			ch <- r
		}()
		var reqID string
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) && reqID == "" {
			orch.mu.Lock()
			for k := range orch.adminPendingPerms {
				reqID = k
			}
			orch.mu.Unlock()
			if reqID == "" {
				time.Sleep(10 * time.Millisecond)
			}
		}
		if reqID == "" {
			t.Fatalf("attempt %d: no pending approval", attempt)
		}
		_ = orch.AnswerPermission(context.Background(), reqID, false)
		r := <-ch
		if r.Status != "rejected_by_user" {
			t.Fatalf("attempt %d: expected rejected_by_user, got %+v", attempt, r)
		}
	}
	code, res = orch.ExecuteAdminApplyPlan(context.Background(), validSingle, secThread, secretary.ID)
	if code != http.StatusTooManyRequests || res.Status != "blocked_rate_limit" {
		t.Fatalf("expected 429 blocked_rate_limit on 3rd prompt in same turn, got %d %+v", code, res)
	}

	// Red Line 5: Immutable audit log survives ClearThread and DeleteAgent.
	beforeLogs, err := orch.store.ListPlatformAdminAuditLogs(200)
	if err != nil || len(beforeLogs) < 10 {
		t.Fatalf("expected >=10 immutable audit logs recorded, got len=%d err=%v", len(beforeLogs), err)
	}
	if err := orch.ClearThread(context.Background(), secThread); err != nil {
		t.Fatalf("ClearThread: %v", err)
	}
	if err := orch.DeleteAgent(context.Background(), secretary.ID); err != nil {
		t.Fatalf("DeleteAgent: %v", err)
	}
	afterLogs, err := orch.store.ListPlatformAdminAuditLogs(200)
	if err != nil || len(afterLogs) != len(beforeLogs) {
		t.Fatalf("immutable audit logs changed after ClearThread/DeleteAgent: before=%d after=%d err=%v", len(beforeLogs), len(afterLogs), err)
	}
}

func TestPlatformAdminCR03G1_1_LiveTurnReceiptSurvivesConcurrentSync(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("林夏", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	// Seed BOTH activeTurns (keyed by sessionKey) and liveTurns (keyed by threadID, matching real turns).
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
		TurnID: "turn_live_sync", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "user", HopCount: 0,
	}
	orch.liveTurns[secThread] = &liveTurnSnapshot{
		ThreadID:  secThread,
		AgentID:   secretary.ID,
		Engine:    protocol.EngineClaude,
		Text:      "正在为你组建团队…",
		StartedAt: time.Now().UnixMilli(),
	}
	orch.mu.Unlock()

	rawPlan := []byte(`{"summary":"并发同步验证","createAgents":[{"name":"并发员工","role":"研究员","workspaceId":"ws_market"}]}`)
	doneCh := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), rawPlan, secThread, secretary.ID)
		doneCh <- r
	}()

	var reqID string
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && reqID == "" {
		orch.mu.Lock()
		for k := range orch.adminPendingPerms {
			reqID = k
		}
		orch.mu.Unlock()
		if reqID == "" {
			time.Sleep(10 * time.Millisecond)
		}
	}
	if reqID == "" {
		t.Fatalf("expected pending admin approval")
	}

	// Hammer handleSync concurrently while approval executes and appends AdminReceipts to liveTurns.
	stopSync := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			select {
			case <-stopSync:
				return
			default:
				orch.handleSync(context.Background())
				time.Sleep(2 * time.Millisecond)
			}
		}
	}()

	if err := orch.AnswerPermission(context.Background(), reqID, true); err != nil {
		t.Fatalf("AnswerPermission: %v", err)
	}
	res := <-doneCh
	if !res.OK || len(res.CreatedAgents) != 1 {
		t.Fatalf("expected approved plan result, got %+v", res)
	}

	// Trigger a final handleSync after apply finishes so host.state definitely includes the receipt.
	orch.handleSyncNow(context.Background())
	close(stopSync)
	wg.Wait()

	// Marshal all emitted host.state envelopes and verify activeTurns carries the AdminReceipt.
	foundInHostState := false
	evMu.Lock()
	for _, ev := range *events {
		if ev.Type != "host.state" {
			continue
		}
		b, err := json.Marshal(ev.Body)
		if err != nil {
			t.Fatalf("marshal host.state: %v", err)
		}
		var state struct {
			ActiveTurns []struct {
				ThreadID      string                  `json:"threadId"`
				AdminReceipts []protocol.AdminReceipt `json:"adminReceipts"`
			} `json:"activeTurns"`
		}
		if err := json.Unmarshal(b, &state); err != nil {
			t.Fatalf("unmarshal host.state: %v", err)
		}
		for _, at := range state.ActiveTurns {
			if at.ThreadID == secThread && len(at.AdminReceipts) > 0 && at.AdminReceipts[0].AuditID == res.AuditID {
				foundInHostState = true
				break
			}
		}
	}
	evMu.Unlock()
	if !foundInHostState {
		t.Fatalf("expected host.state activeTurns[%s].adminReceipts to contain receipt auditId=%s", secThread, res.AuditID)
	}
}

func TestPlatformAdminCR03G1_2_RevokeAndTransferEmitExplicitFalseJSON(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)
	agA := orch.CreateAgent("秘书甲", "总管", protocol.EngineClaude, wsDir)
	agB := orch.CreateAgent("秘书乙", "总管", protocol.EngineClaude, wsDir)

	if err := orch.SetAgentPlatformAdmin(context.Background(), agA.ID, true); err != nil {
		t.Fatalf("grant A: %v", err)
	}

	// Clear recorded events before transfer A -> B.
	evMu.Lock()
	*events = nil
	evMu.Unlock()

	if err := orch.SetAgentPlatformAdmin(context.Background(), agB.ID, true); err != nil {
		t.Fatalf("transfer A -> B: %v", err)
	}

	checkAgentUpdatedField := func(targetID string, want bool) {
		t.Helper()
		evMu.Lock()
		defer evMu.Unlock()
		for _, ev := range *events {
			if ev.Type != "agent.updated" || ev.AgentID != targetID {
				continue
			}
			b, err := json.Marshal(ev.Body)
			if err != nil {
				t.Fatalf("marshal agent.updated: %v", err)
			}
			var decoded map[string]any
			if err := json.Unmarshal(b, &decoded); err != nil {
				t.Fatalf("unmarshal agent.updated: %v", err)
			}
			agMap, ok := decoded["agent"].(map[string]any)
			if !ok {
				t.Fatalf("missing agent object in agent.updated: %s", string(b))
			}
			rawFlag, exists := agMap["isPlatformAdmin"]
			if !exists {
				t.Fatalf("agent.updated for %s omitted isPlatformAdmin field (expected explicit %v): %s", targetID, want, string(b))
			}
			flag, ok := rawFlag.(bool)
			if !ok || flag != want {
				t.Fatalf("agent.updated for %s had isPlatformAdmin=%v, want %v", targetID, rawFlag, want)
			}
			return
		}
		t.Fatalf("did not observe agent.updated event for %s", targetID)
	}

	checkAgentUpdatedField(agA.ID, false)
	checkAgentUpdatedField(agB.ID, true)

	// Clear events and revoke B.
	evMu.Lock()
	*events = nil
	evMu.Unlock()

	if err := orch.SetAgentPlatformAdmin(context.Background(), agB.ID, false); err != nil {
		t.Fatalf("revoke B: %v", err)
	}
	checkAgentUpdatedField(agB.ID, false)
}

func TestPlatformAdminCR03G1_3_BlocksMusedeskHomeAndAllowsGeneral(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("林夏", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
		TurnID: "turn_home_guard", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "user", HopCount: 0,
	}
	orch.mu.Unlock()

	musedeskHome := filepath.Dir(orch.dataDir)
	internalSub := filepath.Join(musedeskHome, "tmp")
	_ = os.MkdirAll(internalSub, 0o700)
	symlinkToHome := filepath.Join(wsDir, "link_to_musedesk_home")
	_ = os.Symlink(musedeskHome, symlinkToHome)

	for _, blockedPath := range []string{musedeskHome, internalSub, symlinkToHome} {
		raw, _ := json.Marshal(map[string]any{
			"summary": "try bind musedesk home",
			"createAgents": []map[string]any{
				{"name": "越权探针", "role": "测试", "workspacePath": blockedPath},
			},
		})
		code, res := orch.ExecuteAdminApplyPlan(context.Background(), raw, secThread, secretary.ID)
		if code != http.StatusBadRequest || res.Status != "blocked_unsafe_path" {
			t.Fatalf("expected blocked_unsafe_path for %q, got code=%d res=%+v", blockedPath, code, res)
		}
	}

	// Verify ZERO permission.requested events were emitted for any blocked path.
	evMu.Lock()
	for _, ev := range *events {
		if ev.Type == "agent.event" && ev.Body["kind"] == "permission.requested" {
			t.Fatalf("blocked musedesk home path must never emit permission.requested")
		}
	}
	evMu.Unlock()

	// Verify workspaceId: "__general__" passes cleanly for a general-space secretary and creates the employee in general workspace.
	genDir := orch.generalWorkspacePath()
	_ = os.MkdirAll(genDir, 0o755)
	genSecretary := orch.CreateAgent("通用秘书", "平台秘书", protocol.EngineClaude, genDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), genSecretary.ID, true)
	genSecThread := "dm-" + genSecretary.ID
	orch.mu.Lock()
	orch.activeTurns[sessionKey(genSecThread, genSecretary.ID)] = &activeTurnState{
		TurnID: "turn_gen_ok", ThreadID: genSecThread, AgentID: genSecretary.ID, TriggerMode: "user", HopCount: 0,
	}
	orch.mu.Unlock()

	rawGeneral := []byte(`{"summary":"通用空间建员工","createAgents":[{"name":"通用专员","role":"助理","workspaceId":"__general__"}]}`)
	doneCh := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), rawGeneral, genSecThread, genSecretary.ID)
		doneCh <- r
	}()
	var reqID string
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && reqID == "" {
		orch.mu.Lock()
		for k := range orch.adminPendingPerms {
			reqID = k
		}
		orch.mu.Unlock()
		if reqID == "" {
			time.Sleep(10 * time.Millisecond)
		}
	}
	if reqID == "" {
		t.Fatalf("expected approval card for workspaceId=__general__")
	}
	if err := orch.AnswerPermission(context.Background(), reqID, true); err != nil {
		t.Fatalf("AnswerPermission: %v", err)
	}
	res := <-doneCh
	if !res.OK || res.Status != "applied" || len(res.CreatedAgents) != 1 {
		t.Fatalf("expected workspaceId=__general__ plan to succeed, got %+v", res)
	}
}

func TestPlatformAdminCR03G1_4_VaultMergePreservesLocalPlatformAdmin(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("林夏", "平台秘书", protocol.EngineClaude, wsDir)
	if err := orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true); err != nil {
		t.Fatalf("grant: %v", err)
	}
	// Also seed a trusted relay target on the secretary.
	orch.mu.Lock()
	orch.agents[secretary.ID].TrustedRelayTargets = []string{"g_partner"}
	orch.persistAgentLocked(orch.agents[secretary.ID])
	orch.mu.Unlock()

	payload := &syncvault.VaultPayload{
		Agents: []syncvault.SyncedAgent{
			{
				ID:             secretary.ID,
				Name:           "林夏（同步更新）",
				Role:           "平台秘书",
				Engine:         string(protocol.EngineClaude),
				WorkspacePath:  wsDir,
				PermissionMode: "auto",
			},
		},
	}
	if _, err := orch.ImportVaultPayload(context.Background(), payload); err != nil {
		t.Fatalf("ImportVaultPayload: %v", err)
	}

	if !orch.IsAgentPlatformAdmin(secretary.ID) {
		t.Fatalf("Vault merge must preserve local isPlatformAdmin=true")
	}
	rows, _, _, err := orch.store.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll: %v", err)
	}
	for _, r := range rows {
		if r.ID == secretary.ID {
			if !r.IsPlatformAdmin {
				t.Fatalf("SQLite row lost is_platform_admin after Vault merge")
			}
			if !strings.Contains(r.TrustedRelayTargetsJSON, "g_partner") {
				t.Fatalf("SQLite row lost trusted_relay_targets_json after Vault merge: %q", r.TrustedRelayTargetsJSON)
			}
			return
		}
	}
	t.Fatalf("secretary row missing after Vault merge")
}

func TestPlatformAdminCR03G1_5_EngineInventoryKindReadyAndDeterministicFallback(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("林夏", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)

	// Register an unprobed custom API driver and an unprobed plugin CLI driver while lastEngines only has claude.
	apiCfg := config.CustomEngineConfig{
		ID:          "deepseek-unprobed",
		DisplayName: "DeepSeek API",
		Kind:        protocol.EngineKindAPIOpenAI,
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-chat",
	}
	pluginCfg := config.CustomEngineConfig{
		ID:          "kimi-unprobed",
		DisplayName: "Kimi CLI",
		Kind:        protocol.EngineKindPluginCLI,
		Command:     "kimi",
		Args:        []string{"--print", "{{prompt}}"},
	}
	orch.mu.Lock()
	orch.drivers[protocol.EngineID(apiCfg.ID)] = driver.NewAPIEngineDriver(apiCfg)
	orch.drivers[protocol.EngineID(pluginCfg.ID)] = driver.NewPluginCLIDriver(pluginCfg, filepath.Join(filepath.Dir(orch.dataDir), "tmp"))
	orch.customOrder = []protocol.EngineID{protocol.EngineID(apiCfg.ID), protocol.EngineID(pluginCfg.ID)}
	orch.mu.Unlock()

	code, res := orch.ListAdminResources(secretary.ID, []string{"engines"}, "")
	if code != http.StatusOK || !res.OK {
		t.Fatalf("ListAdminResources engines: code=%d res=%+v", code, res)
	}
	byID := map[protocol.EngineID]AdminEngineItem{}
	for _, item := range res.Engines {
		byID[item.EngineID] = item
	}
	if got := byID[protocol.EngineID(apiCfg.ID)]; got.Kind != protocol.EngineKindAPIOpenAI || got.Ready {
		t.Fatalf("unprobed API engine must report kind=api_openai ready=false, got %+v", got)
	}
	if got := byID[protocol.EngineID(pluginCfg.ID)]; got.Kind != protocol.EngineKindPluginCLI || got.Ready {
		t.Fatalf("unprobed plugin CLI engine must report kind=plugin_cli ready=false, got %+v", got)
	}

	// Verify deterministic fallback when no builtin engine is registered and lastEngines is empty.
	orch.mu.Lock()
	delete(orch.drivers, protocol.EngineClaude)
	orch.lastEngines = nil
	order1 := orch.deterministicDriverOrderLocked()
	order2 := orch.deterministicDriverOrderLocked()
	orch.mu.Unlock()
	if len(order1) != 2 || order1[0] != protocol.EngineID(apiCfg.ID) || order1[1] != protocol.EngineID(pluginCfg.ID) {
		t.Fatalf("expected deterministic customOrder [deepseek-unprobed kimi-unprobed], got %v", order1)
	}
	if order1[0] != order2[0] || order1[1] != order2[1] {
		t.Fatalf("non-deterministic driver order: %v vs %v", order1, order2)
	}
}
