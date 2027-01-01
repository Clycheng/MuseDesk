package orchestrator

import (
	"context"
	"encoding/json"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestWSHandlersAuthGuardsSandboxAndConcurrency(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "ws")
	var mu sync.Mutex
	var envs []protocol.Envelope
	orch := New("hst_ws", filepath.Join(tmp, "data"), ws, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		envs = append(envs, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	findEnv := func(envType string) (protocol.Envelope, bool) {
		mu.Lock()
		defer mu.Unlock()
		for i := len(envs) - 1; i >= 0; i-- {
			if envs[i].Type == envType {
				return envs[i], true
			}
		}
		return protocol.Envelope{}, false
	}
	waitEnv := func(envType string) protocol.Envelope {
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			if e, ok := findEnv(envType); ok {
				return e
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("timed out waiting for envelope %q", envType)
		return protocol.Envelope{}
	}

	// 1. Malformed JSON must not panic; resolveEnvelopeThreadID prefers top-level ThreadID
	orch.HandleIncoming(context.Background(), []byte("{not-valid-json"))
	if got := resolveEnvelopeThreadID(protocol.Envelope{ThreadID: "top", Body: map[string]any{"threadId": "body"}}); got != "top" {
		t.Fatalf("expected top ThreadID, got %q", got)
	}
	if got := resolveEnvelopeThreadID(protocol.Envelope{Body: map[string]any{"threadId": "body"}}); got != "body" {
		t.Fatalf("expected body threadId, got %q", got)
	}

	// 2. isMemberOrigin blocks team.bundle.import & schedules write ops with ok:false
	for _, rawType := range []string{"team.bundle.import", "schedules.upsert", "schedules.delete", "schedules.runNow"} {
		payload, _ := json.Marshal(protocol.Envelope{
			V: 1, Type: rawType, Body: map[string]any{"memberOrigin": true, "id": "s1"},
		})
		orch.HandleIncoming(context.Background(), payload)
	}
	if e, ok := findEnv("team.bundle.import.result"); !ok || e.Body["ok"] != false {
		t.Fatalf("expected memberOrigin team.bundle.import rejected: %+v", e)
	}
	if e, ok := findEnv("schedules.action.result"); !ok || e.Body["ok"] != false {
		t.Fatalf("expected memberOrigin schedules write rejected: %+v", e)
	}

	// 3. TeamActor member/isolated-tenant must not penetrate into Owner agent.create
	beforeAgents := len(orch.agents)
	for _, actorBody := range []map[string]any{
		{"name": "SneakyMember", "_actor": map[string]any{"role": protocol.ActorRoleMember, "userId": "u_m"}},
		{"name": "SneakyTenant", "_actor": map[string]any{"role": protocol.ActorRoleMember, "userId": "u_t", "accessMode": protocol.TeamAccessModeIsolatedTenant, "tenantId": "tnt_demo1"}},
	} {
		raw, _ := json.Marshal(protocol.Envelope{V: 1, Type: "agent.create", Body: actorBody})
		orch.HandleIncoming(context.Background(), raw)
	}
	if len(orch.agents) != beforeAgents {
		t.Fatalf("member/isolated actor penetrated Owner agent.create")
	}

	// 4. Cloud sandbox fail-closed on diff/commit/skill install & out-of-sandbox agent/group create
	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	for _, env := range []protocol.Envelope{
		{V: 1, Type: "workspace.diff", ThreadID: "t1", Body: map[string]any{}},
		{V: 1, Type: "workspace.commit", ThreadID: "t1", Body: map[string]any{"message": "m"}},
		{V: 1, Type: "skill.sync", Body: map[string]any{"action": "install", "skill": map[string]any{"source": "x"}}},
		{V: 1, Type: "agent.create", Body: map[string]any{"name": "Esc", "workspacePath": "/etc"}},
		{V: 1, Type: "group.create", Body: map[string]any{"name": "EscG", "workspacePath": "/etc"}},
	} {
		raw, _ := json.Marshal(env)
		orch.HandleIncoming(context.Background(), raw)
	}
	for _, want := range []string{"workspace.diff.result", "workspace.commit.result", "skill.sync.result", "error"} {
		if e, ok := findEnv(want); !ok || e.Body["error"] == "" && e.Body["code"] != "cloud_sandbox_restricted" {
			t.Fatalf("expected cloud sandbox fail-closed envelope %q, got %+v", want, e)
		}
	}

	// 5. doc.read missing doc returns targeted ok:false & concurrent HandleIncoming is -race clean
	docRaw, _ := json.Marshal(protocol.Envelope{
		V: 1, Type: "doc.read", Body: map[string]any{"docId": "missing_doc", "_actor": map[string]any{"role": protocol.ActorRoleOwner, "clientId": "cli_99"}},
	})
	orch.HandleIncoming(context.Background(), docRaw)
	docRes := waitEnv("doc.read.result")
	if docRes.Body["ok"] != false || docRes.Body["docId"] != "missing_doc" {
		t.Fatalf("unexpected doc.read missing response: %+v", docRes)
	}
	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			orch.HandleIncoming(context.Background(), docRaw)
		}()
	}
	wg.Wait()
}
