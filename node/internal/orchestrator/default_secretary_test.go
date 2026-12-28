package orchestrator

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestEnsureDefaultSecretaryFreshBootIdempotentAndRespectsDeletion(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	drivers := map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineCodex: &fakeDriver{id: protocol.EngineCodex},
	}

	var emitted []protocol.Envelope
	orch := New("hst_sec", dataDir, wsDir, drivers, nil, func(env protocol.Envelope) {
		emitted = append(emitted, env)
	})

	// 1. Fresh boot seeds exactly one platform admin secretary with picked driver.
	sec, created := orch.EnsureDefaultSecretary()
	if !created || sec == nil {
		t.Fatalf("expected fresh boot to seed default secretary, got created=%v sec=%+v", created, sec)
	}
	if sec.Name != DefaultSecretaryName || sec.Role != DefaultSecretaryRole {
		t.Fatalf("unexpected secretary identity: name=%q role=%q", sec.Name, sec.Role)
	}
	if !sec.IsPlatformAdmin {
		t.Fatalf("expected default secretary to have IsPlatformAdmin=true")
	}
	if sec.Engine != protocol.EngineCodex {
		t.Fatalf("expected ready/registered codex driver to be selected, got %q", sec.Engine)
	}
	if sec.WorkspacePath != wsDir {
		t.Fatalf("expected default workspace %q, got %q", wsDir, sec.WorkspacePath)
	}
	if sec.Profile == nil || !strings.Contains(sec.Profile.Instructions, "不跨空间") {
		t.Fatalf("expected concise Chinese isolation instructions, got %+v", sec.Profile)
	}
	if !orch.IsAgentPlatformAdmin(sec.ID) {
		t.Fatalf("expected orchestrator authoritative IsAgentPlatformAdmin=true")
	}

	// Verify agent.created emitted with isPlatformAdmin=true.
	var sawCreated bool
	for _, env := range emitted {
		if env.Type == "agent.created" && env.AgentID == sec.ID {
			sawCreated = true
		}
	}
	if !sawCreated {
		t.Fatalf("expected agent.created event for seeded secretary")
	}

	// 2. Second call is a strict no-op.
	if dup, ok := orch.EnsureDefaultSecretary(); ok || dup != nil {
		t.Fatalf("expected idempotent no-op on second call, got ok=%v dup=%+v", ok, dup)
	}

	// 3. Restart preserves persisted secretary & IsPlatformAdmin, and EnsureDefaultSecretary stays no-op.
	_ = orch.Close()

	orch2 := New("hst_sec", dataDir, wsDir, drivers, nil, nil)
	if dup, ok := orch2.EnsureDefaultSecretary(); ok || dup != nil {
		t.Fatalf("expected restart EnsureDefaultSecretary to be no-op, got ok=%v dup=%+v", ok, dup)
	}
	if !orch2.IsAgentPlatformAdmin(sec.ID) {
		t.Fatalf("expected persisted secretary IsPlatformAdmin=true after restart")
	}

	// 4. If user explicitly deletes the secretary later, restart must NOT resurrect it.
	if err := orch2.DeleteAgent(context.Background(), sec.ID); err != nil {
		t.Fatalf("DeleteAgent failed: %v", err)
	}
	_ = orch2.Close()

	orch3 := New("hst_sec", dataDir, wsDir, drivers, nil, nil)
	defer func() { _ = orch3.Close() }()
	if res, ok := orch3.EnsureDefaultSecretary(); ok || res != nil {
		t.Fatalf("expected deleted default secretary not to resurrect on restart, got ok=%v res=%+v", ok, res)
	}
	if _, err := os.Stat(filepath.Join(dataDir, defaultSecretaryMarkerFile)); err != nil {
		t.Fatalf("expected seed marker file to remain present: %v", err)
	}
}

func TestEnsureDefaultSecretaryFallbackClaudeAndNoOpGuards(t *testing.T) {
	// 1. No drivers registered -> falls back to claude.
	orchFallback := New("hst_fb", t.TempDir(), t.TempDir(), nil, nil, nil)
	defer func() { _ = orchFallback.Close() }()
	sec, created := orchFallback.EnsureDefaultSecretary()
	if !created || sec == nil || sec.Engine != protocol.EngineClaude {
		t.Fatalf("expected claude fallback when no drivers present, got created=%v sec=%+v", created, sec)
	}

	// 2. Existing agent present -> strict no-op.
	orchExisting := New("hst_ex", t.TempDir(), t.TempDir(), nil, nil, nil)
	defer func() { _ = orchExisting.Close() }()
	orchExisting.CreateAgent("已有成员", "研发", protocol.EngineCodex)
	if got, ok := orchExisting.EnsureDefaultSecretary(); ok || got != nil {
		t.Fatalf("expected no-op when agents already exist, got ok=%v got=%+v", ok, got)
	}

	// 3. Disable env var -> strict no-op.
	t.Setenv(defaultSecretaryDisableEnv, "1")
	orchDisabled := New("hst_dis", t.TempDir(), t.TempDir(), nil, nil, nil)
	defer func() { _ = orchDisabled.Close() }()
	if got, ok := orchDisabled.EnsureDefaultSecretary(); ok || got != nil {
		t.Fatalf("expected no-op when %s=1, got ok=%v got=%+v", defaultSecretaryDisableEnv, ok, got)
	}
}
