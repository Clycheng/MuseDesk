package orchestrator

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestA2ANormalizeTrustedAndRelayedPrompt(t *testing.T) {
	got := normalizeTrustedRelayTargets("agent-a", []string{" ", "dm-agent-a", "dm-agent-b", "grp-1", "dm-agent-b"})
	want := []string{"dm-agent-b", "grp-1"}
	if !stringSlicesEqual(got, want) {
		t.Fatalf("normalizeTrustedRelayTargets = %v, want %v", got, want)
	}

	handoff := buildRelayedTargetPrompt("调研助手", protocol.RelayModeHandoff, 1, "请完成复核", []string{"/tmp/report.md"})
	if !strings.Contains(handoff, "身份声明·正式转交") || !strings.Contains(handoff, "/tmp/report.md") || !strings.Contains(handoff, "请完成复核") {
		t.Fatalf("unexpected handoff prompt: %s", handoff)
	}
	notify := buildRelayedTargetPrompt("调研助手", protocol.RelayModeNotify, 2, "同步结论", nil)
	if !strings.Contains(notify, "身份声明·同步通知") || strings.Contains(notify, "附带产出文件") {
		t.Fatalf("unexpected notify prompt: %s", notify)
	}
}

func TestA2AExpandArtifactsGuards(t *testing.T) {
	ws := t.TempDir()
	okFile := filepath.Join(ws, "brief.md")
	if err := os.WriteFile(okFile, []byte("ok"), 0o600); err != nil {
		t.Fatal(err)
	}
	// >5 items rejected
	tooMany := []string{"a.md", "b.md", "c.md", "d.md", "e.md", "f.md"}
	if _, err := expandAndValidateA2AArtifacts(ws, tooMany); err == nil {
		t.Fatalf("expected error when artifactPaths exceeds %d", A2AMaxArtifacts)
	}
	// .env rejected
	if _, err := expandAndValidateA2AArtifacts(ws, []string{".env"}); err == nil {
		t.Fatalf("expected .env artifact to be blocked")
	}
	// Non-existent child path under symlink pointing to .git rejected
	gitDir := filepath.Join(ws, ".git")
	if err := os.MkdirAll(gitDir, 0o700); err != nil {
		t.Fatal(err)
	}
	symLink := filepath.Join(ws, "sneaky")
	if err := os.Symlink(gitDir, symLink); err != nil {
		t.Fatal(err)
	}
	if _, err := expandAndValidateA2AArtifacts(ws, []string{filepath.Join("sneaky", "future", "config")}); err == nil {
		t.Fatalf("expected non-existent child via .git symlink ancestor to be blocked")
	}
	// Valid relative & duplicate paths deduped cleanly
	paths, err := expandAndValidateA2AArtifacts(ws, []string{"brief.md", okFile, "docs/next.md"})
	if err != nil {
		t.Fatalf("expected valid artifacts, got err=%v", err)
	}
	if len(paths) != 2 {
		t.Fatalf("expected 2 deduped paths, got %v", paths)
	}
}

func TestA2AValidateRequestAndConcurrentTargetsRefundRace(t *testing.T) {
	cases := []struct {
		name string
		req  A2ASendRequest
	}{
		{"invalid_mode", A2ASendRequest{CallerThreadID: "dm-a", TargetThreadID: "dm-b", Content: "hi", Mode: "broadcast"}},
		{"empty_content", A2ASendRequest{CallerThreadID: "dm-a", TargetThreadID: "dm-b", Content: "   "}},
		{"too_long", A2ASendRequest{CallerThreadID: "dm-a", TargetThreadID: "dm-b", Content: strings.Repeat("a", A2AMaxContentRunes+1)}},
		{"missing_target", A2ASendRequest{CallerThreadID: "dm-a", TargetThreadID: "", Content: "hi"}},
		{"self_send", A2ASendRequest{CallerThreadID: "dm-a", TargetThreadID: "dm-a", Content: "hi"}},
	}
	for _, tc := range cases {
		if _, errRes := validateA2ASendRequest(tc.req); errRes == nil || errRes.OK {
			t.Fatalf("case %s expected validation failure", tc.name)
		}
	}
	in, errRes := validateA2ASendRequest(A2ASendRequest{CallerThreadID: "dm-a", CallerAgentID: "a", TargetThreadID: "dm-b", Content: "hello"})
	if errRes != nil || in.mode != protocol.RelayModeNotify {
		t.Fatalf("expected default notify mode, got mode=%q err=%+v", in.mode, errRes)
	}

	ws := t.TempDir()
	turn := &activeTurnState{ThreadID: "dm-a", AgentID: "a", SendCount: 8}
	key := sessionKey("dm-a", "a")
	o := &Orchestrator{
		agents: map[string]*AgentRecord{
			"a": {ID: "a", Name: "Alpha", WorkspacePath: ws},
			"b": {ID: "b", Name: "Beta", Role: "QA", WorkspacePath: ws},
		},
		threads: map[string]*ThreadRecord{
			"dm-a": {ID: "dm-a", Type: "dm", AgentID: "a", WorkspaceID: "ws-1", WorkspacePath: ws},
			"dm-b": {ID: "dm-b", Type: "dm", AgentID: "b", WorkspaceID: "ws-1", WorkspacePath: ws},
		},
		activeTurns: map[string]*activeTurnState{key: turn},
	}

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			targets := o.ListA2ATargets("dm-a", "a", "beta", true)
			if len(targets) != 1 || targets[0].ThreadID != "dm-b" {
				t.Errorf("unexpected targets: %+v", targets)
			}
		}()
		go func() {
			defer wg.Done()
			o.refundA2ASendSlot(key, turn)
		}()
	}
	wg.Wait()
	if turn.SendCount != 0 {
		t.Fatalf("expected SendCount=0 after 8 concurrent refunds, got %d", turn.SendCount)
	}
}
