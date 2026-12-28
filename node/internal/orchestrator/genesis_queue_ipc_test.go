package orchestrator

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestIPCAdminGenesisBatchSecurityAndStatus(t *testing.T) {
	orch, wsDir, _, _ := setupPlatformAdminTestOrch(t)
	secretary := orch.CreateAgent("平台秘书", "平台秘书", protocol.EngineClaude, wsDir)
	_ = orch.SetAgentPlatformAdmin(context.Background(), secretary.ID, true)
	nonAdmin := orch.CreateAgent("普通员工", "研发", protocol.EngineClaude, wsDir)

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

	// 2. Authorized platform admin enqueues batch and queries status.
	adminBody, _ := json.Marshal(map[string]any{
		"callerThreadId": "dm-" + secretary.ID,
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
			"callerThreadId": "dm-" + secretary.ID,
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
