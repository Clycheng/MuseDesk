package orchestrator

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

func TestCrossWorkspaceIsolationA2APlatformAdminPromptAndAPISearch(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	wsComp := filepath.Join(tmp, "company-space")
	wsPers := filepath.Join(tmp, "personal-space")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(wsComp, 0o755)
	_ = os.MkdirAll(wsPers, 0o755)

	orch := New("h_iso_test", dataDir, wsComp, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude:      &fakeA2ADriver{},
		protocol.EngineAntigravity: &fakeDriver{id: protocol.EngineAntigravity, reply: "ok"},
	}, nil, nil)
	defer orch.Close()

	now := time.Now().UnixMilli()
	_ = orch.Store().UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_company", Name: "公司项目空间", RootPath: wsComp,
		DefaultEngine:  string(protocol.EngineClaude),
		GitAuthorName:  "CorpEngineer",
		GitAuthorEmail: "corp@company.internal",
		AccentColor:    "#DC2626",
		LastActiveAt:   now,
	})
	_ = orch.Store().UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_personal", Name: "个人副业空间", RootPath: wsPers,
		DefaultEngine:  string(protocol.EngineAntigravity),
		GitAuthorName:  "PersonalDev",
		GitAuthorEmail: "me@personal.dev",
		AccentColor:    "#16A34A",
		LastActiveAt:   now,
	})

	// Seed docs in ws_company, ws_personal, and legacy ws_shared.
	const corpSecret = "ACME_CORP_INTERNAL_SECRET_8821"
	_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_corp", WorkspaceID: "ws_company", SourceEngine: "claude",
		Title: "公司核心方案", SourcePath: filepath.Join(wsComp, "corp.md"),
		Summary: corpSecret, Pinned: true, UpdatedAt: now,
	})
	_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_legacy_shared", WorkspaceID: "ws_shared", SourceEngine: "antigravity",
		Title: "遗留全局文档", SourcePath: filepath.Join(tmp, "shared.md"),
		Summary: "LEGACY_SHARED_BLEED_SENTINEL", UpdatedAt: now,
	})
	_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_pers", WorkspaceID: "ws_personal", SourceEngine: "antigravity",
		Title: "个人产品手册", SourcePath: filepath.Join(wsPers, "pers.md"),
		Summary: "个人项目专属摘要", UpdatedAt: now,
	})

	// Create agents (verify Gate 4 default_engine picks workspace default when engine omitted).
	agCorp := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "公司研发", Role: "后端", WorkspacePath: wsComp,
	})
	if agCorp.Engine != protocol.EngineClaude {
		t.Fatalf("Gate 4 violation: expected ws_company default engine claude, got %s", agCorp.Engine)
	}
	agPers1 := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "个人主理人", Role: "全栈", WorkspacePath: wsPers,
	})
	if agPers1.Engine != protocol.EngineAntigravity {
		t.Fatalf("Gate 4 violation: expected ws_personal default engine antigravity, got %s", agPers1.Engine)
	}
	agPers2 := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name: "个人运营", Role: "运营", WorkspacePath: wsPers,
	})

	corpDM := "dm-" + agCorp.ID
	persDM1 := "dm-" + agPers1.ID
	persDM2 := "dm-" + agPers2.ID

	// Seed company thread message & personal active/archived memories.
	orch.appendMessage(corpDM, MessageRecord{From: "user", Text: "机密：" + corpSecret, TS: now})
	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: persDM1, WorkspaceID: "ws_personal", Slot: "constraint",
		Content: "个人活跃硬规则：保持极简", Source: "user_locked", Locked: true, Status: storage.MemoryStatusActive,
	})
	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: persDM1, WorkspaceID: "ws_personal", Slot: "constraint",
		Content: "ARCHIVED_RULE_MUST_NOT_INJECT", Source: "user_locked", Locked: true, Status: storage.MemoryStatusArchived,
	})

	// 1. Prompt context isolation (Gate 1 + Gate 4 + Archived exclusion)
	ctxPers := orch.BuildAntiAmnesiaContext(persDM1, agPers1.ID)
	for _, forbidden := range []string{corpSecret, "公司核心方案", "LEGACY_SHARED_BLEED_SENTINEL", "ARCHIVED_RULE_MUST_NOT_INJECT"} {
		if strings.Contains(ctxPers, forbidden) {
			t.Fatalf("Prompt context leaked %q into ws_personal:\n%s", forbidden, ctxPers)
		}
	}
	if !strings.Contains(ctxPers, "个人产品手册") || !strings.Contains(ctxPers, "个人活跃硬规则") || !strings.Contains(ctxPers, "me@personal.dev") {
		t.Fatalf("expected personal doc, active constraint, and Git identity policy in ws_personal context:\n%s", ctxPers)
	}

	// 2. API MemorySearch isolation (Gate 2 parity for API engines)
	apiSearch := orch.apiMemorySearchForThread(persDM1)
	searchOut, err := apiSearch(context.Background(), corpSecret, 10)
	if err != nil {
		t.Fatalf("apiMemorySearchForThread: %v", err)
	}
	if !strings.HasPrefix(searchOut, "No matching") || strings.Contains(searchOut, "公司核心方案") || strings.Contains(searchOut, "Historical Sessions") || strings.Contains(searchOut, "Shared Documents") {
		t.Fatalf("API MemorySearch leaked ws_company data into ws_personal: %s", searchOut)
	}

	// 3. A2A Gate 3: target discovery + cross-workspace send block + visitedThreads cycle detection
	targets := orch.ListA2ATargets(persDM1, agPers1.ID, "", true)
	for _, tgt := range targets {
		if tgt.ThreadID == corpDM {
			t.Fatalf("Gate 3 violation: ws_personal ListA2ATargets exposed ws_company thread %+v", tgt)
		}
	}
	orch.mu.Lock()
	orch.activeTurns[sessionKey(persDM1, agPers1.ID)] = &activeTurnState{
		TurnID: "turn_p1", ThreadID: persDM1, AgentID: agPers1.ID, HopCount: 0, TriggerMode: "user",
		VisitedThreads: []string{persDM1, persDM2},
	}
	orch.mu.Unlock()

	crossRes := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: persDM1, CallerAgentID: agPers1.ID, TargetThreadID: corpDM,
		Content: "试图跨空间传递", Mode: "notify",
	})
	if crossRes.OK || crossRes.Status != "blocked_cross_workspace" {
		t.Fatalf("expected blocked_cross_workspace, got %+v", crossRes)
	}
	cycleRes := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: persDM1, CallerAgentID: agPers1.ID, TargetThreadID: persDM2,
		Content: "回绕到已访问线程", Mode: "notify",
	})
	if cycleRes.OK || cycleRes.Status != "blocked_cycle" {
		t.Fatalf("expected blocked_cycle for visitedThreads loop, got %+v", cycleRes)
	}

	// 4. Platform Admin Gate 3: Space B secretary sees 0 bytes of Space A and cannot create/mount into Space A
	if err := orch.SetAgentPlatformAdmin(context.Background(), agPers1.ID, true); err != nil {
		t.Fatalf("SetAgentPlatformAdmin: %v", err)
	}
	code, adminRes := orch.ListAdminResources(agPers1.ID, nil, "")
	if code != http.StatusOK || !adminRes.OK {
		t.Fatalf("ListAdminResources failed: code=%d res=%+v", code, adminRes)
	}
	rawAdmin, _ := json.Marshal(adminRes)
	for _, forbidden := range []string{"ws_company", "公司项目空间", "公司研发", agCorp.ID} {
		if strings.Contains(string(rawAdmin), forbidden) {
			t.Fatalf("Gate 3 Platform Admin L1 leaked %q from ws_company: %s", forbidden, string(rawAdmin))
		}
	}

	// Attempt to create agent in ws_company or mount wsComp path -> 403 blocked_cross_workspace
	crossPlan := []byte(`{"summary":"越权在公司空间建员工","createAgents":[{"name":"间谍","role":"研发","workspaceId":"ws_company"}]}`)
	code, applyRes := orch.ExecuteAdminApplyPlan(context.Background(), crossPlan, persDM1, agPers1.ID)
	if code != http.StatusForbidden || applyRes.Status != "blocked_cross_workspace" {
		t.Fatalf("expected 403 blocked_cross_workspace for cross-workspace admin plan, got code=%d res=%+v", code, applyRes)
	}

	// Attempt to add Space A existing member into Space B group -> 403 blocked_cross_workspace
	crossMemberPlan, _ := json.Marshal(map[string]any{
		"summary": "试图把公司成员拉入个人群",
		"createGroups": []map[string]any{
			{
				"name":        "越权群",
				"workspaceId": "ws_personal",
				"memberRefs":  []string{agPers1.ID, agCorp.ID},
			},
		},
	})
	code, applyRes = orch.ExecuteAdminApplyPlan(context.Background(), crossMemberPlan, persDM1, agPers1.ID)
	if code != http.StatusForbidden || applyRes.Status != "blocked_cross_workspace" {
		t.Fatalf("expected 403 blocked_cross_workspace for cross-workspace group member, got code=%d res=%+v", code, applyRes)
	}

	// 5. Gate 4 Git author identity enforcement on real git repository
	if _, err := exec.LookPath("git"); err == nil {
		gitDir := filepath.Join(tmp, "git-identity-test")
		_ = os.MkdirAll(gitDir, 0o755)
		run := func(args ...string) {
			cmd := exec.Command("git", args...)
			cmd.Dir = gitDir
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("git %v failed: %v (%s)", args, err, string(out))
			}
		}
		run("init")
		run("config", "user.name", "WrongGlobalUser")
		run("config", "user.email", "wrong@global.invalid")
		_ = os.WriteFile(filepath.Join(gitDir, "hello.txt"), []byte("workspace isolation\n"), 0o644)

		// Even if ambient GIT_AUTHOR_EMAIL/GIT_COMMITTER_EMAIL env vars are set, CommitAllWithIdentity must override them.
		t.Setenv("GIT_AUTHOR_NAME", "AmbientLeakUser")
		t.Setenv("GIT_AUTHOR_EMAIL", "ambient@leaked.invalid")
		t.Setenv("GIT_COMMITTER_NAME", "AmbientLeakUser")
		t.Setenv("GIT_COMMITTER_EMAIL", "ambient@leaked.invalid")

		if _, err := workspace.CommitAllWithIdentity(context.Background(), gitDir, "feat: workspace commit", "PersonalDev", "me@personal.dev"); err != nil {
			t.Fatalf("CommitAllWithIdentity: %v", err)
		}
		out, err := exec.Command("git", "-C", gitDir, "log", "-1", "--format=%an <%ae> | %cn <%ce>").CombinedOutput()
		if err != nil {
			t.Fatalf("git log: %v", err)
		}
		if got := strings.TrimSpace(string(out)); got != "PersonalDev <me@personal.dev> | PersonalDev <me@personal.dev>" {
			t.Fatalf("Gate 4 Git identity mismatch: expected %q, got %q", "PersonalDev <me@personal.dev> | PersonalDev <me@personal.dev>", got)
		}
	}
}

func TestPlatformAdminUnregisteredDirsAndGeneralStrictIsolation(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	unregA := filepath.Join(tmp, "unreg-alpha")
	unregB := filepath.Join(tmp, "unreg-beta")
	regWS := filepath.Join(tmp, "reg-gamma")
	genWS := filepath.Join(tmp, ".musedesk", "general")
	for _, d := range []string{dataDir, unregA, unregB, regWS, genWS} {
		_ = os.MkdirAll(d, 0o755)
	}

	orch := New("h_admin_iso", dataDir, genWS, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
	}, nil, nil)
	defer orch.Close()

	_ = orch.Store().UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_gamma", Name: "已注册项目Gamma", RootPath: regWS, LastActiveAt: time.Now().UnixMilli(),
	})

	agUnregA := orch.CreateAgent("秘书A", "总管", protocol.EngineClaude, unregA)
	agUnregB := orch.CreateAgent("员工B", "研发", protocol.EngineClaude, unregB)
	agGen := orch.CreateAgent("通用助手", "助理", protocol.EngineClaude, genWS)
	agGamma := orch.CreateAgent("项目秘书G", "总管", protocol.EngineClaude, regWS)
	// Also test an agent whose WorkspacePath is general but whose dm thread has an explicit WorkspaceID="ws_other".
	agExplicitDM := orch.CreateAgent("显式归属员工", "分析", protocol.EngineClaude, genWS)
	orch.mu.Lock()
	if dm := orch.threads["dm-"+agExplicitDM.ID]; dm != nil {
		dm.WorkspaceID = "ws_other"
	}
	orch.mu.Unlock()

	// 1. Unregistered directory A secretary must NOT see unregB, ws_gamma, __general__, or agExplicitDM.
	if err := orch.SetAgentPlatformAdmin(context.Background(), agUnregA.ID, true); err != nil {
		t.Fatalf("SetAgentPlatformAdmin A: %v", err)
	}
	dmA := "dm-" + agUnregA.ID
	orch.mu.Lock()
	orch.activeTurns[sessionKey(dmA, agUnregA.ID)] = &activeTurnState{
		TurnID: "t_unreg_a", ThreadID: dmA, AgentID: agUnregA.ID, TriggerMode: "user", HopCount: 0,
	}
	orch.mu.Unlock()

	code, res := orch.ListAdminResources(agUnregA.ID, nil, "")
	if code != http.StatusOK || !res.OK {
		t.Fatalf("ListAdminResources unregA: code=%d res=%+v", code, res)
	}
	raw, _ := json.Marshal(res)
	for _, forbidden := range []string{agUnregB.ID, "员工B", "unreg-beta", agGen.ID, "通用助手", GeneralWorkspaceKey, "ws_gamma", agGamma.ID, agExplicitDM.ID} {
		if strings.Contains(string(raw), forbidden) {
			t.Fatalf("unregA L1 leaked %q: %s", forbidden, string(raw))
		}
	}

	// Unregistered A cannot create agent in unregistered B or in __general__.
	for _, plan := range []map[string]any{
		{"summary": "跨未注册目录", "createAgents": []map[string]any{{"name": "跨界", "role": "研发", "workspacePath": unregB}}},
		{"summary": "跨到通用空间", "createAgents": []map[string]any{{"name": "跨界", "role": "研发", "workspaceId": GeneralWorkspaceKey}}},
		{"summary": "拉未注册B进群", "createGroups": []map[string]any{{"name": "混群", "memberRefs": []string{agUnregA.ID, agUnregB.ID}}}},
		{"summary": "拉通用员工进群", "createGroups": []map[string]any{{"name": "混群", "memberRefs": []string{agUnregA.ID, agGen.ID}}}},
	} {
		b, _ := json.Marshal(plan)
		c, r := orch.ExecuteAdminApplyPlan(context.Background(), b, dmA, agUnregA.ID)
		if c != http.StatusForbidden || r.Status != "blocked_cross_workspace" {
			t.Fatalf("expected 403 blocked_cross_workspace for unregA plan %s, got code=%d res=%+v", string(b), c, r)
		}
	}

	// 2. Registered project workspace (ws_gamma) secretary must NOT see/target __general__ or ws_other DM agent.
	if err := orch.SetAgentPlatformAdmin(context.Background(), agGamma.ID, true); err != nil {
		t.Fatalf("SetAgentPlatformAdmin Gamma: %v", err)
	}
	dmG := "dm-" + agGamma.ID
	orch.mu.Lock()
	orch.activeTurns[sessionKey(dmG, agGamma.ID)] = &activeTurnState{
		TurnID: "t_gamma", ThreadID: dmG, AgentID: agGamma.ID, TriggerMode: "user", HopCount: 0,
	}
	orch.mu.Unlock()

	code, resG := orch.ListAdminResources(agGamma.ID, nil, "")
	if code != http.StatusOK || !resG.OK {
		t.Fatalf("ListAdminResources gamma: code=%d res=%+v", code, resG)
	}
	rawG, _ := json.Marshal(resG)
	for _, forbidden := range []string{GeneralWorkspaceKey, "通用助手", agGen.ID, agUnregA.ID, agUnregB.ID, agExplicitDM.ID} {
		if strings.Contains(string(rawG), forbidden) {
			t.Fatalf("ws_gamma L1 leaked %q: %s", forbidden, string(rawG))
		}
	}
	for _, plan := range []map[string]any{
		{"summary": "独立空间向通用空间建员工", "createAgents": []map[string]any{{"name": "越界", "role": "助理", "workspaceId": GeneralWorkspaceKey}}},
		{"summary": "独立空间拉通用员工", "createGroups": []map[string]any{{"name": "越界群", "workspaceId": "ws_gamma", "memberRefs": []string{agGamma.ID, agGen.ID}}}},
		{"summary": "独立空间拉显式归属员工", "createGroups": []map[string]any{{"name": "越界群2", "workspaceId": "ws_gamma", "memberRefs": []string{agGamma.ID, agExplicitDM.ID}}}},
	} {
		b, _ := json.Marshal(plan)
		c, r := orch.ExecuteAdminApplyPlan(context.Background(), b, dmG, agGamma.ID)
		if c != http.StatusForbidden || r.Status != "blocked_cross_workspace" {
			t.Fatalf("expected 403 blocked_cross_workspace for ws_gamma plan %s, got code=%d res=%+v", string(b), c, r)
		}
	}
}

func TestWorkspaceCreateCopyStyleSnapshotEndToEnd(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	wsSrcDir := filepath.Join(tmp, "space-src")
	wsDstDir := filepath.Join(tmp, "space-dst")
	wsOtherDir := filepath.Join(tmp, "space-other")
	for _, d := range []string{dataDir, wsSrcDir, wsDstDir, wsOtherDir} {
		_ = os.MkdirAll(d, 0o755)
	}

	var emitted []protocol.Envelope
	orch := New("h_style_e2e", dataDir, wsSrcDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
	}, nil, func(env protocol.Envelope) {
		emitted = append(emitted, env)
	})
	defer orch.Close()

	now := time.Now().UnixMilli()
	_ = orch.Store().UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_src", Name: "源空间", RootPath: wsSrcDir, LastActiveAt: now,
	})
	_ = orch.Store().UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_other", Name: "无关空间", RootPath: wsOtherDir, LastActiveAt: now,
	})

	// Seed a style rule in ws_src.
	const styleRule = "所有回复必须结论先行并附文件路径"
	srcMem, err := orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: "dm-src-1", WorkspaceID: "ws_src", Slot: "constraint",
		Content: styleRule, Source: "user_locked", Locked: true, Status: storage.MemoryStatusActive,
	})
	if err != nil {
		t.Fatalf("seed ws_src style rule: %v", err)
	}

	// Create ws_dst via handleWorkspaceCreate with copyStyleFromWorkspaceId="ws_src".
	orch.handleWorkspaceCreate(map[string]any{
		"name":                     "目标新空间",
		"rootPath":                 wsDstDir,
		"copyStyleFromWorkspaceId": "ws_src",
	})
	dstWS, err := orch.Store().GetWorkspaceByPath(wsDstDir)
	if err != nil || dstWS == nil {
		t.Fatalf("expected created workspace for %s, got %+v err=%v", wsDstDir, dstWS, err)
	}

	// Create a DM thread in ws_dst and verify BuildAntiAmnesiaContext actually injects the copied rule!
	agDst := orch.CreateAgent("新空间助手", "全栈", protocol.EngineClaude, wsDstDir)
	dstDM := "dm-" + agDst.ID
	ctxBefore := orch.BuildAntiAmnesiaContext(dstDM, agDst.ID)
	if !strings.Contains(ctxBefore, styleRule) {
		t.Fatalf("expected copied style rule %q in ws_dst BuildAntiAmnesiaContext:\n%s", styleRule, ctxBefore)
	}

	// Verify broadcastMemoryState exposes the copied style rule to MemoryDrawer.
	emitted = nil
	orch.broadcastMemoryState(dstDM)
	var copiedID string
	for _, ev := range emitted {
		if ev.Type == "memory.state" && ev.ThreadID == dstDM {
			if list, ok := ev.Body["items"].([]storage.MemoryItem); ok {
				for _, it := range list {
					if it.Content == styleRule {
						copiedID = it.ID
					}
				}
			}
		}
	}
	if copiedID == "" {
		t.Fatalf("expected broadcastMemoryState(%s) to expose copied style rule to MemoryDrawer", dstDM)
	}

	// Archive the SOURCE rule in ws_src -> ws_dst MUST remain active (zero live link).
	if err := orch.Store().SetMemoryItemStatus("dm-src-1", srcMem.ID, storage.MemoryStatusArchived); err != nil {
		t.Fatalf("archive src rule: %v", err)
	}
	ctxAfterSrcArchive := orch.BuildAntiAmnesiaContext(dstDM, agDst.ID)
	if !strings.Contains(ctxAfterSrcArchive, styleRule) {
		t.Fatalf("archiving ws_src rule unexpectedly affected ws_dst snapshot:\n%s", ctxAfterSrcArchive)
	}

	// Cross-workspace thread in ws_other MUST NOT be able to archive or delete ws_dst's copied rule.
	agOther := orch.CreateAgent("无关助手", "研发", protocol.EngineClaude, wsOtherDir)
	otherDM := "dm-" + agOther.ID
	orch.handleMemorySetStatus(otherDM, copiedID, storage.MemoryStatusArchived)
	orch.handleMemoryDelete(otherDM, copiedID)
	if !strings.Contains(orch.BuildAntiAmnesiaContext(dstDM, agDst.ID), styleRule) {
		t.Fatalf("ws_other thread was able to tamper with ws_dst copied style rule")
	}

	// Archiving the copied rule from ws_dst DM MUST immediately exclude it from prompt injection.
	orch.handleMemorySetStatus(dstDM, copiedID, storage.MemoryStatusArchived)
	if strings.Contains(orch.BuildAntiAmnesiaContext(dstDM, agDst.ID), styleRule) {
		t.Fatalf("archived copied style rule still injected into ws_dst prompt")
	}
	// Restoring re-enables injection; deleting permanently removes it.
	orch.handleMemorySetStatus(dstDM, copiedID, storage.MemoryStatusActive)
	if !strings.Contains(orch.BuildAntiAmnesiaContext(dstDM, agDst.ID), styleRule) {
		t.Fatalf("restored copied style rule not injected into ws_dst prompt")
	}
	orch.handleMemoryDelete(dstDM, copiedID)
	if strings.Contains(orch.BuildAntiAmnesiaContext(dstDM, agDst.ID), styleRule) {
		t.Fatalf("deleted copied style rule still injected into ws_dst prompt")
	}
}
