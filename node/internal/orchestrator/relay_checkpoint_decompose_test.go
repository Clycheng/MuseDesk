package orchestrator

import (
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestExtractMentionsLongestFirstAndMarkdownMasking(t *testing.T) {
	agents := map[string]*AgentRecord{
		"a1": {ID: "a1", Name: "Dev"},
		"a2": {ID: "a2", Name: "DevLead"},
		"a3": {ID: "a3", Name: "QA"},
		"a4": {ID: "a4", Name: "all"},
	}
	members := []string{"a1", "a2", "a3", "a4"}
	reply := strings.Join([]string{
		"请 `@DevLead` 复核，另外发邮件给 test@Dev.com 不应触发。",
		"> 引用里的 @QA 不应触发",
		"```",
		"@QA in fenced code block",
		"```",
		"双反引号 ``@QA`` 与广播 `@all` 也不应触发，正文 @Dev 跟进。",
	}, "\n")
	got := extractMentionedGroupMembers(reply, "sender", members, agents)
	if len(got) != 2 || got[0] != "a2" || got[1] != "a1" {
		t.Fatalf("expected [a2 a1], got %v", got)
	}
}

func TestEnqueueOrMergeRelayStepMinPermAndCap(t *testing.T) {
	q := enqueueOrMergeRelayStepWithPerm(nil, "a1", "PM", "first ping", 1, protocol.PermissionAuto)
	q = enqueueOrMergeRelayStepWithPerm(q, "a1", "QA", "second ping", 3, protocol.PermissionReadOnly)
	if len(q) != 1 || q[0].hop != 3 || q[0].chainMinPerm != protocol.PermissionReadOnly {
		t.Fatalf("unexpected merged relay step: %+v", q)
	}
	big := strings.Repeat("字", maxMergedRelayPromptRunes)
	q = enqueueOrMergeRelayStepWithPerm(q, "a1", "Lead", big, 4, protocol.PermissionAsk)
	if q[0].chainMinPerm != protocol.PermissionReadOnly {
		t.Fatalf("minPerm should stay readonly, got %q", q[0].chainMinPerm)
	}
	if rc := utf8.RuneCountInString(q[0].prompt); rc > maxMergedRelayPromptRunes+2 {
		t.Fatalf("merged prompt exceeded cap: %d", rc)
	}
}

func TestSessionSweepIntervalAndTurnCancelGenRace(t *testing.T) {
	if got := computeSessionSweepInterval(0); got != maxSessionSweepInterval {
		t.Fatalf("zero TTL expected max interval, got %v", got)
	}
	if got := computeSessionSweepInterval(30 * time.Millisecond); got != minSessionSweepInterval {
		t.Fatalf("tiny TTL expected min interval, got %v", got)
	}
	if got := computeSessionSweepInterval(10 * time.Minute); got != maxSessionSweepInterval {
		t.Fatalf("large TTL expected max interval, got %v", got)
	}

	o := &Orchestrator{
		agents: map[string]*AgentRecord{"a1": {ID: "a1", Name: "Worker", Status: "idle"}},
	}
	gen1 := o.setTurnCancel("th-1", func() {})
	gen2 := o.setTurnCancel("th-1", func() {})
	o.clearTurnCancelIfMatch("th-1", gen1)
	o.mu.Lock()
	_, stillPresent := o.turnCancels["th-1"]
	o.mu.Unlock()
	if !stillPresent {
		t.Fatal("stale gen1 must not delete gen2 cancel func")
	}
	o.clearTurnCancelIfMatch("th-1", gen2)

	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				g := o.setTurnCancel("th-race", func() {})
				o.mu.Lock()
				o.beginAgentTurnLocked("a1", "th-race")
				o.endAgentTurnLocked("a1", "th-race")
				o.mu.Unlock()
				o.clearTurnCancelIfMatch("th-race", g)
			}
		}(i)
	}
	wg.Wait()
	if o.agents["a1"].activeTurnCount != 0 || o.agents["a1"].Status != "idle" {
		t.Fatalf("expected clean idle status after concurrent turns, got count=%d status=%s", o.agents["a1"].activeTurnCount, o.agents["a1"].Status)
	}
}

func TestBuildDiagnosticsReportSanitizesAllSecrets(t *testing.T) {
	tmp := t.TempDir()
	engStore := config.NewEngineConfigStore(tmp)
	_ = engStore.Save(&config.EnginesFile{
		Engines: []config.CustomEngineConfig{{
			ID: "custom-api", DisplayName: "Custom", Kind: protocol.EngineKindAPIOpenAI, Enabled: true,
			APIKey: "sk-super-secret-apikey-999", Env: map[string]string{"MY_TOKEN": "env-secret-tok-888"},
		}},
	})
	o := &Orchestrator{
		dataDir:         tmp,
		startedAt:       time.Now().Add(-time.Minute),
		syncDeviceToken: "dev-tok-secret-777",
		ipcSrv:          &localIPCServer{token: "ipc-tok-secret-666"},
		engineStore:     engStore,
		agents:          map[string]*AgentRecord{},
		threads:         map[string]*ThreadRecord{},
		sessions:        map[string]*activeSession{},
		recentErrors:    diagnostics.NewErrorRing(10),
	}
	o.recentErrors.Record("sync", "ERR", "failed with dev-tok-secret-777 ipc-tok-secret-666 sk-super-secret-apikey-999 env-secret-tok-888")
	rep := o.BuildDiagnosticsReport("test")
	raw, _ := json.Marshal(rep)
	out := string(raw)
	for _, secret := range []string{"dev-tok-secret-777", "ipc-tok-secret-666", "sk-super-secret-apikey-999", "env-secret-tok-888"} {
		if strings.Contains(out, secret) {
			t.Fatalf("secret %q leaked into diagnostics report: %s", secret, out)
		}
	}
}
