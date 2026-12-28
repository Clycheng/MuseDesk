package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func waitPendingAdminPermReqID(t *testing.T, orch *Orchestrator, doneCh <-chan AdminApplyPlanResult) string {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case early := <-doneCh:
			t.Fatalf("ExecuteAdminApplyPlan returned early without approval card: %+v", early)
		default:
		}
		orch.mu.Lock()
		for k := range orch.adminPendingPerms {
			orch.mu.Unlock()
			return k
		}
		orch.mu.Unlock()
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for pending admin approval request")
	return ""
}

func seedUserAdminTurn(orch *Orchestrator, threadID, agentID, turnID string) {
	orch.mu.Lock()
	orch.activeTurns[sessionKey(threadID, agentID)] = &activeTurnState{
		TurnID:      turnID,
		ThreadID:    threadID,
		AgentID:     agentID,
		TriggerMode: "user",
		HopCount:    0,
	}
	orch.mu.Unlock()
}

func TestPlatformAdminOptionB_FreeDeleteWithin30mAndAudit(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	baseNow := time.Now()
	orch.setAdminNowFuncForTest(func() time.Time { return baseNow.Add(15 * time.Minute) })
	t.Cleanup(func() { orch.setAdminNowFuncForTest(nil) })

	tempAg := orch.CreateAgent("临时员工", "分析师", protocol.EngineClaude, wsDir)
	tempAg2 := orch.CreateAgent("临时员工2", "策划", protocol.EngineClaude, wsDir)
	tempGrp := orch.CreateGroup("临时测试群", []string{tempAg.ID, tempAg2.ID}, tempAg.ID, wsDir)
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_free_del")

	raw, _ := json.Marshal(map[string]any{
		"summary":        "清理 30 分钟内误建的临时员工和群",
		"deleteAgentIds": []string{tempAg.ID},
		"deleteGroupIds": []string{tempGrp.ID},
	})
	code, res := orch.ExecuteAdminApplyPlan(context.Background(), raw, secThread, secretary.ID)
	if code != http.StatusOK || !res.OK || res.Status != "applied" || !res.FreeDelete {
		t.Fatalf("expected free delete applied, got code=%d res=%+v", code, res)
	}
	if len(res.DeletedAgents) != 1 || res.DeletedAgents[0].ID != tempAg.ID {
		t.Fatalf("expected deleted agent %s, got %+v", tempAg.ID, res.DeletedAgents)
	}
	if len(res.DeletedGroups) != 1 || res.DeletedGroups[0].ID != tempGrp.ID {
		t.Fatalf("expected deleted group %s, got %+v", tempGrp.ID, res.DeletedGroups)
	}

	evMu.Lock()
	for _, ev := range *events {
		if ev.Type == "agent.event" && ev.Body["kind"] == "permission.requested" {
			evMu.Unlock()
			t.Fatalf("free delete within 30m must not emit permission.requested")
		}
	}
	evMu.Unlock()

	orch.mu.Lock()
	_, agExists := orch.agents[tempAg.ID]
	_, grpExists := orch.threads[tempGrp.ID]
	orch.mu.Unlock()
	if agExists || grpExists {
		t.Fatalf("expected agent and group deleted: agExists=%v grpExists=%v", agExists, grpExists)
	}

	logs, err := orch.store.ListPlatformAdminAuditLogs(20)
	if err != nil || len(logs) == 0 {
		t.Fatalf("expected audit log persisted, err=%v len=%d", err, len(logs))
	}
	foundFreeAudit := false
	for _, l := range logs {
		if l.Decision == "free_deleted" && strings.Contains(l.ResultSummaryJSON, `"freeDelete":true`) {
			foundFreeAudit = true
			break
		}
	}
	if !foundFreeAudit {
		t.Fatalf("expected free_deleted audit log entry, got %+v", logs)
	}
}

func TestPlatformAdminOptionB_Over30mRequiresApprovalCardAndPreviewCounts(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	oldAg := orch.CreateAgent("老员工", "文案", protocol.EngineClaude, wsDir)
	oldAg2 := orch.CreateAgent("老员工2", "编辑", protocol.EngineClaude, wsDir)
	oldGrp := orch.CreateGroup("老项目群", []string{oldAg.ID, oldAg2.ID}, oldAg.ID, wsDir)
	_ = orch.store.AppendMessage(storage.MessageRow{ThreadID: oldGrp.ID, From: "user", Text: "secret-message-body-never-in-audit", TS: time.Now().UnixMilli()})
	_, _ = orch.store.UpsertMemoryItem(storage.MemoryItem{
		ID: "mem_old_1", ThreadID: oldGrp.ID, WorkspaceID: "ws_market", Slot: "fact", Status: "active", Content: "pinned fact", CreatedAt: time.Now().UnixMilli(), UpdatedAt: time.Now().UnixMilli(),
	})

	// Advance authoritative server clock beyond 30m window.
	orch.setAdminNowFuncForTest(func() time.Time { return time.Now().Add(45 * time.Minute) })
	t.Cleanup(func() { orch.setAdminNowFuncForTest(nil) })
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_over30m_del")

	raw, _ := json.Marshal(map[string]any{
		"summary":        "清理超过 30 分钟的老员工与老项目群",
		"deleteAgentIds": []string{oldAg.ID},
		"deleteGroupIds": []string{oldGrp.ID},
	})
	doneCh := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), raw, secThread, secretary.ID)
		doneCh <- r
	}()

	reqID := waitPendingAdminPermReqID(t, orch, doneCh)

	// Zero deletion before owner clicks approve.
	orch.mu.Lock()
	_, agStill := orch.agents[oldAg.ID]
	_, grpStill := orch.threads[oldGrp.ID]
	orch.mu.Unlock()
	if !agStill || !grpStill {
		t.Fatalf("entities must not be deleted before approval: ag=%v grp=%v", agStill, grpStill)
	}

	// Verify approval card preview contains deleteAgents & deleteGroups with message/memory counts.
	// Wait briefly because adminPendingPerms is registered right before sendEnv emits permission.requested.
	var previewRaw []byte
	evDeadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(evDeadline) {
		evMu.Lock()
		for _, ev := range *events {
			if ev.Type == "agent.event" && ev.Body["kind"] == "permission.requested" {
				previewRaw, _ = json.Marshal(ev.Body["adminPlanPreview"])
			}
		}
		evMu.Unlock()
		if len(previewRaw) > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	previewStr := string(previewRaw)
	if !strings.Contains(previewStr, `"deleteAgents"`) || !strings.Contains(previewStr, `"deleteGroups"`) || !strings.Contains(previewStr, `"messageCount":1`) || !strings.Contains(previewStr, `"memoryCount":1`) {
		t.Fatalf("expected delete preview with counts in approval card, got %s", previewStr)
	}

	if err := orch.AnswerPermission(context.Background(), reqID, true); err != nil {
		t.Fatalf("AnswerPermission: %v", err)
	}
	res := <-doneCh
	if !res.OK || res.Status != "applied" || res.FreeDelete {
		t.Fatalf("expected approved delete applied (FreeDelete=false), got %+v", res)
	}
	orch.mu.Lock()
	_, agAfter := orch.agents[oldAg.ID]
	_, grpAfter := orch.threads[oldGrp.ID]
	orch.mu.Unlock()
	if agAfter || grpAfter {
		t.Fatalf("expected entities deleted after approval: ag=%v grp=%v", agAfter, grpAfter)
	}
	logs, _ := orch.store.ListPlatformAdminAuditLogs(20)
	for _, l := range logs {
		if strings.Contains(l.ResultSummaryJSON, "secret-message-body-never-in-audit") {
			t.Fatalf("audit log leaked raw message text!")
		}
	}
}

func TestPlatformAdminOptionB_FourHardGuardrailsAndRelayDraftRouting(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	// Register a second distinct workspace for cross-workspace isolation tests.
	otherWS := filepath.Join(t.TempDir(), "other-ws")
	_ = os.MkdirAll(otherWS, 0o755)
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_other", Name: "其他项目", RootPath: otherWS, LastActiveAt: time.Now().UnixMilli(),
	})

	otherAg := orch.CreateAgent("跨空间员工", "研发", protocol.EngineClaude, otherWS)
	otherAg2 := orch.CreateAgent("跨空间员工2", "测试", protocol.EngineClaude, otherWS)
	otherGrp := orch.CreateGroup("跨空间群", []string{otherAg.ID, otherAg2.ID}, otherAg.ID, otherWS)
	busyAg := orch.CreateAgent("忙碌员工", "研发", protocol.EngineClaude, wsDir)
	busyAg2 := orch.CreateAgent("忙碌员工2", "测试", protocol.EngineClaude, wsDir)
	busyGrp := orch.CreateGroup("忙碌群", []string{busyAg.ID, busyAg2.ID}, busyAg.ID, wsDir)
	relayAg := orch.CreateAgent("转交待删员工", "运营", protocol.EngineClaude, wsDir)

	baseNow := time.Now()
	orch.setAdminNowFuncForTest(func() time.Time { return baseNow.Add(5 * time.Minute) })
	t.Cleanup(func() { orch.setAdminNowFuncForTest(nil) })

	// 1. Guardrail 1: Self / platform admin cannot be deleted.
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_guard_1")
	rawSelf, _ := json.Marshal(map[string]any{"summary": "删自己", "deleteAgentIds": []string{secretary.ID}})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawSelf, secThread, secretary.ID); code != http.StatusForbidden || res.Status != "blocked_protected_agent" {
		t.Fatalf("expected 403 blocked_protected_agent, got %d %+v", code, res)
	}

	// 2. Guardrail 2: Active/running agent or group cannot be deleted.
	orch.mu.Lock()
	orch.agents[busyAg.ID].Status = "working"
	orch.threads[busyGrp.ID].RunStatus = storage.RunStatusRunning
	orch.mu.Unlock()

	rawBusyAg, _ := json.Marshal(map[string]any{"summary": "删忙碌员工", "deleteAgentIds": []string{busyAg.ID}})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawBusyAg, secThread, secretary.ID); code != http.StatusConflict || res.Status != "blocked_active_turn" {
		t.Fatalf("expected 409 blocked_active_turn for busy agent, got %d %+v", code, res)
	}
	rawBusyGrp, _ := json.Marshal(map[string]any{"summary": "删忙碌群", "deleteGroupIds": []string{busyGrp.ID}})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawBusyGrp, secThread, secretary.ID); code != http.StatusConflict || res.Status != "blocked_active_turn" {
		t.Fatalf("expected 409 blocked_active_turn for busy group, got %d %+v", code, res)
	}

	// 3. Guardrail 3: Cross-workspace delete blocked even within 30m window.
	rawCrossAg, _ := json.Marshal(map[string]any{"summary": "跨空间删员工", "deleteAgentIds": []string{otherAg.ID}})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawCrossAg, secThread, secretary.ID); code != http.StatusForbidden || res.Status != "blocked_cross_workspace" {
		t.Fatalf("expected 403 blocked_cross_workspace for other agent, got %d %+v", code, res)
	}
	rawCrossGrp, _ := json.Marshal(map[string]any{"summary": "跨空间删群", "deleteGroupIds": []string{otherGrp.ID}})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawCrossGrp, secThread, secretary.ID); code != http.StatusForbidden || res.Status != "blocked_cross_workspace" {
		t.Fatalf("expected 403 blocked_cross_workspace for other group, got %d %+v", code, res)
	}

	// 4. Relayed turn (HopCount > 0) deleting <= 30m entity MUST route to draft_plans, never free-delete.
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
		TurnID: "turn_relay_del", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "handoff", HopCount: 1,
	}
	orch.mu.Unlock()
	rawRelay, _ := json.Marshal(map[string]any{"summary": "转交删30分钟内员工", "deleteAgentIds": []string{relayAg.ID}})
	code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawRelay, secThread, secretary.ID)
	if code != http.StatusOK || !res.OK || res.Status != "draft_created" || res.DraftID == "" || res.FreeDelete {
		t.Fatalf("expected draft_created for relayed delete, got %d %+v", code, res)
	}
	orch.mu.Lock()
	_, relayStillExists := orch.agents[relayAg.ID]
	orch.mu.Unlock()
	if !relayStillExists {
		t.Fatalf("relayed delete must not execute immediately")
	}
}

func TestPlatformAdminCapacityExpansionAndUpdateGroups(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	// 1. Capacity expansion: 15 agents + 3 groups succeeds; 21 agents or 6 groups rejected.
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_cap_1")
	tooManyGroups := make([]map[string]any, AdminMaxCreateGroups+1)
	for i := range tooManyGroups {
		tooManyGroups[i] = map[string]any{"name": fmt.Sprintf("群%d", i), "memberRefs": []string{secretary.ID}}
	}
	rawTooManyGrps, _ := json.Marshal(map[string]any{"summary": "超限群", "createGroups": tooManyGroups})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawTooManyGrps, secThread, secretary.ID); code != http.StatusBadRequest || res.Status != "blocked_plan_limit" {
		t.Fatalf("expected blocked_plan_limit for %d groups, got %d %+v", AdminMaxCreateGroups+1, code, res)
	}

	agents15 := make([]map[string]any, 15)
	for i := range agents15 {
		agents15[i] = map[string]any{
			"clientRef":   fmt.Sprintf("ref_%02d", i),
			"name":        fmt.Sprintf("成员%02d", i+1),
			"role":        "研究员",
			"workspaceId": "ws_market",
		}
	}
	groups3 := []map[string]any{
		{"name": "调研一组", "workspaceId": "ws_market", "memberRefs": []string{"ref_00", "ref_01"}, "leadRef": "ref_00"},
		{"name": "调研二组", "workspaceId": "ws_market", "memberRefs": []string{"ref_02", "ref_03"}, "leadRef": "ref_02"},
		{"name": "调研三组", "workspaceId": "ws_market", "memberRefs": []string{"ref_04", "ref_05"}, "leadRef": "ref_04"},
	}
	raw15, _ := json.Marshal(map[string]any{"summary": "批量建15人3群", "createAgents": agents15, "createGroups": groups3})
	doneCh := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), raw15, secThread, secretary.ID)
		doneCh <- r
	}()
	reqID := waitPendingAdminPermReqID(t, orch, doneCh)
	if err := orch.AnswerPermission(context.Background(), reqID, true); err != nil {
		t.Fatalf("AnswerPermission: %v", err)
	}
	res15 := <-doneCh
	if !res15.OK || len(res15.CreatedAgents) != 15 || len(res15.CreatedGroups) != 3 {
		t.Fatalf("expected 15 agents + 3 groups created, got %+v", res15)
	}

	// 2. updateGroups: adds/removes members & switches lead while preserving existing messages; cross-workspace add rejected.
	targetGroupID := res15.CreatedGroups[0].ThreadID
	origMsg := MessageRecord{From: "user", Text: "preserved-history-message", TS: time.Now().UnixMilli()}
	orch.mu.Lock()
	orch.threads[targetGroupID].Messages = append(orch.threads[targetGroupID].Messages, origMsg)
	orch.mu.Unlock()
	_ = orch.store.AppendMessage(storage.MessageRow{ThreadID: targetGroupID, From: origMsg.From, Text: origMsg.Text, TS: origMsg.TS})

	otherWS := filepath.Join(t.TempDir(), "other-ws-2")
	_ = os.MkdirAll(otherWS, 0o755)
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_other2", Name: "他空间", RootPath: otherWS, LastActiveAt: time.Now().UnixMilli()})
	foreignAg := orch.CreateAgent("异域成员", "顾问", protocol.EngineClaude, otherWS)

	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_upd_1")
	rawCrossUpd, _ := json.Marshal(map[string]any{
		"summary":      "禁止跨空间拉人",
		"updateGroups": []map[string]any{{"groupId": targetGroupID, "addAgentIds": []string{foreignAg.ID}}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawCrossUpd, secThread, secretary.ID); code != http.StatusForbidden || res.Status != "blocked_cross_workspace" {
		t.Fatalf("expected blocked_cross_workspace on foreign addAgentId, got %d %+v", code, res)
	}

	addID := res15.CreatedAgents[6].AgentID
	remID := res15.CreatedAgents[1].AgentID
	rawUpd, _ := json.Marshal(map[string]any{
		"summary": "调整群成员与组长",
		"updateGroups": []map[string]any{{
			"groupId":        targetGroupID,
			"addAgentIds":    []string{addID},
			"removeAgentIds": []string{remID},
			"leadAgentId":    addID,
		}},
	})
	doneUpd := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), rawUpd, secThread, secretary.ID)
		doneUpd <- r
	}()
	reqUpd := waitPendingAdminPermReqID(t, orch, doneUpd)
	if err := orch.AnswerPermission(context.Background(), reqUpd, true); err != nil {
		t.Fatalf("AnswerPermission update: %v", err)
	}
	resUpd := <-doneUpd
	if !resUpd.OK || len(resUpd.UpdatedGroups) != 1 || resUpd.UpdatedGroups[0].LeadAgentID != addID {
		t.Fatalf("expected group updated with new lead %s, got %+v", addID, resUpd)
	}
	orch.mu.Lock()
	th := orch.threads[targetGroupID]
	hasOrigMsg := false
	for _, m := range th.Messages {
		if m.Text == "preserved-history-message" {
			hasOrigMsg = true
			break
		}
	}
	orch.mu.Unlock()
	if !hasOrigMsg {
		t.Fatalf("updateGroups must preserve historical group messages")
	}
}

func TestPlatformAdminP0_2_RelayedDeleteAndUpdateDraftApproveClosureAndTOCTOU(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	agKeep := orch.CreateAgent("留任成员", "研发", protocol.EngineClaude, wsDir)
	agDrop := orch.CreateAgent("待删成员", "测试", protocol.EngineClaude, wsDir)
	agAdd := orch.CreateAgent("新增成员", "架构", protocol.EngineClaude, wsDir)
	grp := orch.CreateGroup("协作群", []string{agKeep.ID, agDrop.ID}, agKeep.ID, wsDir)

	// 1. P1-3: createGroups referencing an agent also in deleteAgentIds MUST fail-closed.
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_p1_3_conflict")
	rawConflict, _ := json.Marshal(map[string]any{
		"summary":        "新建群同时删成员冲突",
		"createGroups":   []map[string]any{{"name": "冲突群", "workspaceId": "ws_market", "memberRefs": []string{agKeep.ID, agDrop.ID}}},
		"deleteAgentIds": []string{agDrop.ID},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawConflict, secThread, secretary.ID); code != http.StatusBadRequest || res.Status != "invalid_plan" {
		t.Fatalf("expected 400 invalid_plan for createGroups/deleteAgentIds conflict, got %d %+v", code, res)
	}

	// 2. P1-3: updateGroups removing workflow-bound member MUST fail-closed.
	orch.mu.Lock()
	orch.threads[grp.ID].Workflow = &protocol.WorkflowState{
		Status: protocol.WorkflowStatusIdle,
		Steps: []protocol.WorkflowStep{
			{StepID: "s1", Title: "研发", AgentID: agKeep.ID},
			{StepID: "s2", Title: "测试", AgentID: agDrop.ID},
		},
	}
	orch.mu.Unlock()
	rawWfRem, _ := json.Marshal(map[string]any{
		"summary":      "移除工作流绑定成员",
		"updateGroups": []map[string]any{{"groupId": grp.ID, "addAgentIds": []string{agAdd.ID}, "removeAgentIds": []string{agDrop.ID}}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawWfRem, secThread, secretary.ID); code != http.StatusConflict || res.Status != "blocked_workflow_member" {
		t.Fatalf("expected 409 blocked_workflow_member, got %d %+v", code, res)
	}
	// Clear workflow so draft approval test can proceed cleanly.
	orch.mu.Lock()
	orch.threads[grp.ID].Workflow = nil
	orch.mu.Unlock()

	// 3. P0-2: Relayed turn routes updateGroups + deleteAgentIds to draft_plans.
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
		TurnID: "turn_relay_p0_2", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "handoff", HopCount: 1,
	}
	orch.mu.Unlock()
	rawDraftPlan, _ := json.Marshal(map[string]any{
		"summary":        "转交调整群成员并清理离职成员",
		"updateGroups":   []map[string]any{{"groupId": grp.ID, "addAgentIds": []string{agAdd.ID}, "removeAgentIds": []string{agDrop.ID}, "leadAgentId": agAdd.ID}},
		"deleteAgentIds": []string{agDrop.ID},
	})
	code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawDraftPlan, secThread, secretary.ID)
	if code != http.StatusOK || !res.OK || res.Status != "draft_created" || res.DraftID == "" {
		t.Fatalf("expected draft_created, got %d %+v", code, res)
	}

	// 3a. TOCTOU protection: if agDrop becomes busy before Owner approves, ApproveDraftPlan MUST reject with 0 side effects!
	orch.mu.Lock()
	orch.agents[agDrop.ID].Status = "working"
	orch.mu.Unlock()
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID: res.DraftID, WorkspaceID: "ws_market", PayloadHash: res.PayloadHash,
	}); err == nil {
		t.Fatalf("expected ApproveDraftPlan TOCTOU rejection while delete target is working")
	}

	// 3b. Once idle, Owner approves draft -> updateGroups & deleteAgentIds execute + immutable audit log persisted!
	orch.mu.Lock()
	orch.agents[agDrop.ID].Status = "idle"
	orch.mu.Unlock()
	appRes, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID: res.DraftID, WorkspaceID: "ws_market", PayloadHash: res.PayloadHash,
	})
	if err != nil {
		t.Fatalf("ApproveDraftPlan failed: %v", err)
	}
	if len(appRes.UpdatedGroups) != 1 || appRes.UpdatedGroups[0].LeadAgentID != agAdd.ID {
		t.Fatalf("expected updated group with lead %s, got %+v", agAdd.ID, appRes.UpdatedGroups)
	}
	if len(appRes.DeletedAgents) != 1 || appRes.DeletedAgents[0].ID != agDrop.ID {
		t.Fatalf("expected deleted agent %s, got %+v", agDrop.ID, appRes.DeletedAgents)
	}
	orch.mu.Lock()
	_, stillThere := orch.agents[agDrop.ID]
	orch.mu.Unlock()
	if stillThere {
		t.Fatalf("expected %s deleted after ApproveDraftPlan", agDrop.ID)
	}
	logs, _ := orch.store.ListPlatformAdminAuditLogs(30)
	foundDraftAudit := false
	for _, l := range logs {
		if l.ActionType == "approve_draft" && l.Decision == "draft_approved" {
			foundDraftAudit = true
			break
		}
	}
	if !foundDraftAudit {
		t.Fatalf("expected immutable approve_draft audit log entry")
	}
}
