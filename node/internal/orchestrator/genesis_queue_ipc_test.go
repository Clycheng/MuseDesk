package orchestrator

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestIPCAdminGenesisBatchSecurityAndStatus(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	nonAdmin := orch.CreateAgent("普通员工", "研发", protocol.EngineClaude, wsDir)
	secThread := "dm-" + secretary.ID

	otherWS := filepath.Join(t.TempDir(), "other-ws-gen")
	_ = os.MkdirAll(otherWS, 0o755)
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_other_gen", Name: "异空间", RootPath: otherWS, LastActiveAt: time.Now().UnixMilli(),
	})

	orch.SetGenesisInvoker(func(ctx context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		return makeUnifiedGenesisJSON("短视频拆片师", "短视频拆片分析师"), nil
	})

	// 1. Non-admin caller rejected fail-closed with 403.
	nonAdminBody, _ := json.Marshal(map[string]any{
		"callerThreadId": "dm-" + nonAdmin.ID,
		"callerAgentId":  nonAdmin.ID,
		"payload": map[string]any{
			"workspaceId": "ws_market",
			"items":       []map[string]any{{"role": "拆片分析师"}},
		},
	})
	if code, raw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", nonAdminBody); code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin genesis batch, got %d %s", code, string(raw))
	}

	// 2. P0-4: Nil active turn and relayed turn blocked fail-closed (403 blocked_relayed_turn).
	noTurnBody, _ := json.Marshal(map[string]any{
		"callerThreadId": secThread,
		"callerAgentId":  secretary.ID,
		"payload": map[string]any{
			"workspaceId": "ws_market",
			"items":       []map[string]any{{"role": "拆片分析师"}},
		},
	})
	if code, raw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", noTurnBody); code != http.StatusForbidden {
		t.Fatalf("expected 403 for missing active turn, got %d %s", code, string(raw))
	}
	orch.mu.Lock()
	orch.activeTurns[sessionKey(secThread, secretary.ID)] = &activeTurnState{
		TurnID: "turn_relay_gen", ThreadID: secThread, AgentID: secretary.ID, TriggerMode: "handoff", HopCount: 1,
	}
	orch.mu.Unlock()
	if code, raw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", noTurnBody); code != http.StatusForbidden {
		t.Fatalf("expected 403 for relayed turn, got %d %s", code, string(raw))
	}

	// 3. P0-3: Cross-workspace matrix strictly rejected (ws_market -> __general__, ws_market -> ws_other_gen, ws_market -> ws_fake, __general__ -> ws_market).
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_gen_scope")
	for _, targetWS := range []string{storage.GeneralWorkspaceID, "ws_other_gen", "ws_fake"} {
		crossBody, _ := json.Marshal(map[string]any{
			"callerThreadId": secThread,
			"callerAgentId":  secretary.ID,
			"payload": map[string]any{
				"workspaceId": targetWS,
				"items":       []map[string]any{{"role": "越权角色"}},
			},
		})
		if code, raw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", crossBody); code != http.StatusForbidden {
			t.Fatalf("expected 403 for cross-workspace target %q, got %d %s", targetWS, code, string(raw))
		}
	}

	// Verify __general__ secretary CANNOT target project workspace ws_market (P0-3).
	genSec := orch.CreateAgent("通用秘书", "平台秘书", protocol.EngineClaude, GeneralWorkspaceKey)
	_ = orch.SetAgentPlatformAdmin(context.Background(), genSec.ID, true)
	genThread := "dm-" + genSec.ID
	seedUserAdminTurn(orch, genThread, genSec.ID, "turn_gen_cross")
	genCrossBody, _ := json.Marshal(map[string]any{
		"callerThreadId": genThread,
		"callerAgentId":  genSec.ID,
		"payload": map[string]any{
			"workspaceId": "ws_market",
			"items":       []map[string]any{{"role": "越权项目角色"}},
		},
	})
	if code, raw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", genCrossBody); code != http.StatusForbidden {
		t.Fatalf("expected 403 when __general__ targets ws_market, got %d %s", code, string(raw))
	}
	// Restore platform admin to ws_market secretary for remaining checks.
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	seedUserAdminTurn(orch, secThread, secretary.ID, "turn_gen_valid")

	// 4. P0-4: Forbidden key (isPlatformAdmin) and invalid permissionMode rejected fail-closed.
	forbidBody, _ := json.Marshal(map[string]any{
		"callerThreadId": secThread,
		"callerAgentId":  secretary.ID,
		"payload": map[string]any{
			"workspaceId": "ws_market",
			"items":       []map[string]any{{"role": "越权", "isPlatformAdmin": true}},
		},
	})
	if code, raw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", forbidBody); code != http.StatusForbidden {
		t.Fatalf("expected 403 for forbidden key isPlatformAdmin, got %d %s", code, string(raw))
	}
	badPermBody, _ := json.Marshal(map[string]any{
		"callerThreadId": secThread,
		"callerAgentId":  secretary.ID,
		"payload": map[string]any{
			"workspaceId": "ws_market",
			"items":       []map[string]any{{"role": "研究员", "permissionMode": "godmode"}},
		},
	})
	if code, raw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", badPermBody); code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid permissionMode, got %d %s", code, string(raw))
	}

	// 5. Authorized platform admin enqueues batch and queries status; 2nd call in same turn hits 429 rate limit.
	adminBody, _ := json.Marshal(map[string]any{
		"callerThreadId": secThread,
		"callerAgentId":  secretary.ID,
		"payload": map[string]any{
			"workspaceId": "ws_market",
			"items":       []map[string]any{{"role": "短视频拆片分析师", "goal": "抖音爆款拆片"}},
		},
	})
	code, raw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", adminBody)
	if code != http.StatusOK {
		t.Fatalf("expected 200 for admin genesis batch, got %d %s", code, string(raw))
	}
	if code2, raw2 := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-batch", adminBody); code2 != http.StatusTooManyRequests {
		t.Fatalf("expected 429 per-turn rate limit on 2nd batch in same turn, got %d %s", code2, string(raw2))
	}
	var resp struct {
		OK  bool                 `json:"ok"`
		Job AdminGenesisBatchJob `json:"job"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil || !resp.OK || resp.Job.JobID == "" {
		t.Fatalf("unexpected genesis batch response: err=%v raw=%s", err, string(raw))
	}

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		statusBody, _ := json.Marshal(map[string]any{
			"callerThreadId": secThread,
			"callerAgentId":  secretary.ID,
			"payload":        map[string]any{"jobId": resp.Job.JobID, "workspaceId": "ws_market"},
		})
		sc, sraw := ipcRequest(t, orch, http.MethodPost, "/internal/admin/genesis-status", statusBody)
		if sc != http.StatusOK {
			t.Fatalf("genesis-status failed: %d %s", sc, string(sraw))
		}
		var st struct {
			OK  bool                 `json:"ok"`
			Job AdminGenesisBatchJob `json:"job"`
		}
		_ = json.Unmarshal(sraw, &st)
		if st.Job.Status == GenesisJobStatusCompleted {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for genesis batch job %s completion", resp.Job.JobID)
}

func TestGenesisBatchGlobalSemaphoreCapAcrossConcurrentJobs(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	var curConc atomic.Int32
	var maxConc atomic.Int32
	orch.SetGenesisInvoker(func(ctx context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		cur := curConc.Add(1)
		for {
			prev := maxConc.Load()
			if cur <= prev || maxConc.CompareAndSwap(prev, cur) {
				break
			}
		}
		defer curConc.Add(-1)
		time.Sleep(40 * time.Millisecond)
		return makeUnifiedGenesisJSON("并发成员", "研究员"), nil
	})

	req := AdminGenesisBatchRequest{
		WorkspaceID:   "ws_market",
		WorkspacePath: wsDir,
		Items: []AdminGenesisBatchItem{
			{Role: "角色1"}, {Role: "角色2"}, {Role: "角色3"},
		},
	}
	job1, err := orch.EnqueueAdminGenesisBatch(context.Background(), req)
	if err != nil {
		t.Fatalf("job1 enqueue: %v", err)
	}
	job2, err := orch.EnqueueAdminGenesisBatch(context.Background(), req)
	if err != nil {
		t.Fatalf("job2 enqueue: %v", err)
	}
	j1 := waitForBatchJobTerminal(t, orch, job1.JobID, "ws_market", 10*time.Second)
	j2 := waitForBatchJobTerminal(t, orch, job2.JobID, "ws_market", 10*time.Second)
	if j1.Status != GenesisJobStatusCompleted || j2.Status != GenesisJobStatusCompleted {
		t.Fatalf("expected both jobs completed, got j1=%s j2=%s", j1.Status, j2.Status)
	}
	if peak := maxConc.Load(); peak > GenesisBatchMaxConcurrency {
		t.Fatalf("global concurrency exceeded cap %d across 2 concurrent batch jobs: peak=%d", GenesisBatchMaxConcurrency, peak)
	}
}
