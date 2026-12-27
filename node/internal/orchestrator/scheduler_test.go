package orchestrator

import (
	"context"
	"encoding/json"
	"path/filepath"
	"sync"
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
	defer orch.Close()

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
