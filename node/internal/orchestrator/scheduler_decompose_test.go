package orchestrator

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestSchedulerCronEdgeCasesAndTimezoneDST(t *testing.T) {
	spec, err := ParseCron("0 9 * * 5-7/2")
	if err != nil || !spec.DOW[5] || spec.DOW[6] || !spec.DOW[0] {
		t.Fatalf("ParseCron 5-7/2 mismatch: err=%v dow=%+v", err, spec)
	}
	orSpec, err := ParseCron("0 8 15 * 1")
	if err != nil {
		t.Fatalf("ParseCron OR failed: %v", err)
	}
	shLoc, _ := time.LoadLocation("Asia/Shanghai")
	// DOM + DOW non-wild use OR semantics: 2026-06-14 (Sun) -> 2026-06-15 (Mon & 15th) -> 2026-06-22 (Mon)
	n1, err := orSpec.Next(time.Date(2026, 6, 14, 10, 0, 0, 0, shLoc))
	if err != nil || !n1.Equal(time.Date(2026, 6, 15, 8, 0, 0, 0, shLoc)) {
		t.Fatalf("unexpected first OR next: %v err=%v", n1, err)
	}
	n2, err := orSpec.Next(n1)
	if err != nil || !n2.Equal(time.Date(2026, 6, 22, 8, 0, 0, 0, shLoc)) {
		t.Fatalf("unexpected second OR next: %v err=%v", n2, err)
	}
	// DST spring-forward & fall-back in America/Los_Angeles
	laLoc, _ := time.LoadLocation("America/Los_Angeles")
	every30, err := ParseCron("*/30 * * * *")
	if err != nil {
		t.Fatalf("ParseCron */30: %v", err)
	}
	for _, base := range []time.Time{
		time.Date(2026, 3, 8, 1, 30, 0, 0, laLoc),
		time.Date(2026, 11, 1, 1, 0, 0, 0, laLoc),
	} {
		next, nerr := every30.Next(base)
		if nerr != nil || !next.After(base) || next.Location() != laLoc {
			t.Fatalf("DST Next invalid for %v: got %v err=%v", base, next, nerr)
		}
	}
	if err := ValidateMinCronInterval("*/4 * * * *", 5*time.Minute); err == nil {
		t.Fatalf("expected */4 to fail 5m min interval")
	}
	if err := ValidateMinCronInterval("*/5 * * * *", 5*time.Minute); err != nil {
		t.Fatalf("expected */5 to pass 5m min interval: %v", err)
	}
}

func TestSchedulerClaimReentryAdvanceRecoveryAndScope(t *testing.T) {
	tmp := t.TempDir()
	ws, otherWS := filepath.Join(tmp, "default-ws"), filepath.Join(tmp, "other-ws")
	for _, p := range []string{ws, otherWS} {
		_ = os.MkdirAll(p, 0o755)
	}
	orch := New("hst_dec", filepath.Join(tmp, "data"), ws, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: &fakeDriver{id: protocol.EngineAntigravity, reply: "ok"},
	}, nil, func(protocol.Envelope) {})
	defer func() { _ = orch.Close() }()

	// 1. Concurrent tryClaimScheduleRun exclusivity under -race
	var claimed atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if orch.tryClaimScheduleRun("sch_race") {
				claimed.Add(1)
			}
		}()
	}
	wg.Wait()
	if claimed.Load() != 1 {
		t.Fatalf("expected 1 winner for tryClaimScheduleRun, got %d", claimed.Load())
	}
	orch.mu.Lock()
	delete(orch.runningSchedules, "sch_race")
	orch.mu.Unlock()
	if !orch.tryClaimScheduleRun("sch_race") {
		t.Fatalf("expected reclaimable after release")
	}

	// 2. Startup recovery of stale "running" & past cron next_run_ms
	aDef := orch.CreateAgent("默认员工", "运维", protocol.EngineAntigravity, ws)
	aOther := orch.CreateAgent("隔离员工", "运维", protocol.EngineAntigravity, otherWS)
	pastMs := time.Now().Add(-2 * time.Hour).UnixMilli()
	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_stale", Name: "中断任务", ThreadID: "dm-" + aDef.ID, Prompt: "ping",
		Kind: "cron", CronExpr: "*/10 * * * *", Enabled: true, LastStatus: "running", NextRunMs: pastMs,
	})
	orch.normalizeSchedulesOnStartup(time.Now())
	stale, err := orch.store.GetSchedule("sch_stale")
	if err != nil || stale == nil || stale.LastStatus != "error" || stale.LastSummary == "" || stale.NextRunMs <= time.Now().UnixMilli() {
		t.Fatalf("stale schedule not recovered: %+v err=%v", stale, err)
	}

	// 3. checkDueSchedules synchronously disables once & advances cron before firing
	now := time.Now()
	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_once", Name: "一次", ThreadID: "missing-thread", Prompt: "p",
		Kind: "once", Enabled: true, RunAtMs: now.Add(-time.Minute).UnixMilli(), NextRunMs: now.Add(-time.Minute).UnixMilli(),
	})
	_ = orch.store.UpsertSchedule(storage.ScheduleRow{
		ID: "sch_cron", Name: "周期", ThreadID: "missing-thread", Prompt: "p",
		Kind: "cron", CronExpr: "*/10 * * * *", Enabled: true, NextRunMs: now.Add(-time.Minute).UnixMilli(),
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	orch.checkDueSchedules(ctx, now)
	onceRow, _ := orch.store.GetSchedule("sch_once")
	cronRow, _ := orch.store.GetSchedule("sch_cron")
	if onceRow.Enabled || onceRow.NextRunMs != 0 || cronRow.NextRunMs <= now.UnixMilli() {
		t.Fatalf("expected sync advance before fire: once=%+v cron=%+v", onceRow, cronRow)
	}

	// 4. toScheduleStateItem default workspace normalization vs non-default path
	orch.mu.Lock()
	orch.threads["dm-"+aDef.ID].WorkspaceID, orch.threads["dm-"+aDef.ID].WorkspacePath = "", ws
	orch.threads["dm-"+aOther.ID].WorkspaceID, orch.threads["dm-"+aOther.ID].WorkspacePath = "", otherWS
	orch.mu.Unlock()
	if got := orch.toScheduleStateItem(storage.ScheduleRow{ID: "s1", ThreadID: "dm-" + aDef.ID}).WorkspaceID; got != storage.GeneralWorkspaceID {
		t.Fatalf("default workspace WorkspaceID=%q, want %q", got, storage.GeneralWorkspaceID)
	}
	if got := orch.toScheduleStateItem(storage.ScheduleRow{ID: "s2", ThreadID: "dm-" + aOther.ID}).WorkspaceID; got != "" {
		t.Fatalf("non-default path WorkspaceID=%q, want empty", got)
	}
}
