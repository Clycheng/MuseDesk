package orchestrator

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestParseCronAndNext(t *testing.T) {
	loc := time.FixedZone("CST", 8*3600)
	base := time.Date(2026, 12, 24, 8, 45, 10, 0, loc) // Thursday

	// 1. Every 15 minutes -> 09:00
	spec, err := ParseCron("*/15 * * * *")
	if err != nil {
		t.Fatalf("ParseCron */15 failed: %v", err)
	}
	next, err := spec.Next(base)
	if err != nil {
		t.Fatalf("Next failed: %v", err)
	}
	want := time.Date(2026, 12, 24, 9, 0, 0, 0, loc)
	if !next.Equal(want) {
		t.Fatalf("got %v, want %v", next, want)
	}

	// 2. Every weekday at 09:00 -> same day 09:00; from Friday 10:00 -> Monday 09:00
	spec2, err := ParseCron("0 9 * * 1-5")
	if err != nil {
		t.Fatalf("ParseCron 1-5 failed: %v", err)
	}
	friLate := time.Date(2026, 12, 25, 10, 0, 0, 0, loc) // Friday
	next2, err := spec2.Next(friLate)
	if err != nil {
		t.Fatalf("Next weekday failed: %v", err)
	}
	wantMon := time.Date(2026, 12, 28, 9, 0, 0, 0, loc) // Monday
	if !next2.Equal(wantMon) {
		t.Fatalf("got %v, want %v", next2, wantMon)
	}

	// 3. Invalid cron rejected
	if _, err := ParseCron("99 * * * *"); err == nil {
		t.Fatalf("expected error for invalid minute 99")
	}
	if _, err := ParseCron("* * *"); err == nil {
		t.Fatalf("expected error for 3-field cron")
	}
}

func TestScheduleUpsertAndRunNow(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "proj")

	var mu sync.Mutex
	var events []protocol.Envelope
	drv := &fakeDriver{id: protocol.EngineAntigravity, reply: "巡检完成：服务健康，0 异常。"}
	orch := New("hst_test", filepath.Join(tmp, "data"), ws, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: drv,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		events = append(events, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	a := orch.CreateAgent("值班巡检员", "运维", protocol.EngineAntigravity, ws)
	if a == nil {
		t.Fatalf("failed to create agent")
	}
	threadID := "dm-" + a.ID

	// Upsert via incoming WS envelope
	upsertRaw, _ := json.Marshal(map[string]any{
		"v":    1,
		"type": "schedules.upsert",
		"body": map[string]any{
			"name":           "每日早报",
			"threadId":       threadID,
			"prompt":         "检查系统健康状态并输出简要日报",
			"kind":           "cron",
			"cronExpr":       "0 9 * * *",
			"enabled":        true,
			"fallbackEngine": true,
			"notifyChannels": false,
		},
	})
	orch.HandleIncoming(context.Background(), upsertRaw)

	var jobs []storage.ScheduleRow
	for i := 0; i < 40; i++ {
		jobs, _ = orch.Store().ListSchedules()
		if len(jobs) == 1 {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if len(jobs) != 1 || jobs[0].Name != "每日早报" || jobs[0].NextRunMs <= 0 {
		t.Fatalf("unexpected persisted schedules: %+v", jobs)
	}

	// Trigger immediate execution
	orch.executeScheduleJob(context.Background(), jobs[0].ID, true)

	updated, err := orch.Store().GetSchedule(jobs[0].ID)
	if err != nil || updated == nil {
		t.Fatalf("GetSchedule failed: %v", err)
	}
	if updated.LastStatus != "ok" || updated.RunCount != 1 || updated.LastSummary == "" {
		t.Fatalf("expected successful run result, got %+v", updated)
	}
}

func TestScheduleGuardrailsWorkspaceIDMemberOriginAndRunNowDedup(t *testing.T) {
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "ws_alpha")
	wsGen := filepath.Join(tmp, "general")
	_ = os.MkdirAll(wsA, 0o755)
	_ = os.MkdirAll(wsGen, 0o755)

	cap := &capturedEnvelopes{}
	orch := New("hst_sched_guard", filepath.Join(tmp, "data"), wsGen, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "巡检完成"},
	}, nil, cap.push)
	defer func() { _ = orch.Close() }()

	_ = orch.Store().UpsertWorkspace(storage.WorkspaceRow{ID: "ws_alpha", Name: "Alpha", RootPath: wsA, DefaultEngine: "claude"})
	agAlpha := orch.CreateAgent("Alpha巡检员", "运维", protocol.EngineClaude, wsA)
	agGen := orch.CreateAgent("通用巡检员", "运维", protocol.EngineClaude, GeneralWorkspaceKey)
	tidAlpha, tidGen := "dm-"+agAlpha.ID, "dm-"+agGen.ID

	// 1. Upsert rejects < 5m cron when enabled=true (* * * * * and */2 * * * *), allows */5 and disabled legacy task.
	for _, bad := range []string{"* * * * *", "*/2 * * * *"} {
		orch.handleScheduleUpsert(map[string]any{
			"name": "高频任务", "threadId": tidAlpha, "prompt": "check", "kind": "cron", "cronExpr": bad, "enabled": true,
		})
		ev, ok := cap.last("schedules.action.result")
		if !ok || ev.Body["ok"] != false || !strings.Contains(stringField(ev.Body, "error"), "5 分钟") {
			t.Fatalf("expected cron %q rejected with >=5m error, got ok=%v body=%+v", bad, ok, ev.Body)
		}
	}

	// Disabled legacy <5m task MAY be saved/updated without breaking existing disabled rows.
	orch.handleScheduleUpsert(map[string]any{
		"id": "sch_legacy_off", "name": "旧停用高频任务", "threadId": tidAlpha, "prompt": "check",
		"kind": "cron", "cronExpr": "*/2 * * * *", "enabled": false,
	})
	if ev, _ := cap.last("schedules.action.result"); ev.Body["ok"] != true {
		t.Fatalf("expected disabled legacy cron upsert allowed, got %+v", ev.Body)
	}

	// 2. Toggle rejects enabling < 5m cron task.
	orch.handleScheduleToggle("sch_legacy_off", true)
	if ev, _ := cap.last("schedules.action.result"); ev.Body["ok"] != false || !strings.Contains(stringField(ev.Body, "error"), "5 分钟") {
		t.Fatalf("expected toggle-on of <5m cron rejected, got %+v", ev.Body)
	}
	if row, _ := orch.Store().GetSchedule("sch_legacy_off"); row == nil || row.Enabled {
		t.Fatalf("rejected toggle must keep task disabled, got %+v", row)
	}

	// Valid */5 cron succeeds in ws_alpha and __general__.
	orch.handleScheduleUpsert(map[string]any{
		"id": "sch_alpha_ok", "name": "Alpha每5分", "threadId": tidAlpha, "prompt": "check alpha",
		"kind": "cron", "cronExpr": "*/5 * * * *", "enabled": true,
	})
	if ev, _ := cap.last("schedules.action.result"); ev.Body["ok"] != true {
		t.Fatalf("expected */5 cron allowed, got %+v", ev.Body)
	}
	orch.handleScheduleUpsert(map[string]any{
		"id": "sch_gen_ok", "name": "通用日报", "threadId": tidGen, "prompt": "check gen",
		"kind": "cron", "cronExpr": "0 9 * * *", "enabled": true,
	})

	// 3. broadcastSchedulesState injects authoritative workspaceId on each schedule.
	stateEv, ok := cap.last("schedules.state")
	if !ok {
		t.Fatalf("expected schedules.state broadcast")
	}
	wsByID := map[string]string{}
	for _, raw := range stateEv.Body["schedules"].([]any) {
		m := raw.(map[string]any)
		wsByID[m["id"].(string)], _ = m["workspaceId"].(string)
	}
	if wsByID["sch_alpha_ok"] != "ws_alpha" || wsByID["sch_gen_ok"] != storage.GeneralWorkspaceID {
		t.Fatalf("unexpected authoritative workspaceIds: %+v", wsByID)
	}

	// 4. memberOrigin calling schedules.* via HandleIncoming MUST be rejected with zero mutation.
	for _, typ := range []string{"schedules.upsert", "schedules.toggle", "schedules.delete", "schedules.runNow"} {
		raw, _ := json.Marshal(protocol.Envelope{
			Type: typ,
			Body: map[string]any{"memberOrigin": true, "id": "sch_alpha_ok", "enabled": false, "name": "x", "threadId": tidAlpha, "prompt": "x"},
		})
		orch.HandleIncoming(context.Background(), raw)
		if ev, _ := cap.last("schedules.action.result"); ev.Body["ok"] != false || !strings.Contains(stringField(ev.Body, "error"), "受邀协作成员") {
			t.Fatalf("expected memberOrigin %s rejected, got %+v", typ, ev.Body)
		}
	}
	if row, _ := orch.Store().GetSchedule("sch_alpha_ok"); row == nil || !row.Enabled {
		t.Fatalf("memberOrigin requests must not mutate or delete schedule: %+v", row)
	}

	// 5. handleScheduleRunNow refuses duplicate execution when LastStatus == "running".
	row, _ := orch.Store().GetSchedule("sch_alpha_ok")
	row.LastStatus = "running"
	_ = orch.Store().UpsertSchedule(*row)
	orch.handleScheduleRunNow(context.Background(), "sch_alpha_ok")
	if ev, _ := cap.last("schedules.action.result"); ev.Body["ok"] != false || !strings.Contains(stringField(ev.Body, "error"), "正在执行中") {
		t.Fatalf("expected running schedule runNow rejected, got %+v", ev.Body)
	}
}

func TestHandleScheduleRunNowConcurrentDoubleClickClaim(t *testing.T) {
	tmp := t.TempDir()
	started := make(chan struct{}, 4)
	release := make(chan struct{})
	var runCount atomic.Int32

	blockingDrv := &fakeDriver{
		id: protocol.EngineClaude,
		replyFn: func(_ string) string {
			runCount.Add(1)
			started <- struct{}{}
			<-release
			return "done"
		},
	}

	var capMu sync.Mutex
	var events []protocol.Envelope
	orch := New("host-sch-race", filepath.Join(tmp, "data"), tmp, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: blockingDrv,
	}, nil, func(env protocol.Envelope) {
		capMu.Lock()
		events = append(events, env)
		capMu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	ag := orch.CreateAgent("值班员", "值班", protocol.EngineClaude, tmp)
	_ = orch.Store().UpsertSchedule(storage.ScheduleRow{
		ID: "sch_double_click", Name: "防双击测试", ThreadID: "dm-" + ag.ID, Prompt: "check",
		Kind: "cron", CronExpr: "*/10 * * * *", Enabled: true,
	})

	startCh := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startCh
			orch.handleScheduleRunNow(context.Background(), "sch_double_click")
		}()
	}
	close(startCh)
	wg.Wait()

	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for single claimed schedule run to start")
	}

	capMu.Lock()
	rejectCount := 0
	for _, ev := range events {
		if ev.Type == "schedules.action.result" && ev.Body["ok"] == false && strings.Contains(stringField(ev.Body, "error"), "正在执行中") {
			rejectCount++
		}
	}
	capMu.Unlock()
	if rejectCount != 1 {
		t.Fatalf("expected exactly 1 concurrent double-click rejection, got %d", rejectCount)
	}

	close(release)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		orch.mu.Lock()
		stillClaimed := orch.runningSchedules["sch_double_click"]
		orch.mu.Unlock()
		if !stillClaimed {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if got := runCount.Load(); got != 1 {
		t.Fatalf("expected schedule job executed strictly once, got %d", got)
	}
	orch.mu.Lock()
	stillClaimed := orch.runningSchedules["sch_double_click"]
	orch.mu.Unlock()
	if stillClaimed {
		t.Fatalf("expected runningSchedules claim released after job exit")
	}
}
