package orchestrator

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestEvolutionDraftsCrossWorkspaceSameFingerprintAndSafeRollback(t *testing.T) {
	o, wsA, _, sent, mu := setupEvolutionDraftTestOrch(t)
	wsB := filepath.Join(filepath.Dir(wsA), "ws-beta")
	_ = os.MkdirAll(wsB, 0o755)
	if err := o.store.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_beta", Name: "BetaProj", RootPath: wsB}); err != nil {
		t.Fatalf("UpsertWorkspace ws_beta: %v", err)
	}

	// [P1-1] Same negative feedback in ws_alpha and ws_beta MUST produce distinct draft IDs and never collide.
	for _, wsID := range []string{"ws_alpha", "ws_beta"} {
		body := map[string]any{
			"workspaceId": wsID, "title": "Same Rule", "triggerCond": "提交前",
			"rootCause": "缺少校验", "correctAction": "补齐校验", "verifyCmd": "go test",
		}
		o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: body})
		o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: body})
	}
	da, pa, errA := o.store.ListEvolutionDrafts("ws_alpha")
	db, pb, errB := o.store.ListEvolutionDrafts("ws_beta")
	if errA != nil || errB != nil || pa != 1 || pb != 1 || len(da) != 1 || len(db) != 1 || da[0].ID == db[0].ID {
		t.Fatalf("cross-workspace same fingerprint collision: a=%+v b=%+v", da, db)
	}

	// [P1-2a] Sequential AGENTS.md approve (A then B) + manual edit -> rolling back A surgically removes ONLY A.
	agentsPath := filepath.Join(wsA, "AGENTS.md")
	_ = os.WriteFile(agentsPath, []byte("# Base\n"), 0o644)
	body2 := map[string]any{
		"workspaceId": "ws_alpha", "title": "Rule Two", "triggerCond": "发布前",
		"rootCause": "漏检门禁", "correctAction": "跑全量门禁", "verifyCmd": "make check",
	}
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: body2})
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: body2})
	draftB := extractDraftID(lastEvolutionResult(sent, mu))
	draftA := da[0].ID

	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": draftA, "targetKind": "agents_rule"}})
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": draftB, "targetKind": "agents_rule"}})
	cur, _ := os.ReadFile(agentsPath)
	_ = os.WriteFile(agentsPath, append(cur, []byte("\n# Manual Note\n")...), 0o644)

	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.rollback", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": draftA}})
	if res := lastEvolutionResult(sent, mu); res["ok"] != true {
		t.Fatalf("surgical AGENTS rollback should succeed: %+v", res)
	}
	afterAgents, _ := os.ReadFile(agentsPath)
	if strings.Contains(string(afterAgents), draftA) || !strings.Contains(string(afterAgents), draftB) || !strings.Contains(string(afterAgents), "# Manual Note") {
		t.Fatalf("surgical rollback corrupted other blocks or manual edit: %q", string(afterAgents))
	}

	// [P1-2b] Skill modified manually after approve -> rollback MUST fail-closed without overwriting user edits.
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_beta", "draftId": db[0].ID, "targetKind": "skill"}})
	appliedSkill := extractDraftRow(lastEvolutionResult(sent, mu)).AppliedPath
	userEdit := "# Hand Edited Skill\nDo not lose me.\n"
	_ = os.WriteFile(appliedSkill, []byte(userEdit), 0o644)
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.rollback", Body: map[string]any{"workspaceId": "ws_beta", "draftId": db[0].ID}})
	if res := lastEvolutionResult(sent, mu); res["ok"] != false {
		t.Fatalf("modified skill rollback must fail-closed: %+v", res)
	}
	if still, _ := os.ReadFile(appliedSkill); string(still) != userEdit {
		t.Fatalf("fail-closed rollback must preserve user edit, got %q", string(still))
	}
}

func TestEvolutionDraftsCloudSandboxGuards(t *testing.T) {
	o, _, homeDir, sent, mu := setupEvolutionDraftTestOrch(t)
	sandboxRoot := t.TempDir()
	inSandbox := filepath.Join(sandboxRoot, "proj")
	_ = os.MkdirAll(inSandbox, 0o755)
	_ = o.store.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_cloud", Name: "CloudWS", RootPath: inSandbox})
	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	t.Setenv("MUSEDESK_CLOUD_WORKSPACE_ROOT", sandboxRoot)

	// [P1-3a] Workspace outside sandbox root MUST be rejected.
	outsideBody := map[string]any{"workspaceId": "ws_alpha", "title": "Out", "triggerCond": "a", "rootCause": "b", "correctAction": "c"}
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: outsideBody})
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: outsideBody})
	outID := extractDraftID(lastEvolutionResult(sent, mu))
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": outID}})
	if res := lastEvolutionResult(sent, mu); res["ok"] != false {
		t.Fatalf("outside-sandbox workspace approve must fail: %+v", res)
	}

	// [P1-3b] Global scope MUST be rejected in cloud sandbox even with confirmGlobalSanitized=true.
	inBody := map[string]any{"workspaceId": "ws_cloud", "title": "InRule", "triggerCond": "写接口", "rootCause": "漏校验", "correctAction": "加校验"}
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: inBody})
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: inBody})
	inID := extractDraftID(lastEvolutionResult(sent, mu))
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_cloud", "draftId": inID, "targetScope": "global", "confirmGlobalSanitized": true}})
	if res := lastEvolutionResult(sent, mu); res["ok"] != false {
		t.Fatalf("cloud sandbox global skill approve must be blocked: %+v", res)
	}
	if _, err := os.Stat(filepath.Join(homeDir, ".agents", "skills")); !os.IsNotExist(err) {
		t.Fatalf("cloud sandbox must never create global skills dir")
	}
	// Workspace-scoped approve inside sandbox root succeeds cleanly.
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_cloud", "draftId": inID}})
	if res := lastEvolutionResult(sent, mu); res["ok"] != true {
		t.Fatalf("cloud sandbox in-root workspace approve should succeed: %+v", res)
	}
}
