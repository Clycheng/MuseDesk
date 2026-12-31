package orchestrator

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestPlatformAdminUpdateAgents_DirectUserTurnSmoothPersistAndAudit(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	target := orch.CreateAgent("周衡 4 2", "旧岗位", protocol.EngineClaude, wsDir)
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_upd_agent_direct")

	raw, _ := json.Marshal(map[string]any{
		"summary": "修正批量创生后的员工姓名、岗位与头像色系",
		"updateAgents": []map[string]any{{
			"agentId": target.ID,
			"name":    "周明",
			"role":    "短视频总编导",
			"grad":    4,
		}},
	})
	code, res := orch.ExecuteAdminApplyPlan(context.Background(), raw, secThread, secretary.ID)
	if code != http.StatusOK || !res.OK || res.Status != "applied" {
		t.Fatalf("expected direct updateAgents applied, got code=%d res=%+v", code, res)
	}
	if len(res.UpdatedAgents) != 1 {
		t.Fatalf("expected 1 updated agent, got %+v", res.UpdatedAgents)
	}
	u := res.UpdatedAgents[0]
	if u.AgentID != target.ID || u.OldName != "周衡 4 2" || u.Name != "周明" || u.OldRole != "旧岗位" || u.Role != "短视频总编导" || u.Grad == nil || *u.Grad != 4 {
		t.Fatalf("unexpected updated agent ref: %+v", u)
	}

	// Must NOT emit permission.requested (smooth UX without approval card), MUST emit agent.updated + host.state + admin.receipt.
	var sawPermReq, sawAgentUpdated, sawHostState, sawReceipt bool
	evMu.Lock()
	for _, ev := range *events {
		switch ev.Type {
		case "agent.event":
			if ev.Body["kind"] == "permission.requested" {
				sawPermReq = true
			}
			if ev.Body["kind"] == "admin.receipt" {
				sawReceipt = true
			}
		case "agent.updated":
			if ev.AgentID == target.ID {
				sawAgentUpdated = true
			}
		case "host.state":
			sawHostState = true
		}
	}
	evMu.Unlock()
	if sawPermReq {
		t.Fatal("pure updateAgents on direct user turn must NOT emit permission.requested approval card")
	}
	if !sawAgentUpdated || !sawHostState || !sawReceipt {
		t.Fatalf("expected agent.updated=%v host.state=%v admin.receipt=%v", sawAgentUpdated, sawHostState, sawReceipt)
	}

	// Verify in-memory + DM thread title synced + persisted to SQLite.
	orch.mu.Lock()
	memAg := orch.agents[target.ID]
	memDM := orch.threads["dm-"+target.ID]
	orch.mu.Unlock()
	if memAg == nil || memAg.Name != "周明" || memAg.Role != "短视频总编导" || memAg.Profile == nil || memAg.Profile.Grad == nil || *memAg.Profile.Grad != 4 {
		t.Fatalf("in-memory agent not updated: %+v", memAg)
	}
	if memDM == nil || memDM.Name != "周明" {
		t.Fatalf("DM thread title not synced: %+v", memDM)
	}

	rows, threads, _, err := orch.store.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll: %v", err)
	}
	foundPersisted := false
	for _, row := range rows {
		if row.ID == target.ID {
			if row.Name != "周明" || row.Role != "短视频总编导" || !strings.Contains(row.ProfileJSON, `"grad":4`) {
				t.Fatalf("SQLite agent row not updated: %+v", row)
			}
			foundPersisted = true
		}
	}
	if !foundPersisted {
		t.Fatalf("persisted agent %s not found in SQLite", target.ID)
	}
	foundDM := false
	for _, th := range threads {
		if th.ID == "dm-"+target.ID {
			if th.Name != "周明" {
				t.Fatalf("SQLite DM thread name not synced: %+v", th)
			}
			foundDM = true
		}
	}
	if !foundDM {
		t.Fatalf("DM thread dm-%s not found in SQLite", target.ID)
	}

	// Verify immutable before/after audit log persisted.
	logs, err := orch.store.ListPlatformAdminAuditLogs(20)
	if err != nil || len(logs) == 0 {
		t.Fatalf("expected audit logs, err=%v len=%d", err, len(logs))
	}
	foundAudit := false
	for _, l := range logs {
		if l.Decision == "direct_updated" && strings.Contains(l.ResultSummaryJSON, `"oldName":"周衡 4 2"`) && strings.Contains(l.ResultSummaryJSON, `"name":"周明"`) {
			foundAudit = true
			break
		}
	}
	if !foundAudit {
		t.Fatalf("expected before/after direct_updated audit log, got %+v", logs)
	}
}

func TestPlatformAdminUpdateAgents_HardSecurityBlocksAndValidation(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	normalAg := orch.CreateAgent("普通员工", "研发", protocol.EngineClaude, wsDir)
	normalThread := "dm-" + normalAg.ID

	otherWS := filepath.Join(t.TempDir(), "other-ws-upd")
	_ = os.MkdirAll(otherWS, 0o755)
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_other_upd", Name: "另一空间", RootPath: otherWS, LastActiveAt: time.Now().UnixMilli(),
	})
	otherAg := orch.CreateAgent("跨空间员工", "设计", protocol.EngineClaude, otherWS)

	// 1. Non-admin caller rejected.
	seedUserAdminTurn(orch, normalThread, normalAg.ID, "turn_non_admin")
	rawNonAdmin, _ := json.Marshal(map[string]any{
		"summary":      "越权改名",
		"updateAgents": []map[string]any{{"agentId": normalAg.ID, "name": "越权"}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawNonAdmin, normalThread, normalAg.ID); code != http.StatusForbidden || res.Status != "blocked_not_admin" {
		t.Fatalf("expected 403 blocked_not_admin, got %d %+v", code, res)
	}

	// 2. Targeting IsPlatformAdmin agent rejected.
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_guard_blocks")
	rawAdminTarget, _ := json.Marshal(map[string]any{
		"summary":      "尝试改平台秘书名字",
		"updateAgents": []map[string]any{{"agentId": secretary.ID, "name": "改名秘书"}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawAdminTarget, secThread, secretary.ID); code != http.StatusForbidden || res.Status != "blocked_protected_agent" {
		t.Fatalf("expected 403 blocked_protected_agent, got %d %+v", code, res)
	}

	// 3. Cross-workspace target rejected.
	rawCross, _ := json.Marshal(map[string]any{
		"summary":      "跨空间改员工名",
		"updateAgents": []map[string]any{{"agentId": otherAg.ID, "name": "越界改名"}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawCross, secThread, secretary.ID); code != http.StatusForbidden || res.Status != "blocked_cross_workspace" {
		t.Fatalf("expected 403 blocked_cross_workspace, got %d %+v", code, res)
	}

	// 4. Forbidden privilege/runtime fields inside updateAgents rejected.
	for _, field := range []struct {
		key string
		val any
	}{
		{"permissionMode", "auto"},
		{"engine", "codex"},
		{"workspacePath", otherWS},
		{"workspaceId", "ws_other_upd"},
		{"isPlatformAdmin", true},
	} {
		rawForbidden, _ := json.Marshal(map[string]any{
			"summary":      "尝试改受限字段",
			"updateAgents": []map[string]any{{"agentId": normalAg.ID, "name": "合规名", field.key: field.val}},
		})
		if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawForbidden, secThread, secretary.ID); code != http.StatusForbidden || res.Status != "blocked_privilege_escalation" {
			t.Fatalf("field %s expected 403 blocked_privilege_escalation, got %d %+v", field.key, code, res)
		}
	}

	// 5. Empty mutable fields rejected.
	rawEmpty, _ := json.Marshal(map[string]any{
		"summary":      "空修改字段",
		"updateAgents": []map[string]any{{"agentId": normalAg.ID}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawEmpty, secThread, secretary.ID); code != http.StatusBadRequest || res.Status != "invalid_plan" {
		t.Fatalf("expected 400 invalid_plan for empty fields, got %d %+v", code, res)
	}

	// 6. Over-length name (>40 runes) & role (>60 runes) rejected.
	rawLongName, _ := json.Marshal(map[string]any{
		"summary":      "超长姓名",
		"updateAgents": []map[string]any{{"agentId": normalAg.ID, "name": strings.Repeat("名", 41)}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawLongName, secThread, secretary.ID); code != http.StatusBadRequest || res.Status != "invalid_plan" {
		t.Fatalf("expected 400 invalid_plan for >40 rune name, got %d %+v", code, res)
	}
	rawLongRole, _ := json.Marshal(map[string]any{
		"summary":      "超长岗位",
		"updateAgents": []map[string]any{{"agentId": normalAg.ID, "role": strings.Repeat("岗", 61)}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawLongRole, secThread, secretary.ID); code != http.StatusBadRequest || res.Status != "invalid_plan" {
		t.Fatalf("expected 400 invalid_plan for >60 rune role, got %d %+v", code, res)
	}

	// Verify target agent remained completely untouched after all blocked attempts.
	orch.mu.Lock()
	still := orch.agents[normalAg.ID]
	orch.mu.Unlock()
	if still.Name != "普通员工" || still.Role != "研发" {
		t.Fatalf("blocked attempts mutated target agent: %+v", still)
	}
}

func TestPlatformAdminUpdateAgents_CombinedApprovalCardAndRelayedDraftTOCTOU(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	secThread := "dm-" + secretary.ID

	ag1 := orch.CreateAgent("待改名员工", "文案", protocol.EngineClaude, wsDir)
	ag2 := orch.CreateAgent("草案改名员工", "运营", protocol.EngineClaude, wsDir)

	// 1. Combined plan (createAgents + updateAgents) on direct user turn MUST show approval card with updateAgents preview.
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_combined_upd")
	rawCombined, _ := json.Marshal(map[string]any{
		"summary":      "新建一位分析师并顺手重命名老员工",
		"createAgents": []map[string]any{{"name": "新分析师", "role": "数据分析师", "workspaceId": "ws_market"}},
		"updateAgents": []map[string]any{{"agentId": ag1.ID, "name": "资深文案", "role": "主笔文案", "grad": 3}},
	})
	doneCh := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), rawCombined, secThread, secretary.ID)
		doneCh <- r
	}()

	reqID := waitPendingAdminPermReqID(t, orch, doneCh)
	var previewJSON string
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		evMu.Lock()
		for _, ev := range *events {
			if ev.Type == "agent.event" && ev.Body["kind"] == "permission.requested" && ev.Body["adminPlanPreview"] != nil {
				b, _ := json.Marshal(ev.Body["adminPlanPreview"])
				previewJSON = string(b)
			}
		}
		evMu.Unlock()
		if previewJSON != "" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !strings.Contains(previewJSON, `"updateAgents"`) || !strings.Contains(previewJSON, `"newName":"资深文案"`) {
		t.Fatalf("expected updateAgents preview in approval card, got %s", previewJSON)
	}
	if err := orch.AnswerPermission(context.Background(), reqID, true); err != nil {
		t.Fatalf("AnswerPermission: %v", err)
	}
	combRes := <-doneCh
	if !combRes.OK || len(combRes.CreatedAgents) != 1 || len(combRes.UpdatedAgents) != 1 || combRes.UpdatedAgents[0].Name != "资深文案" {
		t.Fatalf("unexpected combined plan result: %+v", combRes)
	}

	// 2. Relayed turn routes updateAgents to immutable draft_plans -> TOCTOU re-check on ApproveDraftPlan!
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
		TurnID: "turn_relay_upd", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "handoff", HopCount: 1,
	}
	orch.mu.Unlock()
	rawRelay, _ := json.Marshal(map[string]any{
		"summary":      "转交请求修改员工称呼与职责",
		"updateAgents": []map[string]any{{"agentId": ag2.ID, "name": "运营总监", "role": "全渠道运营", "grad": 5}},
	})
	code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawRelay, secThread, secretary.ID)
	if code != http.StatusOK || !res.OK || res.Status != "draft_created" || res.DraftID == "" {
		t.Fatalf("expected draft_created for relayed updateAgents, got %d %+v", code, res)
	}
	// Must NOT mutate before approval.
	orch.mu.Lock()
	if orch.agents[ag2.ID].Name != "草案改名员工" {
		orch.mu.Unlock()
		t.Fatal("relayed updateAgents must not execute before draft approval")
	}
	// TOCTOU: promote ag2 to platform admin before Owner approves -> ApproveDraftPlan MUST fail-closed!
	orch.agents[ag2.ID].IsPlatformAdmin = true
	orch.mu.Unlock()

	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID: res.DraftID, WorkspaceID: "ws_market", PayloadHash: res.PayloadHash,
	}); err == nil || !strings.Contains(err.Error(), "blocked_protected_agent") {
		t.Fatalf("expected TOCTOU blocked_protected_agent error on ApproveDraftPlan, got %v", err)
	}

	// Revoke admin flag on ag2 -> ApproveDraftPlan now succeeds cleanly!
	orch.mu.Lock()
	orch.agents[ag2.ID].IsPlatformAdmin = false
	orch.mu.Unlock()

	appRes, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID: res.DraftID, WorkspaceID: "ws_market", PayloadHash: res.PayloadHash,
	})
	if err != nil {
		t.Fatalf("ApproveDraftPlan failed: %v", err)
	}
	if len(appRes.UpdatedAgents) != 1 || appRes.UpdatedAgents[0].Name != "运营总监" || appRes.UpdatedAgents[0].Role != "全渠道运营" {
		t.Fatalf("expected updated agent in ApproveDraftPlanResult, got %+v", appRes.UpdatedAgents)
	}
	orch.mu.Lock()
	finalAg2 := orch.agents[ag2.ID]
	finalDM2 := orch.threads["dm-"+ag2.ID]
	orch.mu.Unlock()
	if finalAg2.Name != "运营总监" || finalAg2.Role != "全渠道运营" || finalDM2.Name != "运营总监" {
		t.Fatalf("expected draft approval to persist agent & DM name, got ag=%+v dm=%+v", finalAg2, finalDM2)
	}
	logs, _ := orch.store.ListPlatformAdminAuditLogs(30)
	foundDraftAudit := false
	for _, l := range logs {
		if l.ActionType == "approve_draft" && l.Decision == "draft_approved" && strings.Contains(l.ResultSummaryJSON, `"oldName":"草案改名员工"`) && strings.Contains(l.ResultSummaryJSON, `"name":"运营总监"`) {
			foundDraftAudit = true
			break
		}
	}
	if !foundDraftAudit {
		t.Fatalf("expected approve_draft audit log with before/after updateAgents snapshot")
	}
}
