package orchestrator

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestTeamScopeSplit_NormalizeScopeAndSanitizers(t *testing.T) {
	badActors := []*protocol.TeamActor{
		nil,
		{Role: protocol.ActorRoleOwner, ScopeType: protocol.TeamScopeGroup, ScopeID: "grp-1"},
		{Role: protocol.ActorRoleMember, ScopeType: protocol.TeamScopeGroup, ScopeID: ""},
		{Role: protocol.ActorRoleMember, ScopeType: protocol.TeamScopeGroup, ScopeID: "all"},
		{Role: protocol.ActorRoleMember, ScopeType: protocol.TeamScopeWorkspace, ScopeID: storage.LegacySharedWSID},
		{Role: protocol.ActorRoleMember, ScopeType: "invalid", ScopeID: "ws_1"},
	}
	for i, a := range badActors {
		if _, _, ok := normalizeAuthorizedMemberScope(a); ok {
			t.Fatalf("case %d: expected actor %+v rejected", i, a)
		}
	}
	if st, sid, ok := normalizeAuthorizedMemberScope(&protocol.TeamActor{
		Role: protocol.ActorRoleMember, ScopeType: " GROUP ", ScopeID: " grp-1 ",
	}); !ok || st != protocol.TeamScopeGroup || sid != "grp-1" {
		t.Fatalf("unexpected group scope: %q %q %v", st, sid, ok)
	}
	if st, sid, ok := normalizeAuthorizedMemberScope(&protocol.TeamActor{
		Role: protocol.ActorRoleMember, ScopeType: "workspace", ScopeID: "ws_alpha",
	}); !ok || st != protocol.TeamScopeWorkspace || sid != "ws_alpha" {
		t.Fatalf("unexpected workspace scope: %q %q %v", st, sid, ok)
	}

	origAgent := &AgentRecord{
		ID: "ag1", WorkspacePath: "/secret/ws", TrustedRelayTargets: []string{"ag2"},
		IsPlatformAdmin: true, Profile: &protocol.AgentProfile{Instructions: "secret prompt"},
	}
	safeAgent := sanitizeAgentForMember(origAgent)
	if safeAgent.WorkspacePath != "" || safeAgent.TrustedRelayTargets != nil || safeAgent.IsPlatformAdmin || safeAgent.Profile.Instructions != "" {
		t.Fatalf("sanitizeAgentForMember leaked fields: %+v", safeAgent)
	}
	if origAgent.Profile.Instructions != "secret prompt" {
		t.Fatal("sanitizeAgentForMember mutated original profile")
	}

	safeThread := sanitizeThreadForMember(&ThreadRecord{
		ID: "grp-1", WorkspacePath: "/secret", SourceSessionID: "sess-1",
		NativeRefs: map[string]string{"a": "b"}, SyncedCounts: map[string]int{"a": 1},
	})
	if safeThread.WorkspacePath != "" || safeThread.SourceSessionID != "" || safeThread.NativeRefs != nil || safeThread.SyncedCounts != nil {
		t.Fatalf("sanitizeThreadForMember leaked fields: %+v", safeThread)
	}
	safeDoc := sanitizeDocForMember(storage.SharedDocRow{ID: "d1", SourcePath: "/a", MirrorPath: "/b"})
	if safeDoc.SourcePath != "" || safeDoc.MirrorPath != "" {
		t.Fatalf("sanitizeDocForMember leaked paths: %+v", safeDoc)
	}
	safeWS := sanitizeWorkspaceForMember(storage.WorkspaceRow{
		ID: "ws_1", RootPath: "/r", GitCommonDir: "/g", GitAuthorName: "n", GitAuthorEmail: "e", AllowedRoots: []string{"/r"},
	})
	if safeWS.RootPath != "" || safeWS.GitCommonDir != "" || safeWS.GitAuthorName != "" || safeWS.GitAuthorEmail != "" || safeWS.AllowedRoots != nil {
		t.Fatalf("sanitizeWorkspaceForMember leaked fields: %+v", safeWS)
	}
}

func TestTeamScopeSplit_MemberPromptGuardAndOriginHelpers(t *testing.T) {
	ownerMeta := withMemberOrigin(a2aTurnMeta{}, false, false)
	if ownerMeta.MemberOrigin || applyMemberTurnPromptGuard("hello", ownerMeta) != "hello" {
		t.Fatal("owner prompt should not be guarded")
	}
	memberMeta := withMemberOrigin(a2aTurnMeta{}, false, true)
	guarded := applyMemberTurnPromptGuard("hello", memberMeta)
	note := strings.TrimSpace(protocol.MemberOriginSafetyNote)
	if !strings.Contains(guarded, note) || !strings.HasSuffix(guarded, "hello") {
		t.Fatalf("unexpected guarded prompt: %q", guarded)
	}
	if applyMemberTurnPromptGuard(guarded, memberMeta) != guarded {
		t.Fatal("applyMemberTurnPromptGuard must be idempotent")
	}
	if applyMemberTurnPromptGuard("   ", memberMeta) != note {
		t.Fatal("empty member prompt should return safety note")
	}
	if batchHasMemberOrigin([]QueuedMessage{{SenderRole: protocol.ActorRoleOwner}}) {
		t.Fatal("owner batch must not be marked member origin")
	}
	if !batchHasMemberOrigin([]QueuedMessage{{SenderRole: protocol.ActorRoleMember, SenderName: "Alice"}}) {
		t.Fatal("member batch should be detected")
	}
	if got := formatBatchPromptLine(QueuedMessage{MemberOrigin: true, SenderName: "Alice"}, "hi"); !strings.Contains(got, "Alice") {
		t.Fatalf("formatBatchPromptLine did not tag member sender: %q", got)
	}
}

func TestTeamScopeSplit_FailClosedWhitelistAndConcurrentActiveTurn(t *testing.T) {
	var mu sync.Mutex
	var emitted []protocol.Envelope
	o := &Orchestrator{
		threads: map[string]*ThreadRecord{
			"dm-ag1": {ID: "dm-ag1", Type: "dm"},
			"grp-ok": {ID: "grp-ok", Type: "group"},
		},
		activeTurns: map[string]*activeTurnState{
			sessionKey("grp-ok", "ag1"): {AgentID: "ag1", MemberOrigin: true},
		},
		emit: func(env protocol.Envelope) {
			mu.Lock()
			emitted = append(emitted, env)
			mu.Unlock()
		},
	}
	actor := &protocol.TeamActor{Role: protocol.ActorRoleMember, ClientID: "cli_m1", ScopeType: protocol.TeamScopeGroup, ScopeID: "grp-ok"}
	o.handleIncomingMemberEnvelope(context.Background(), protocol.Envelope{Type: "agent.create", ThreadID: "grp-ok"}, actor)
	o.handleIncomingMemberEnvelope(context.Background(), protocol.Envelope{Type: "thread.messages.fetch", ThreadID: "dm-ag1"}, actor)

	mu.Lock()
	gotCount := len(emitted)
	for i, ev := range emitted {
		if ev.Type != "error" || ev.Body["code"] != protocol.CodeForbiddenForMember || ev.TargetClientID != "cli_m1" {
			t.Fatalf("event %d not fail-closed 403: %+v", i, ev)
		}
	}
	mu.Unlock()
	if gotCount != 2 {
		t.Fatalf("expected 2 fail-closed 403 envelopes, got %d", gotCount)
	}

	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if !o.isActiveTurnMemberOrigin("grp-ok", "ag1") || !o.isActiveTurnMemberOrigin("", "ag1") || o.isActiveTurnMemberOrigin("dm-ag1", "ag1") {
				t.Errorf("isActiveTurnMemberOrigin mismatch")
			}
		}()
	}
	wg.Wait()
}
