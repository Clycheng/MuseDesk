package orchestrator

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type capturedEnvelopes struct {
	mu   sync.Mutex
	list []protocol.Envelope
}

func (c *capturedEnvelopes) push(env protocol.Envelope) {
	if raw, err := json.Marshal(env); err == nil {
		var decoded protocol.Envelope
		if json.Unmarshal(raw, &decoded) == nil {
			c.mu.Lock()
			c.list = append(c.list, decoded)
			c.mu.Unlock()
		}
	}
}

func (c *capturedEnvelopes) last(typ string) (protocol.Envelope, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for i := len(c.list) - 1; i >= 0; i-- {
		if c.list[i].Type == typ {
			return c.list[i], true
		}
	}
	return protocol.Envelope{}, false
}

func newBundleTestOrchestrator(t *testing.T) (*Orchestrator, *capturedEnvelopes) {
	t.Helper()
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	defaultDir := filepath.Join(tmp, ".musedesk", "general")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(defaultDir, 0o755)
	cap := &capturedEnvelopes{}
	orch := New("h_bundle_test", dataDir, defaultDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
	}, nil, cap.push)
	t.Cleanup(func() { _ = orch.Close() })
	return orch, cap
}

func TestWorkspaceRulesIsolationGeneralAndAutoInjection(t *testing.T) {
	dirA := t.TempDir()
	dirB := t.TempDir()
	orch, sent := newBundleTestOrchestrator(t)

	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_a", Name: "Space A", RootPath: dirA, DefaultEngine: "claude"})
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_b", Name: "Space B", RootPath: dirB, DefaultEngine: "claude"})

	agA1 := orch.CreateAgentWithOptions(CreateAgentOptions{Name: "A1", Role: "Dev", Engine: protocol.EngineClaude, WorkspacePath: dirA})
	agA2 := orch.CreateAgentWithOptions(CreateAgentOptions{Name: "A2", Role: "QA", Engine: protocol.EngineClaude, WorkspacePath: dirA})
	agB := orch.CreateAgentWithOptions(CreateAgentOptions{Name: "B1", Role: "Dev", Engine: protocol.EngineClaude, WorkspacePath: dirB})
	agGen := orch.CreateAgentWithOptions(CreateAgentOptions{Name: "Gen1", Role: "Ops", Engine: protocol.EngineClaude, WorkspacePath: GeneralWorkspaceKey})
	grpA := orch.CreateGroup("Group A", []string{agA1.ID, agA2.ID}, agA1.ID, dirA)

	// 1. Reject invalid scopes ("all", "ws_shared").
	orch.handleWorkspaceRulesUpsert(map[string]any{"workspaceId": "all", "content": "禁止全局混读"})
	if ev, ok := sent.last("workspace.rules.upsert.result"); !ok || ev.Body["ok"] != false {
		t.Fatalf("expected all scope rejected, got %+v", ev.Body)
	}
	orch.handleWorkspaceRulesUpsert(map[string]any{"workspaceId": "ws_shared", "content": "禁止共享混读"})
	if ev, ok := sent.last("workspace.rules.upsert.result"); !ok || ev.Body["ok"] != false {
		t.Fatalf("expected ws_shared rejected, got %+v", ev.Body)
	}

	// 2. Add distinct rules in ws_a, ws_b, and __general__.
	orch.handleWorkspaceRulesUpsert(map[string]any{"workspaceId": "ws_a", "content": "RULE_ALPHA_ONLY_FOR_WS_A"})
	evA, _ := sent.last("workspace.rules.upsert.result")
	if evA.Body["ok"] != true {
		t.Fatalf("ws_a upsert failed: %+v", evA.Body)
	}
	itemMap := evA.Body["item"].(map[string]any)
	itemAID := itemMap["id"].(string)

	orch.handleWorkspaceRulesUpsert(map[string]any{"workspaceId": "ws_b", "content": "RULE_BETA_ONLY_FOR_WS_B"})
	orch.handleWorkspaceRulesUpsert(map[string]any{"workspaceId": storage.GeneralWorkspaceID, "content": "RULE_GENERAL_ONLY_FOR_GENERAL"})

	// 3. Auto-injection into all DMs & groups in ws_a, zero cross-leak with ws_b and __general__.
	ctxA1 := orch.BuildAntiAmnesiaContext("dm-"+agA1.ID, "")
	ctxGrpA := orch.BuildAntiAmnesiaContext(grpA.ID, "")
	ctxB := orch.BuildAntiAmnesiaContext("dm-"+agB.ID, "")
	ctxGen := orch.BuildAntiAmnesiaContext("dm-"+agGen.ID, "")

	for label, body := range map[string]string{"dm-A1": ctxA1, "grp-A": ctxGrpA} {
		if !strings.Contains(body, "RULE_ALPHA_ONLY_FOR_WS_A") {
			t.Fatalf("%s missing ws_a rule:\n%s", label, body)
		}
		if strings.Contains(body, "RULE_BETA_ONLY_FOR_WS_B") || strings.Contains(body, "RULE_GENERAL_ONLY_FOR_GENERAL") {
			t.Fatalf("%s leaked other workspace rule:\n%s", label, body)
		}
	}
	if !strings.Contains(ctxB, "RULE_BETA_ONLY_FOR_WS_B") || strings.Contains(ctxB, "RULE_ALPHA_ONLY_FOR_WS_A") || strings.Contains(ctxB, "RULE_GENERAL_ONLY_FOR_GENERAL") {
		t.Fatalf("ws_b isolation violated:\n%s", ctxB)
	}
	if !strings.Contains(ctxGen, "RULE_GENERAL_ONLY_FOR_GENERAL") || strings.Contains(ctxGen, "RULE_ALPHA_ONLY_FOR_WS_A") || strings.Contains(ctxGen, "RULE_BETA_ONLY_FOR_WS_B") {
		t.Fatalf("__general__ isolation violated:\n%s", ctxGen)
	}

	// 4. Cross-workspace edit/status/delete MUST be denied.
	orch.handleWorkspaceRulesUpsert(map[string]any{"workspaceId": "ws_b", "id": itemAID, "content": "TAMPERED"})
	if ev, _ := sent.last("workspace.rules.upsert.result"); ev.Body["ok"] != false {
		t.Fatalf("cross-workspace upsert should fail: %+v", ev.Body)
	}
	orch.handleWorkspaceRulesSetStatus(map[string]any{"workspaceId": "ws_b", "id": itemAID, "status": "archived"})
	if ev, _ := sent.last("workspace.rules.setStatus.result"); ev.Body["ok"] != false {
		t.Fatalf("cross-workspace setStatus should fail: %+v", ev.Body)
	}
	orch.handleWorkspaceRulesDelete(map[string]any{"workspaceId": "ws_b", "id": itemAID})
	if ev, _ := sent.last("workspace.rules.delete.result"); ev.Body["ok"] != false {
		t.Fatalf("cross-workspace delete should fail: %+v", ev.Body)
	}

	// 5. Archiving in ws_a removes rule from BuildAntiAmnesiaContext; re-activating restores it.
	orch.handleWorkspaceRulesSetStatus(map[string]any{"workspaceId": "ws_a", "id": itemAID, "status": "archived"})
	if ev, _ := sent.last("workspace.rules.setStatus.result"); ev.Body["ok"] != true {
		t.Fatalf("archive failed: %+v", ev.Body)
	}
	if ctxAfterArchive := orch.BuildAntiAmnesiaContext("dm-"+agA1.ID, ""); strings.Contains(ctxAfterArchive, "RULE_ALPHA_ONLY_FOR_WS_A") {
		t.Fatalf("archived rule must not be injected:\n%s", ctxAfterArchive)
	}
	orch.handleWorkspaceRulesSetStatus(map[string]any{"workspaceId": "ws_a", "id": itemAID, "status": "active"})
	if ctxAfterRestore := orch.BuildAntiAmnesiaContext("dm-"+agA1.ID, ""); !strings.Contains(ctxAfterRestore, "RULE_ALPHA_ONLY_FOR_WS_A") {
		t.Fatalf("reactivated rule should be injected again:\n%s", ctxAfterRestore)
	}
	orch.handleWorkspaceRulesDelete(map[string]any{"workspaceId": "ws_a", "id": itemAID})
	if ctxAfterDelete := orch.BuildAntiAmnesiaContext("dm-"+agA1.ID, ""); strings.Contains(ctxAfterDelete, "RULE_ALPHA_ONLY_FOR_WS_A") {
		t.Fatalf("deleted rule must not be injected:\n%s", ctxAfterDelete)
	}
}

func TestTeamBundleImportAtomicSecurityAndDuplicateHandling(t *testing.T) {
	dirA := t.TempDir()
	orch, sent := newBundleTestOrchestrator(t)
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_target", Name: "Target WS", RootPath: dirA, DefaultEngine: "claude"})
	orch.mu.Lock()
	orch.lastEngines = []protocol.EngineStatus{{Engine: protocol.EngineClaude, Installed: true, LoggedIn: true}}
	orch.mu.Unlock()

	existing := orch.CreateAgentWithOptions(CreateAgentOptions{Name: "架构师", Role: "原班成员", Engine: protocol.EngineClaude, WorkspacePath: dirA})
	origAgentCount := len(orch.agents)
	origThreadCount := len(orch.threads)

	// 1. Oversized bundle (> 256 KB) MUST be rejected with zero SQLite side effects.
	orch.handleTeamBundleImport(context.Background(), map[string]any{
		"workspaceId": "ws_target",
		"bundle": map[string]any{
			"schemaVersion": 1, "kind": "musedesk.team_bundle", "bundleName": "太大了",
			"description": strings.Repeat("a", 260*1024),
			"agents":      []map[string]any{{"localRef": "a1", "name": "A", "role": "R"}},
		},
	})
	if ev, _ := sent.last("team.bundle.import.result"); ev.Body["ok"] != false {
		t.Fatalf("expected oversized bundle rejected: %+v", ev.Body)
	}
	if len(orch.agents) != origAgentCount || len(orch.threads) != origThreadCount {
		t.Fatalf("oversized bundle must leave zero partial records")
	}

	// 2. Broken memberRef MUST fail pre-validation with ZERO partial agents created.
	orch.handleTeamBundleImport(context.Background(), map[string]any{
		"workspaceId": "ws_target",
		"bundle": map[string]any{
			"schemaVersion": 1, "kind": "musedesk.team_bundle", "bundleName": "断链包",
			"agents": []map[string]any{{"localRef": "a1", "name": "孤立成员", "role": "Dev"}},
			"groups": []map[string]any{{"name": "坏群", "memberRefs": []string{"a1", "missing_ref"}, "leadRef": "a1"}},
		},
	})
	if ev, _ := sent.last("team.bundle.import.result"); ev.Body["ok"] != false {
		t.Fatalf("expected broken memberRef rejected: %+v", ev.Body)
	}
	if len(orch.agents) != origAgentCount {
		t.Fatalf("failed pre-validation must create 0 agents, got %d vs %d", len(orch.agents), origAgentCount)
	}

	// 3. Valid bundle with malicious fields (isPlatformAdmin, path traversal boundSkills, untrusted workspacePath)
	orch.handleTeamBundleImport(context.Background(), map[string]any{
		"workspaceId":   "ws_target",
		"workspacePath": "/etc/passwd",
		"bundle": map[string]any{
			"schemaVersion": 1,
			"kind":          "musedesk.team_bundle",
			"bundleName":    "内容生产班底",
			"agents": []map[string]any{
				{
					"localRef": "lead", "name": "架构师", "role": "主笔", "permissionMode": "invalid_root",
					"isPlatformAdmin": true, "trustedRelayTargets": []string{"g_evil"},
					"profile": map[string]any{
						"summary":     "负责方案",
						"boundSkills": []string{"prd-spec-writer", "../etc/passwd", "/Users/alice/evil"},
					},
				},
				{
					"localRef": "rev", "name": "审稿官", "role": "评审", "permissionMode": "readonly",
					"profile": map[string]any{"summary": "挑刺把关"},
				},
			},
			"groups": []map[string]any{
				{
					"name": "自由讨论群", "memberRefs": []string{"lead", "rev"}, "leadRef": "lead", "relayMaxTurns": 15,
				},
				{
					"name": "流水线群", "memberRefs": []string{"lead", "rev"}, "leadRef": "lead",
					"workflow": map[string]any{
						"gateMode": "checkpoint", "maxBounces": 2,
						"steps": []map[string]any{
							{"title": "起草", "memberRef": "lead"},
							{"title": "终审", "memberRef": "rev", "isReviewStep": true, "rejectTargetStepIndex": 0},
						},
					},
				},
			},
			"workspaceRules": []map[string]any{
				{"content": "导入的班底规矩：结论先行", "locked": true},
			},
		},
	})
	ev, _ := sent.last("team.bundle.import.result")
	if ev.Body["ok"] != true {
		t.Fatalf("expected valid bundle import ok, got %+v", ev.Body)
	}
	createdAgents := ev.Body["createdAgentIds"].([]any)
	createdGroups := ev.Body["createdGroupIds"].([]any)
	warnings := ev.Body["warnings"].([]any)
	if len(createdAgents) != 2 || len(createdGroups) != 2 || int(ev.Body["importedRuleCount"].(float64)) != 1 {
		t.Fatalf("unexpected import counts: %+v", ev.Body)
	}
	if len(warnings) < 2 {
		t.Fatalf("expected warnings for invalid permission & path-traversal boundSkills, got %+v", warnings)
	}
	if orch.agents[existing.ID].Role != "原班成员" {
		t.Fatalf("existing agent was overwritten")
	}
	impLead := orch.agents[createdAgents[0].(string)]
	if impLead.Name != "架构师 (2)" || impLead.IsPlatformAdmin || len(impLead.TrustedRelayTargets) != 0 ||
		impLead.PermissionMode != protocol.PermissionAsk || impLead.WorkspacePath != dirA {
		t.Fatalf("imported agent violated security/binding invariants: %+v", impLead)
	}
	if len(impLead.Profile.BoundSkills) != 1 || impLead.Profile.BoundSkills[0] != "prd-spec-writer" {
		t.Fatalf("expected only safe skill slug preserved, got %+v", impLead.Profile.BoundSkills)
	}
	wfGroup := orch.threads[createdGroups[1].(string)]
	if wfGroup == nil || wfGroup.Workflow == nil || len(wfGroup.Workflow.Steps) != 2 || wfGroup.WorkspacePath != dirA {
		t.Fatalf("workflow group not created properly: %+v", wfGroup)
	}
	if ctxImported := orch.BuildAntiAmnesiaContext(wfGroup.ID, ""); !strings.Contains(ctxImported, "导入的班底规矩：结论先行") {
		t.Fatalf("imported workspace rule not injected into workflow group:\n%s", ctxImported)
	}

	// 4. No ready engine MUST reject cleanly with zero side effects.
	orchNoEng, sentNoEng := newBundleTestOrchestrator(t)
	orchNoEng.mu.Lock()
	orchNoEng.drivers = map[protocol.EngineID]driver.EngineDriver{}
	orchNoEng.lastEngines = nil
	orchNoEng.mu.Unlock()
	orchNoEng.handleTeamBundleImport(context.Background(), map[string]any{
		"workspaceId": storage.GeneralWorkspaceID,
		"bundle": map[string]any{
			"schemaVersion": 1, "kind": "musedesk.team_bundle", "bundleName": "无引擎包",
			"agents": []map[string]any{{"localRef": "a1", "name": "成员", "role": "Dev"}},
		},
	})
	if evNo, _ := sentNoEng.last("team.bundle.import.result"); evNo.Body["ok"] != false {
		t.Fatalf("expected no-ready-engine rejection, got %+v", evNo.Body)
	}
	if len(orchNoEng.agents) != 0 {
		t.Fatalf("no-ready-engine import must create 0 agents, got %d", len(orchNoEng.agents))
	}
}

func TestTeamBundleImportHubSecurityDowngradeMemberGuardAndMissingSkills(t *testing.T) {
	dirA := t.TempDir()
	orch, sent := newBundleTestOrchestrator(t)
	hub := &skillhub.Hub{HomeDir: t.TempDir()}
	if err := hub.EnsureOfficialSkills(); err != nil {
		t.Fatalf("EnsureOfficialSkills: %v", err)
	}
	orch.skills = hub
	_ = orch.store.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_hub", Name: "Hub Space", RootPath: dirA, DefaultEngine: "claude"})
	orch.mu.Lock()
	orch.lastEngines = []protocol.EngineStatus{{Engine: protocol.EngineClaude, Installed: true, LoggedIn: true}}
	orch.mu.Unlock()

	existing := orch.CreateAgentWithOptions(CreateAgentOptions{Name: "拉片拆解员", Role: "既有角色", Engine: protocol.EngineClaude, WorkspacePath: dirA})
	baseCount := len(orch.agents)

	// 1. memberOrigin=true via HandleIncoming MUST be rejected with zero writes.
	rawMemberReq, _ := json.Marshal(protocol.Envelope{
		Type: "team.bundle.import",
		Body: map[string]any{
			"workspaceId":  "ws_hub",
			"memberOrigin": true,
			"bundle": map[string]any{
				"schemaVersion": 1, "kind": "musedesk.team_bundle", "bundleName": "成员非法导入",
				"agents": []map[string]any{{"localRef": "a1", "name": "越权成员", "role": "Dev"}},
			},
		},
	})
	orch.HandleIncoming(context.Background(), rawMemberReq)
	if ev, ok := sent.last("team.bundle.import.result"); !ok || ev.Body["ok"] != false || !strings.Contains(stringField(ev.Body, "error"), "受邀协作成员") {
		t.Fatalf("expected memberOrigin import rejected, got ok=%v body=%+v", ok, ev.Body)
	}
	if len(orch.agents) != baseCount {
		t.Fatalf("memberOrigin import must create 0 agents, got %d vs %d", len(orch.agents), baseCount)
	}

	// 2. permissionMode="auto" and "full_access" MUST downgrade to ask with Chinese warnings,
	// missing official skills MUST append warnings without blocking import, and duplicate name gets (2).
	orch.handleTeamBundleImport(context.Background(), map[string]any{
		"workspaceId": "ws_hub",
		"bundle": map[string]any{
			"schemaVersion": 1,
			"kind":          "musedesk.team_bundle",
			"bundleName":    "短视频复刻组",
			"agents": []map[string]any{
				{
					"localRef": "m1", "name": "拉片拆解员", "role": "拆解", "permissionMode": "auto",
					"isPlatformAdmin": true,
					"profile": map[string]any{
						"summary":     "拆解镜头",
						"boundSkills": []string{"short-video-fetch", "missing-official-demo"},
					},
				},
				{
					"localRef": "m2", "name": "审稿官", "role": "审稿", "permissionMode": "full_access",
					"profile": map[string]any{
						"summary":     "把关",
						"boundSkills": []string{"editorial-critique"},
					},
				},
			},
		},
	})
	ev, ok := sent.last("team.bundle.import.result")
	if !ok || ev.Body["ok"] != true {
		t.Fatalf("expected hub import ok, got %+v", ev.Body)
	}
	createdIDs := ev.Body["createdAgentIds"].([]any)
	if len(createdIDs) != 2 {
		t.Fatalf("expected 2 created agents, got %+v", createdIDs)
	}
	ag1 := orch.agents[createdIDs[0].(string)]
	ag2 := orch.agents[createdIDs[1].(string)]
	if ag1.Name != "拉片拆解员 (2)" || ag1.PermissionMode != protocol.PermissionAsk || ag1.IsPlatformAdmin || ag1.WorkspacePath != dirA {
		t.Fatalf("ag1 violated hub downgrade/dedupe/binding invariants: %+v", ag1)
	}
	if ag2.PermissionMode != protocol.PermissionAsk || ag2.IsPlatformAdmin || ag2.WorkspacePath != dirA {
		t.Fatalf("ag2 violated hub downgrade invariants: %+v", ag2)
	}
	if orch.agents[existing.ID].Role != "既有角色" {
		t.Fatalf("existing agent was overwritten")
	}

	rawWarns := ev.Body["warnings"].([]any)
	joined := make([]string, 0, len(rawWarns))
	for _, w := range rawWarns {
		joined = append(joined, w.(string))
	}
	warnText := strings.Join(joined, "\n")
	if !strings.Contains(warnText, "成员「拉片拆解员」已按安全策略降级为手动审批") ||
		!strings.Contains(warnText, "成员「审稿官」已按安全策略降级为手动审批") {
		t.Fatalf("expected permission downgrade warnings, got:\n%s", warnText)
	}
	if !strings.Contains(warnText, "未检测到官方 Skill「missing-official-demo」") {
		t.Fatalf("expected missing official skill warning, got:\n%s", warnText)
	}
	if strings.Contains(warnText, "short-video-fetch") || strings.Contains(warnText, "editorial-critique") {
		t.Fatalf("installed official skills must not produce missing warnings, got:\n%s", warnText)
	}
}
