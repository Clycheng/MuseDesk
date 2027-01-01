package orchestrator

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func setupEvolutionDraftTestOrch(t *testing.T) (*Orchestrator, string, string, *[]protocol.Envelope, *sync.Mutex) {
	t.Helper()
	tmp := t.TempDir()
	wsRoot := filepath.Join(tmp, "ws-alpha")
	homeDir := filepath.Join(tmp, "home")
	_ = os.MkdirAll(wsRoot, 0o755)
	var mu sync.Mutex
	var sent []protocol.Envelope
	o := New("hst_draft", filepath.Join(tmp, "data"), wsRoot, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		sent = append(sent, env)
		mu.Unlock()
	})
	t.Cleanup(func() { _ = o.Close() })
	o.skills = &skillhub.Hub{HomeDir: homeDir}
	if err := o.store.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_alpha", Name: "AlphaSecretProj", RootPath: wsRoot}); err != nil {
		t.Fatalf("UpsertWorkspace: %v", err)
	}
	return o, wsRoot, homeDir, &sent, &mu
}

func lastEvolutionResult(sent *[]protocol.Envelope, mu *sync.Mutex) map[string]any {
	mu.Lock()
	defer mu.Unlock()
	for i := len(*sent) - 1; i >= 0; i-- {
		if (*sent)[i].Type == "evolution.drafts.action.result" {
			return (*sent)[i].Body
		}
	}
	return nil
}

func extractDraftID(res map[string]any) string {
	switch d := res["draft"].(type) {
	case *storage.EvolutionDraftRow:
		if d != nil {
			return d.ID
		}
	case storage.EvolutionDraftRow:
		return d.ID
	}
	return ""
}

func extractDraftRow(res map[string]any) *storage.EvolutionDraftRow {
	if d, ok := res["draft"].(*storage.EvolutionDraftRow); ok {
		return d
	}
	return nil
}

func TestEvolutionDraftsThresholdApproveRollbackAndGuards(t *testing.T) {
	o, wsRoot, homeDir, sent, mu := setupEvolutionDraftTestOrch(t)
	recordBody := map[string]any{
		"workspaceId": "ws_alpha", "sourceKind": "owner_correction", "title": "Go Race Guard",
		"triggerCond": "提交 Go 并发改动前", "rootCause": "未运行 race 检测导致数据竞争",
		"correctAction": "提交前执行全量竞态测试", "verifyCmd": "go test -race ./...",
	}
	// 1st hit: recorded only, NO draft created.
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: recordBody})
	if res := lastEvolutionResult(sent, mu); res == nil || res["thresholdReached"] != false || extractDraftRow(res) != nil {
		t.Fatalf("1st hit should not distill draft: %+v", res)
	}
	// 2nd hit: reaches threshold >= 2 and creates 4-part pending draft (never writes disk).
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: recordBody})
	res2 := lastEvolutionResult(sent, mu)
	draftID := extractDraftID(res2)
	if res2 == nil || res2["thresholdReached"] != true || draftID == "" {
		t.Fatalf("2nd hit should distill draft: %+v", res2)
	}
	// Member origin MUST be silently rejected.
	mu.Lock()
	beforeCount := len(*sent)
	mu.Unlock()
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": draftID, "memberOrigin": true}})
	mu.Lock()
	afterCount := len(*sent)
	mu.Unlock()
	if afterCount != beforeCount {
		t.Fatalf("memberOrigin should be rejected without sending response")
	}
	// Path traversal slug & unconfirmed global scope MUST be rejected.
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": draftID, "slug": "../escape"}})
	if res := lastEvolutionResult(sent, mu); res["ok"] != false {
		t.Fatalf("path traversal slug must fail: %+v", res)
	}
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": draftID, "targetScope": "global"}})
	if res := lastEvolutionResult(sent, mu); res["ok"] != false {
		t.Fatalf("global scope without confirm must fail: %+v", res)
	}
	// Default workspace skill approve writes inside <wsRoot>/.musedesk/skills/<slug>/SKILL.md and never touches global SharedDir.
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": draftID}})
	approved := extractDraftRow(lastEvolutionResult(sent, mu))
	if approved == nil || !strings.HasPrefix(approved.AppliedPath, filepath.Join(wsRoot, ".musedesk", "skills")) {
		t.Fatalf("workspace skill approve failed: %+v", approved)
	}
	raw, err := os.ReadFile(approved.AppliedPath)
	if err != nil || !strings.Contains(string(raw), "## 触发条件") || !strings.Contains(string(raw), "## 验证命令") {
		t.Fatalf("missing 4-part SKILL.md content: err=%v raw=%q", err, string(raw))
	}
	if _, err := os.Stat(filepath.Join(homeDir, ".agents", "skills")); !os.IsNotExist(err) {
		t.Fatalf("workspace approve must not touch global ~/.agents/skills")
	}
	// 1-click atomic rollback deletes newly created file and sets rolled_back.
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.rollback", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": draftID}})
	if rb := extractDraftRow(lastEvolutionResult(sent, mu)); rb == nil || rb.Status != storage.EvolutionDraftStatusRolledBack {
		t.Fatalf("rollback failed: %+v", rb)
	}
	if _, err := os.Stat(approved.AppliedPath); !os.IsNotExist(err) {
		t.Fatalf("rollback should delete newly created file, stat err=%v", err)
	}
}

func TestEvolutionAgentsRollbackGlobalSanitizeAndRace(t *testing.T) {
	o, wsRoot, homeDir, sent, mu := setupEvolutionDraftTestOrch(t)
	agentsPath := filepath.Join(wsRoot, "AGENTS.md")
	origAgents := "# Existing Rules\nKeep clean.\n"
	if err := os.WriteFile(agentsPath, []byte(origAgents), 0o644); err != nil {
		t.Fatalf("write AGENTS.md: %v", err)
	}
	// Workflow reject hook x2 distills a draft, approve to AGENTS.md, then rollback restores exact previous content.
	o.recordEvolutionWorkflowRejectFeedback("ws_alpha", "代码审查", "缺少并发测试")
	o.recordEvolutionWorkflowRejectFeedback("ws_alpha", "代码审查", "缺少并发测试")
	drafts, pending, err := o.store.ListEvolutionDrafts("ws_alpha")
	if err != nil || pending != 1 || len(drafts) != 1 {
		t.Fatalf("workflow reject x2 should produce 1 draft: pending=%d len=%d err=%v", pending, len(drafts), err)
	}
	// Concurrent approve race: exactly one succeeds, no race detector issues.
	var wg sync.WaitGroup
	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": drafts[0].ID, "targetKind": "agents_rule"}})
		}()
	}
	wg.Wait()
	updatedAgents, _ := os.ReadFile(agentsPath)
	if !strings.Contains(string(updatedAgents), "<!-- musedesk:evolution:"+drafts[0].ID+" -->") {
		t.Fatalf("AGENTS.md missing bounded marker: %q", string(updatedAgents))
	}
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.rollback", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": drafts[0].ID}})
	if restored, _ := os.ReadFile(agentsPath); string(restored) != origAgents {
		t.Fatalf("rollback must restore exact prior AGENTS.md: got %q want %q", string(restored), origAgents)
	}
	// Global sanitization blocks paths, secrets, internal hosts, and workspace name.
	if v := ValidateGlobalEvolutionSanitized("check /Users/alice/repo sk-secret123 fe5 AlphaSecretProj", "AlphaSecretProj", wsRoot); len(v) < 4 {
		t.Fatalf("expected >=4 sanitization violations, got %v", v)
	}
	// Clean global skill with confirmGlobalSanitized=true succeeds.
	cleanBody := map[string]any{"workspaceId": "ws_alpha", "title": "Clean Global Rule", "triggerCond": "写接口时", "rootCause": "缺少输入校验", "correctAction": "先校验必填参数", "verifyCmd": "运行单测"}
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: cleanBody})
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.lesson.record", Body: cleanBody})
	cleanID := extractDraftID(lastEvolutionResult(sent, mu))
	o.handleIncomingEvolutionDrafts(protocol.Envelope{Type: "evolution.drafts.approve", Body: map[string]any{"workspaceId": "ws_alpha", "draftId": cleanID, "targetScope": "global", "confirmGlobalSanitized": true}})
	if g := extractDraftRow(lastEvolutionResult(sent, mu)); g == nil || !strings.HasPrefix(g.AppliedPath, filepath.Join(homeDir, ".agents", "skills")) {
		t.Fatalf("clean global skill approve failed: %+v", g)
	}
}
