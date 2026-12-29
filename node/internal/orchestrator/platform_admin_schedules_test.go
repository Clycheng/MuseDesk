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

func TestValidateMinCronIntervalGuardrails(t *testing.T) {
	badExprs := []string{
		"* * * * *",
		"*/2 * * * *",
		"*/4 * * * *",
		"0,3,30 * * * *",
		"0,59 * * * *",
		"*/7 * * * *", // 56 -> 00 is 4m, caught within 12 triggers
		"0 9 * *",     // invalid 4 fields
	}
	for _, expr := range badExprs {
		if err := ValidateMinCronInterval(expr, AdminMinCronInterval); err == nil {
			t.Fatalf("expected cron %q to be rejected for <5m interval", expr)
		}
	}
	goodExprs := []string{
		"*/5 * * * *",
		"*/15 * * * *",
		"0 9 * * 1-5",
		"0 */2 * * *",
		"30 8 1 * *",
	}
	for _, expr := range goodExprs {
		if err := ValidateMinCronInterval(expr, AdminMinCronInterval); err != nil {
			t.Fatalf("expected cron %q to pass >=5m interval check, got: %v", expr, err)
		}
	}
}

func TestAdminListResourcesSchedulesWorkspaceIsolation(t *testing.T) {
	orch, wsAlphaDir, _, _ := setupPlatformAdminTestOrch(t)
	wsBetaDir := filepath.Join(filepath.Dir(wsAlphaDir), "workspace_beta")
	_ = os.MkdirAll(wsBetaDir, 0o755)
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{
		ID:           "ws_beta",
		Name:         "私密研发空间",
		RootPath:     wsBetaDir,
		LastActiveAt: time.Now().UnixMilli(),
	})

	sec := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsAlphaDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), sec.ID, true)
	secThread := "dm-" + sec.ID
	alphaAg := orch.CreateAgent("市场专员", "调研", protocol.EngineClaude, wsAlphaDir)
	alphaGrp := orch.CreateGroup("市场推进群", []string{sec.ID, alphaAg.ID}, sec.ID, wsAlphaDir)
	betaAg := orch.CreateAgent("隔离研发", "研发", protocol.EngineClaude, wsBetaDir)

	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_alpha_1", Name: "市场早报", ThreadID: alphaGrp.ID, Prompt: "汇总市场动态",
		Kind: "cron", CronExpr: "0 9 * * *", Enabled: true, NotifyChannels: true, ProbeType: "stalled_task",
		NextRunMs: time.Now().Add(time.Hour).UnixMilli(), LastStatus: "ok", RunCount: 3,
	})
	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_beta_1", Name: "研发绝密巡检", ThreadID: "dm-" + betaAg.ID, Prompt: "绝密",
		Kind: "cron", CronExpr: "*/15 * * * *", Enabled: true, NotifyChannels: false,
	})
	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_orphan", Name: "孤儿任务", ThreadID: "g_deleted_thread", Prompt: "orphan",
		Kind: "cron", CronExpr: "*/15 * * * *", Enabled: true,
	})

	code, res := orch.ListAdminResourcesForThread(secThread, sec.ID, []string{"schedules"}, "")
	if code != http.StatusOK || !res.OK {
		t.Fatalf("expected 200 OK listing schedules, got code=%d res=%+v", code, res)
	}
	if len(res.Schedules) != 1 {
		t.Fatalf("expected strictly 1 same-workspace schedule (no cross-workspace/orphan leak), got %+v", res.Schedules)
	}
	got := res.Schedules[0]
	if got.ID != "sch_alpha_1" || got.Name != "市场早报" || got.ThreadID != alphaGrp.ID ||
		got.ThreadName != "市场推进群" || got.WorkspaceID != "ws_market" || got.Kind != "cron" ||
		got.CronExpr != "0 9 * * *" || !got.Enabled || !got.NotifyChannels || got.ProbeType != "stalled_task" || got.RunCount != 3 {
		t.Fatalf("unexpected schedule item payload: %+v", got)
	}

	// Query filter narrows matches.
	codeQ, resQ := orch.ListAdminResourcesForThread(secThread, sec.ID, []string{"schedules"}, "不存在关键字")
	if codeQ != http.StatusOK || len(resQ.Schedules) != 0 {
		t.Fatalf("expected empty filtered schedules, got code=%d len=%d", codeQ, len(resQ.Schedules))
	}

	// Non-admin caller blocked.
	if cNon, rNon := orch.ListAdminResourcesForThread("dm-"+alphaAg.ID, alphaAg.ID, []string{"schedules"}, ""); cNon != http.StatusForbidden || rNon.Status != "blocked_not_admin" {
		t.Fatalf("expected non-admin 403 blocked_not_admin, got %d %+v", cNon, rNon)
	}
}

func TestAdminApplyPlanSchedulesSecurityGuardrails(t *testing.T) {
	orch, wsAlphaDir, _, _ := setupPlatformAdminTestOrch(t)
	wsBetaDir := filepath.Join(filepath.Dir(wsAlphaDir), "workspace_beta")
	_ = os.MkdirAll(wsBetaDir, 0o755)
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{
		ID:           "ws_beta",
		Name:         "私密研发空间",
		RootPath:     wsBetaDir,
		LastActiveAt: time.Now().UnixMilli(),
	})

	sec := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsAlphaDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), sec.ID, true)
	secThread := "dm-" + sec.ID
	alphaAg := orch.CreateAgent("市场专员", "调研", protocol.EngineClaude, wsAlphaDir)
	alphaGrp := orch.CreateGroup("市场推进群", []string{sec.ID, alphaAg.ID}, sec.ID, wsAlphaDir)
	betaAg := orch.CreateAgent("隔离研发", "研发", protocol.EngineClaude, wsBetaDir)

	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_alpha_existing", Name: "每日进度巡检", ThreadID: alphaGrp.ID, Prompt: "原有巡检",
		Kind: "cron", CronExpr: "0 10 * * *", Enabled: true, NotifyChannels: true, RunCount: 7,
	})
	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_beta_existing", Name: "研发定时任务", ThreadID: "dm-" + betaAg.ID, Prompt: "beta",
		Kind: "cron", CronExpr: "*/15 * * * *", Enabled: true,
	})

	validPlan, _ := json.Marshal(map[string]any{
		"summary": "新建市场定时巡检",
		"upsertSchedules": []map[string]any{{
			"name":     "周报提醒",
			"threadId": alphaGrp.ID,
			"prompt":   "请汇总本周进展",
			"kind":     "cron",
			"cronExpr": "*/15 * * * *",
		}},
	})

	// 1. VoiceOrigin (both direct and relayed) -> 403 forbidden_schedule_origin, 0 drafts, 0 writes.
	for _, relayed := range []bool{false, true} {
		orch.mu.Lock()
		hop := 0
		if relayed {
			hop = 1
		}
		orch.activeTurns[sessionKey(secThread, sec.ID)] = &activeTurnState{
			TurnID: "turn_voice", ThreadID: secThread, AgentID: sec.ID, TriggerMode: "user", HopCount: hop, VoiceOrigin: true,
		}
		orch.mu.Unlock()
		if code, res := orch.ExecuteAdminApplyPlan(context.Background(), validPlan, secThread, sec.ID); code != http.StatusForbidden || res.Status != "forbidden_schedule_origin" {
			t.Fatalf("voiceOrigin(relayed=%v) expected 403 forbidden_schedule_origin, got code=%d res=%+v", relayed, code, res)
		}
	}

	// 2. MemberOrigin -> 403 forbidden_schedule_origin.
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, sec.ID)] = &activeTurnState{
		TurnID: "turn_member", ThreadID: secThread, AgentID: sec.ID, TriggerMode: "user", MemberOrigin: true,
	}
	orch.mu.Unlock()
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), validPlan, secThread, sec.ID); code != http.StatusForbidden || res.Status != "forbidden_schedule_origin" {
		t.Fatalf("memberOrigin expected 403 forbidden_schedule_origin, got code=%d res=%+v", code, res)
	}
	if drafts, _ := orch.store.ListDraftPlans("ws_market", storage.DraftStatusPending, 20); len(drafts) != 0 {
		t.Fatalf("voice/member schedule plans must never create drafts, got %d", len(drafts))
	}

	// Restore normal direct Owner turn for subsequent guardrail checks.
	seedUserAdminTurn(orch, secThread, sec.ID, "turn_owner_guardrails")

	// 3. Cross-workspace threadId, cross-workspace schedule id, cross-workspace toggle -> 403 blocked_cross_workspace.
	crossCases := []map[string]any{
		{
			"summary": "跨空间新建",
			"upsertSchedules": []map[string]any{{
				"name": "跨界任务", "threadId": "dm-" + betaAg.ID, "prompt": "偷跑", "kind": "cron", "cronExpr": "*/10 * * * *",
			}},
		},
		{
			"summary": "跨空间篡改已有ID",
			"upsertSchedules": []map[string]any{{
				"id": "sch_beta_existing", "name": "劫持任务", "threadId": alphaGrp.ID, "prompt": "改写", "kind": "cron", "cronExpr": "*/10 * * * *",
			}},
		},
		{
			"summary":         "跨空间停用",
			"toggleSchedules": []map[string]any{{"scheduleId": "sch_beta_existing", "enabled": false}},
		},
	}
	for i, tc := range crossCases {
		raw, _ := json.Marshal(tc)
		if code, res := orch.ExecuteAdminApplyPlan(context.Background(), raw, secThread, sec.ID); code != http.StatusForbidden || res.Status != "blocked_cross_workspace" {
			t.Fatalf("cross case #%d expected 403 blocked_cross_workspace, got code=%d res=%+v", i, code, res)
		}
	}

	// 4. <5m cron and <=now+30s once rejected with 400 invalid_plan.
	for _, badCron := range []string{"* * * * *", "*/2 * * * *", "*/7 * * * *"} {
		raw, _ := json.Marshal(map[string]any{
			"summary": "高频 cron 拦截",
			"upsertSchedules": []map[string]any{{
				"name": "高频测试", "threadId": alphaGrp.ID, "prompt": "高频", "kind": "cron", "cronExpr": badCron,
			}},
		})
		if code, res := orch.ExecuteAdminApplyPlan(context.Background(), raw, secThread, sec.ID); code != http.StatusBadRequest || res.Status != "invalid_plan" {
			t.Fatalf("cron %q expected 400 invalid_plan, got code=%d res=%+v", badCron, code, res)
		}
	}
	rawTooSoonOnce, _ := json.Marshal(map[string]any{
		"summary": "过近一次任务",
		"upsertSchedules": []map[string]any{{
			"name": "十秒后跑", "threadId": alphaGrp.ID, "prompt": "test", "kind": "once", "runAtMs": time.Now().Add(10 * time.Second).UnixMilli(),
		}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawTooSoonOnce, secThread, sec.ID); code != http.StatusBadRequest || res.Status != "invalid_plan" {
		t.Fatalf("once <= now+30s expected 400 invalid_plan, got code=%d res=%+v", code, res)
	}

	// 5. Duplicate name without id or overwriteExisting -> 409 duplicate_schedule_name mentioning existing ID.
	rawDup, _ := json.Marshal(map[string]any{
		"summary": "重名任务防静默覆盖",
		"upsertSchedules": []map[string]any{{
			"name": "  每日进度巡检 ", "threadId": alphaGrp.ID, "prompt": "企图覆盖", "kind": "cron", "cronExpr": "*/15 * * * *",
		}},
	})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawDup, secThread, sec.ID); code != http.StatusConflict || res.Status != "duplicate_schedule_name" || !strings.Contains(res.Message, "sch_alpha_existing") {
		t.Fatalf("expected 409 duplicate_schedule_name with existing ID, got code=%d res=%+v", code, res)
	}

	// 6. Batch limit > 5 schedule ops rejected with 400 blocked_plan_limit.
	sixItems := make([]map[string]any, 0, 6)
	for i := 0; i < 6; i++ {
		sixItems = append(sixItems, map[string]any{
			"name": fmt.Sprintf("批量任务-%d", i), "threadId": alphaGrp.ID, "prompt": "p", "kind": "cron", "cronExpr": "*/15 * * * *",
		})
	}
	rawTooMany, _ := json.Marshal(map[string]any{"summary": "超限批量", "upsertSchedules": sixItems})
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), rawTooMany, secThread, sec.ID); code != http.StatusBadRequest || res.Status != "blocked_plan_limit" {
		t.Fatalf("expected 400 blocked_plan_limit for 6 schedules, got code=%d res=%+v", code, res)
	}

	// 7. Workspace active cap > 20 rejected (seed 19 more active schedules -> total 20 in ws_market).
	for i := 0; i < 19; i++ {
		_ = orch.store.UpsertSchedule(storage.ScheduleRow{
			ID: fmt.Sprintf("sch_cap_%02d", i), Name: fmt.Sprintf("占位任务-%02d", i), ThreadID: alphaGrp.ID,
			Prompt: "cap", Kind: "cron", CronExpr: "*/30 * * * *", Enabled: true,
		})
	}
	if code, res := orch.ExecuteAdminApplyPlan(context.Background(), validPlan, secThread, sec.ID); code != http.StatusBadRequest || res.Status != "blocked_plan_limit" {
		t.Fatalf("expected 400 blocked_plan_limit when active schedules would exceed 20, got code=%d res=%+v", code, res)
	}

	// 8. Combined updateAgents + disabled upsertSchedule MUST NOT use updateAgents direct fast path (must emit approval card).
	rawMixed, _ := json.Marshal(map[string]any{
		"summary":      "改名并建停用定时任务",
		"updateAgents": []map[string]any{{"agentId": alphaAg.ID, "name": "资深市场专员"}},
		"upsertSchedules": []map[string]any{{
			"name": "停用草稿定时", "threadId": alphaGrp.ID, "prompt": "ok", "kind": "cron", "cronExpr": "*/15 * * * *", "enabled": false,
		}},
	})
	doneMixed := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), rawMixed, secThread, sec.ID)
		doneMixed <- r
	}()
	reqID := waitPendingAdminPermReqID(t, orch, doneMixed)
	if err := orch.AnswerPermission(context.Background(), reqID, false); err != nil {
		t.Fatalf("AnswerPermission decline mixed: %v", err)
	}
	mixedRes := <-doneMixed
	if mixedRes.OK || mixedRes.Status != "rejected_by_user" {
		t.Fatalf("expected declined mixed plan rejected_by_user, got %+v", mixedRes)
	}
}

func TestAdminApplyPlanSchedulesApprovalDeclineAndDraftFlow(t *testing.T) {
	orch, wsDir, events, evMu := setupPlatformAdminTestOrch(t)
	sec := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), sec.ID, true)
	secThread := "dm-" + sec.ID
	ag := orch.CreateAgent("研发搭档", "研发", protocol.EngineClaude, wsDir)
	grp := orch.CreateGroup("核心项目群", []string{sec.ID, ag.ID}, sec.ID, wsDir)

	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_existing", Name: "老巡检任务", ThreadID: grp.ID, Prompt: "旧版巡检",
		Kind: "cron", CronExpr: "*/30 * * * *", Enabled: true, NotifyChannels: true, RunCount: 4,
	})
	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_to_pause", Name: "待暂停任务", ThreadID: grp.ID, Prompt: "暂停测试",
		Kind: "cron", CronExpr: "0 8 * * *", Enabled: true, NotifyChannels: true,
	})

	onceAt := time.Now().Add(15 * time.Minute).UnixMilli()
	planBytes, _ := json.Marshal(map[string]any{
		"summary": "创建周期与一次性任务、显式覆盖同名任务并暂停旧任务",
		"upsertSchedules": []map[string]any{
			{
				"name": "每日汇总", "threadId": grp.ID, "prompt": "输出今日进展", "kind": "cron", "cronExpr": "*/15 * * * *", "notifyChannels": true,
			},
			{
				"name": "发布提醒", "threadId": grp.ID, "prompt": "检查发布状态", "kind": "once", "runAtMs": onceAt, "notifyChannels": false,
			},
			{
				"name": "老巡检任务", "threadId": grp.ID, "prompt": "新版巡检指令", "kind": "cron", "cronExpr": "*/10 * * * *", "overwriteExisting": true,
			},
		},
		"toggleSchedules": []map[string]any{
			{"scheduleId": "sch_to_pause", "enabled": false},
		},
	})

	// 1. Direct Owner turn -> Decline MUST result in zero writes!
	seedUserAdminTurn(orch, secThread, sec.ID, "turn_decline")
	doneDecline := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), planBytes, secThread, sec.ID)
		doneDecline <- r
	}()
	reqDecline := waitPendingAdminPermReqID(t, orch, doneDecline)
	if err := orch.AnswerPermission(context.Background(), reqDecline, false); err != nil {
		t.Fatalf("AnswerPermission decline: %v", err)
	}
	resDecline := <-doneDecline
	if resDecline.OK || resDecline.Status != "rejected_by_user" {
		t.Fatalf("expected rejected_by_user, got %+v", resDecline)
	}
	jobsAfterDecline, _ := orch.store.ListSchedules()
	if len(jobsAfterDecline) != 2 {
		t.Fatalf("declined plan must write 0 schedules, got %d", len(jobsAfterDecline))
	}
	if p, _ := orch.store.GetSchedule("sch_to_pause"); p == nil || !p.Enabled {
		t.Fatalf("declined plan must not toggle sch_to_pause, got %+v", p)
	}

	// 2. Direct Owner turn -> Approve persists all changes, preserves RunCount on overwrite, emits preview & audit!
	seedUserAdminTurn(orch, secThread, sec.ID, "turn_approve")
	doneApprove := make(chan AdminApplyPlanResult, 1)
	go func() {
		_, r := orch.ExecuteAdminApplyPlan(context.Background(), planBytes, secThread, sec.ID)
		doneApprove <- r
	}()
	reqApprove := waitPendingAdminPermReqID(t, orch, doneApprove)

	// Confirm approval card preview includes upsertSchedules & toggleSchedules.
	var previewStr string
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		evMu.Lock()
		for _, ev := range *events {
			if ev.Type == "agent.event" && ev.Body != nil && ev.Body["requestId"] == reqApprove {
				b, _ := json.Marshal(ev.Body["adminPlanPreview"])
				previewStr = string(b)
				break
			}
		}
		evMu.Unlock()
		if previewStr != "" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !strings.Contains(previewStr, `"upsertSchedules"`) || !strings.Contains(previewStr, `"toggleSchedules"`) || !strings.Contains(previewStr, "每日汇总") {
		t.Fatalf("approval card preview missing schedule details: %s", previewStr)
	}

	if err := orch.AnswerPermission(context.Background(), reqApprove, true); err != nil {
		t.Fatalf("AnswerPermission approve: %v", err)
	}
	resApprove := <-doneApprove
	if !resApprove.OK || resApprove.Status != "applied" || len(resApprove.UpsertedSchedules) != 3 || len(resApprove.ToggledSchedules) != 1 {
		t.Fatalf("expected approved schedules applied (3 upserted, 1 toggled), got %+v", resApprove)
	}
	if updated, _ := orch.store.GetSchedule("sch_existing"); updated == nil || updated.Prompt != "新版巡检指令" || updated.CronExpr != "*/10 * * * *" || updated.RunCount != 4 {
		t.Fatalf("expected overwriteExisting to update sch_existing preserving RunCount=4, got %+v", updated)
	}
	if paused, _ := orch.store.GetSchedule("sch_to_pause"); paused == nil || paused.Enabled || paused.NextRunMs != 0 {
		t.Fatalf("expected sch_to_pause disabled with NextRunMs=0, got %+v", paused)
	}
	logs, _ := orch.store.ListPlatformAdminAuditLogs(10)
	foundAudit := false
	for _, l := range logs {
		if l.ID == resApprove.AuditID && strings.Contains(l.ResultSummaryJSON, `"upsertedScheduleCount":3`) && strings.Contains(l.ResultSummaryJSON, `"toggledScheduleCount":1`) {
			foundAudit = true
			break
		}
	}
	if !foundAudit {
		t.Fatalf("expected immutable audit log with schedule counts for %s", resApprove.AuditID)
	}

	// 3. Relayed non-user turn (HopCount=1, non-voice, non-member) -> routes to draft_plans, executes on ApproveDraftPlan.
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, sec.ID)] = &activeTurnState{
		TurnID: "turn_relayed", ThreadID: secThread, AgentID: sec.ID, TriggerMode: "user", HopCount: 1,
	}
	orch.mu.Unlock()
	draftPlanRaw, _ := json.Marshal(map[string]any{
		"summary": "中继回合提交定时草稿",
		"upsertSchedules": []map[string]any{{
			"name": "草稿巡检任务", "threadId": grp.ID, "prompt": "草稿执行", "kind": "cron", "cronExpr": "*/20 * * * *",
		}},
	})
	dCode, dRes := orch.ExecuteAdminApplyPlan(context.Background(), draftPlanRaw, secThread, sec.ID)
	if dCode != http.StatusOK || !dRes.OK || dRes.Status != "draft_created" || dRes.DraftID == "" {
		t.Fatalf("expected relayed schedule plan routed to draft_created, got code=%d res=%+v", dCode, dRes)
	}
	approveRes, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID:     dRes.DraftID,
		WorkspaceID: "ws_market",
		PayloadHash: dRes.PayloadHash,
	})
	if err != nil {
		t.Fatalf("ApproveDraftPlan schedule draft failed: %v", err)
	}
	if len(approveRes.UpsertedSchedules) != 1 || approveRes.UpsertedSchedules[0].Name != "草稿巡检任务" {
		t.Fatalf("expected 1 upserted schedule after draft approval, got %+v", approveRes)
	}
}
