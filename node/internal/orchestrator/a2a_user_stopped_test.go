package orchestrator

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestA2ARelayBlockedWhenTargetThreadUserStopped(t *testing.T) {
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "ws")
	drv := &fakeDriver{id: protocol.EngineClaude}
	orch := New("host-us03f8", filepath.Join(tmp, "data"), wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, func(protocol.Envelope) {})
	t.Cleanup(func() { _ = orch.Close() })

	lead := orch.CreateAgent("负责人", "研发", protocol.EngineClaude, wsDir)
	dev := orch.CreateAgent("工程师", "研发", protocol.EngineClaude, wsDir)
	grp := orch.CreateGroup("项目群", []string{lead.ID, dev.ID}, lead.ID, wsDir)
	callerThread := "dm-" + lead.ID

	// Latch target group in user_stopped (same state after Owner hits Stop in the group).
	orch.HandleRuntimeStop(context.Background(), grp.ID)

	orch.mu.Lock()
	orch.activeTurns[sessionKey(callerThread, lead.ID)] = &activeTurnState{
		TurnID: "t_us03f8", ThreadID: callerThread, AgentID: lead.ID, TriggerMode: "user", HopCount: 0,
	}
	origMsgCount := len(orch.threads[grp.ID].Messages)
	orch.mu.Unlock()

	res := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: callerThread,
		CallerAgentID:  lead.ID,
		TargetThreadID: grp.ID,
		Mode:           "notify",
		Content:        "请继续推进任务",
	})
	if res.OK || res.Status != "blocked_user_stopped" || !strings.Contains(res.Message, "user_stopped") {
		t.Fatalf("expected blocked_user_stopped fail-fast, got %+v", res)
	}
	orch.mu.Lock()
	afterMsgCount := len(orch.threads[grp.ID].Messages)
	sendCount := orch.activeTurns[sessionKey(callerThread, lead.ID)].SendCount
	orch.mu.Unlock()
	if afterMsgCount != origMsgCount {
		t.Fatalf("blocked_user_stopped must not persist ghost relay message: before=%d after=%d", origMsgCount, afterMsgCount)
	}
	if sendCount != 0 {
		t.Fatalf("blocked_user_stopped must refund per-turn SendCount, got %d", sendCount)
	}

	// Verify persisted SQLite user_stopped (even without in-memory latch after restart) also blocks.
	orch.auto.runtimeMu.Lock()
	delete(orch.auto.userStoppedLatch, grp.ID)
	orch.auto.runtimeMu.Unlock()
	orch.mu.Lock()
	orch.threads[grp.ID].RunStatus = storage.RunStatusIdle
	orch.mu.Unlock()

	res2 := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: callerThread,
		CallerAgentID:  lead.ID,
		TargetThreadID: grp.ID,
		Mode:           "notify",
		Content:        "重启后再试",
	})
	if res2.OK || res2.Status != "blocked_user_stopped" {
		t.Fatalf("expected persisted user_stopped to also block relay, got %+v", res2)
	}
}
