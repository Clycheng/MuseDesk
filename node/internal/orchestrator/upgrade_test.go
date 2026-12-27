package orchestrator

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/upgrade"
)

func TestNodeUpgradeIgnoresForgedPayloadAndProtectsActiveTurns(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	var emitted []protocol.Envelope
	o := New("h_upg", dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer o.Close()

	o.SetNodeVersion("0.5.9")
	o.ConfigureSyncEndpoint("https://paired.musedesk.test", "MyMac", "tok_123")

	// 1. Forged payload URL/SHA MUST be ignored; runner MUST receive paired syncServerURL
	var gotCfg upgrade.Config
	started := make(chan struct{})
	release := make(chan struct{})
	o.SetUpgradeRunner(func(ctx context.Context, cfg upgrade.Config) error {
		mu.Lock()
		gotCfg = cfg
		mu.Unlock()
		close(started)
		<-release
		if cfg.OnProgress != nil {
			cfg.OnProgress(upgrade.ProgressEvent{Stage: "completed", Percent: 100, TargetVersion: "0.6.0"})
		}
		return nil
	})

	forgedEnv, _ := json.Marshal(protocol.Envelope{
		V:    1,
		ID:   "req_upg_1",
		Type: "node.upgrade",
		Body: map[string]any{
			"url":    "https://evil.attacker/malware.exe",
			"sha256": strings.Repeat("f", 64),
		},
	})
	o.HandleIncoming(context.Background(), forgedEnv)

	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("upgrade runner did not start")
	}

	// 2. Concurrent second node.upgrade while first is running MUST return upgrade_in_progress
	o.HandleNodeUpgrade(context.Background())

	close(release)
	time.Sleep(50 * time.Millisecond)

	mu.Lock()
	if gotCfg.ServerURL != "https://paired.musedesk.test" {
		t.Fatalf("expected paired server URL, got %q", gotCfg.ServerURL)
	}
	if gotCfg.CurrentVersion != "0.5.9" {
		t.Fatalf("expected CurrentVersion=0.5.9, got %q", gotCfg.CurrentVersion)
	}
	sawInProgress := false
	for _, ev := range emitted {
		if ev.Type == "node.upgrade.progress" && ev.Body["code"] == "upgrade_in_progress" {
			sawInProgress = true
		}
	}
	mu.Unlock()
	if !sawInProgress {
		t.Fatalf("expected upgrade_in_progress event on concurrent trigger")
	}

	// 3. Active liveTurns > 0 MUST reject with busy_active_turns and activeTurns count
	o.mu.Lock()
	o.liveTurns["dm-a1"] = &liveTurnSnapshot{ThreadID: "dm-a1", AgentID: "a1"}
	o.liveTurns["dm-a2"] = &liveTurnSnapshot{ThreadID: "dm-a2", AgentID: "a2"}
	o.mu.Unlock()

	o.HandleNodeUpgrade(context.Background())

	mu.Lock()
	sawBusy := false
	for _, ev := range emitted {
		if ev.Type == "node.upgrade.progress" && ev.Body["code"] == "busy_active_turns" && ev.Body["activeTurns"] == 2 {
			sawBusy = true
		}
	}
	mu.Unlock()
	if !sawBusy {
		t.Fatalf("expected busy_active_turns with activeTurns=2")
	}
}

func TestBuildAgentProfileBlockIncludesInstructionsAndSkillRefsOnly(t *testing.T) {
	a := &AgentRecord{
		ID:   "a_prof",
		Name: "林悦",
		Role: "爆款文案主笔",
		Profile: &protocol.AgentProfile{
			Summary:      "专注自然人话内容创作",
			Instructions: "1. 先给结论再展开。\n2. 禁用空洞套话。",
			Strengths:    []string{"多平台文案", "自然润色"},
			ExamplePrompts: []string{
				"UI_ONLY_SECRET_EXAMPLE_PROMPT",
			},
			BoundSkills: []string{"plain-tone-polish", "custom-legacy"},
			SkillRefs: []protocol.SkillRef{
				{ID: "social-copywriting", Source: "official", Version: "1.0.0"},
				{ID: "plain-tone-polish", Source: "official", Version: "1.0.0"},
			},
		},
	}

	block := BuildAgentProfileBlock(a)
	if !strings.Contains(block, "Core Instructions:\n1. 先给结论再展开。\n2. 禁用空洞套话。") {
		t.Fatalf("missing Core Instructions in profile block:\n%s", block)
	}
	if !strings.Contains(block, "Preferred Skills: social-copywriting, plain-tone-polish, custom-legacy") {
		t.Fatalf("expected deduplicated merged skillRefs + boundSkills, got:\n%s", block)
	}
	if strings.Contains(block, "UI_ONLY_SECRET_EXAMPLE_PROMPT") {
		t.Fatalf("examplePrompts must NEVER be injected into context block:\n%s", block)
	}

	// Instructions-only profile still produces block
	onlyInstr := BuildAgentProfileBlock(&AgentRecord{
		ID:      "a_only",
		Profile: &protocol.AgentProfile{Instructions: "先核实再输出"},
	})
	if !strings.Contains(onlyInstr, "Core Instructions:\n先核实再输出") {
		t.Fatalf("instructions-only profile block unexpectedly empty: %q", onlyInstr)
	}
}

func TestSkillSyncEmitsUpdatedAndProtectsOfficialReadonly(t *testing.T) {
	home := t.TempDir()
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	hub := &skillhub.Hub{HomeDir: home}
	if err := hub.SyncAll(); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var emitted []protocol.Envelope
	o := New("h_sk", dataDir, wsDir, nil, hub, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer o.Close()

	// 1. Toggle official skill off -> emits skills.updated
	toggleEnv, _ := json.Marshal(protocol.Envelope{
		V:    1,
		ID:   "sk_1",
		Type: "skill.sync",
		Body: map[string]any{"action": "toggle", "name": "meeting-minutes", "enabled": false},
	})
	o.HandleIncoming(context.Background(), toggleEnv)

	// 2. Attempt to remove official skill -> fails gracefully & emits skills.updated with skill still present
	removeEnv, _ := json.Marshal(protocol.Envelope{
		V:    1,
		ID:   "sk_2",
		Type: "skill.sync",
		Body: map[string]any{"action": "remove", "name": "meeting-minutes"},
	})
	o.HandleIncoming(context.Background(), removeEnv)

	mu.Lock()
	defer mu.Unlock()
	updatedCount := 0
	removeRejected := false
	for _, ev := range emitted {
		if ev.Type == "skills.updated" {
			updatedCount++
		}
		if ev.Type == "skill.sync.result" && ev.Body["action"] == "remove" && ev.Body["ok"] == false {
			removeRejected = true
		}
	}
	if updatedCount < 2 || !removeRejected {
		t.Fatalf("expected >=2 skills.updated and official remove rejection, got updated=%d removeRejected=%v", updatedCount, removeRejected)
	}
}
