package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestEvalEngineDynamicBlindReviewAndColdStartFallback(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsA := filepath.Join(tmp, "space-a")
	wsB := filepath.Join(tmp, "space-b")
	wsCold := filepath.Join(tmp, "space-cold")
	for _, d := range []string{wsA, wsB, wsCold} {
		_ = os.MkdirAll(d, 0o755)
	}

	orch := New("h_eval", dataDir, wsA, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	// Seed 3 distinct-role employees in wsA, 2 in wsB, and only 1 in wsCold.
	a1 := orch.CreateAgent("小研", "架构师", protocol.EngineClaude, wsA)
	a2 := orch.CreateAgent("小测", "测试工程师", protocol.EngineClaude, wsA)
	a3 := orch.CreateAgent("小产", "产品经理", protocol.EngineClaude, wsA)
	b1 := orch.CreateAgent("异空一", "架构师", protocol.EngineClaude, wsB)
	b2 := orch.CreateAgent("异空二", "产品经理", protocol.EngineClaude, wsB)
	coldLead := orch.CreateAgent("冷启动带头人", "负责人", protocol.EngineClaude, wsCold)
	_ = b1
	_ = b2

	wsAScope := orch.resolveWorkspacePathScope(wsA)
	wsColdScope := orch.resolveWorkspacePathScope(wsCold)

	// 1. >=2 employees in wsA: R1 includes a conditional -> triggers R2 (0 tools), never borrows wsB.
	var r1MaxTools, r2MaxTools []int
	var invMu sync.Mutex
	orch.SetEvalLaneInvoker(func(_ context.Context, req EvalLaneRequest) (EvalLaneResponse, error) {
		invMu.Lock()
		if req.Round == 1 {
			r1MaxTools = append(r1MaxTools, req.MaxToolCalls)
		} else {
			r2MaxTools = append(r2MaxTools, req.MaxToolCalls)
		}
		invMu.Unlock()

		if req.Round == 1 && req.Participant.AgentID == a2.ID {
			return EvalLaneResponse{Stance: "conditional", Content: "有条件赞成：需补齐并发边界单测"}, nil
		}
		if req.Round == 1 && req.Participant.AgentID == a3.ID {
			return EvalLaneResponse{}, context.DeadlineExceeded
		}
		return EvalLaneResponse{Stance: "approve", Content: "赞成推进，风险可控"}, nil
	})

	runA, err := orch.StartEvalRun(context.Background(), EvalStartRequest{
		WorkspaceID: wsAScope,
		Topic:       "评审新版本架构隔离方案",
	})
	if err != nil {
		t.Fatalf("StartEvalRun wsA: %v", err)
	}
	if runA.Status != storage.EvalStatusDone || runA.RoundCount != 2 {
		t.Fatalf("expected completed 2-round eval, got status=%s rounds=%d", runA.Status, runA.RoundCount)
	}
	if len(runA.Participants) != 3 {
		t.Fatalf("expected 3 participants in wsA, got %d", len(runA.Participants))
	}
	for _, p := range runA.Participants {
		if p.IsTemporary || (p.AgentID != a1.ID && p.AgentID != a2.ID && p.AgentID != a3.ID) {
			t.Fatalf("wsA eval picked unexpected or cross-space participant: %+v", p)
		}
	}
	for _, tc := range r1MaxTools {
		if tc != EvalMaxToolCallsPerLaneR1 {
			t.Fatalf("expected R1 maxTools=%d, got %d", EvalMaxToolCallsPerLaneR1, tc)
		}
	}
	for _, tc := range r2MaxTools {
		if tc != EvalMaxToolCallsPerLaneR2 {
			t.Fatalf("expected R2 maxTools=%d, got %d", EvalMaxToolCallsPerLaneR2, tc)
		}
	}

	// Verify timeout lane recorded as stance="timeout" and opinions are immutable (cannot overwrite).
	foundTimeout := false
	for _, op := range runA.Opinions {
		if op.Round == 1 && op.ParticipantID == a3.ID && op.Stance == storage.EvalStanceTimeout {
			foundTimeout = true
		}
	}
	if !foundTimeout {
		t.Fatalf("expected timed-out R1 participant recorded as stance=timeout, got %+v", runA.Opinions)
	}
	dupErr := orch.Store().InsertEvalOpinion(storage.EvalOpinionRow{
		ID: "tamper_op", EvalRunID: runA.ID, WorkspaceID: wsAScope,
		Round: 1, ParticipantID: a2.ID, RoleName: "篡改", Stance: "approve", Content: "洗白反对意见",
	})
	if dupErr == nil {
		t.Fatal("expected SQLite UNIQUE constraint to block overwriting participant opinion")
	}

	// 2. Cold-start fallback in wsCold (1 real employee):
	//    MUST use coldLead + 2 ephemeral read-only lenses, NEVER borrow from wsA/wsB, NEVER persist temp agents!
	orch.mu.Lock()
	agentCountBefore := len(orch.agents)
	orch.mu.Unlock()

	orch.SetEvalLaneInvoker(func(_ context.Context, req EvalLaneRequest) (EvalLaneResponse, error) {
		return EvalLaneResponse{Stance: "approve", Content: "赞成，逻辑清晰"}, nil
	})
	runCold, err := orch.StartEvalRun(context.Background(), EvalStartRequest{
		WorkspaceID: wsColdScope,
		Topic:       "冷启动新项目评估",
	})
	if err != nil {
		t.Fatalf("StartEvalRun wsCold: %v", err)
	}
	if runCold.RoundCount != 1 {
		t.Fatalf("all-approve R1 should skip R2, got roundCount=%d", runCold.RoundCount)
	}
	realCnt, tempCnt := 0, 0
	for _, p := range runCold.Participants {
		if p.IsTemporary {
			tempCnt++
			if p.AgentID != "" {
				t.Fatalf("ephemeral lens must not bind a persistent agentId: %+v", p)
			}
		} else {
			realCnt++
			if p.AgentID != coldLead.ID {
				t.Fatalf("cold-start eval borrowed cross-workspace agent %q (expected only %q)", p.AgentID, coldLead.ID)
			}
		}
	}
	if realCnt != 1 || tempCnt != 2 {
		t.Fatalf("expected 1 real lead + 2 ephemeral lenses, got real=%d temp=%d", realCnt, tempCnt)
	}
	orch.mu.Lock()
	agentCountAfter := len(orch.agents)
	orch.mu.Unlock()
	if agentCountAfter != agentCountBefore {
		t.Fatalf("cold-start ephemeral lenses must NEVER persist agents: before=%d after=%d", agentCountBefore, agentCountAfter)
	}

	// 3. 0-employee workspace cold-start: strictly 3 ephemeral read-only lenses, zero cross-space borrow, zero persisted agents.
	wsZero := filepath.Join(tmp, "space-zero")
	_ = os.MkdirAll(wsZero, 0o755)
	wsZeroScope := orch.resolveWorkspacePathScope(wsZero)
	runZero, err := orch.StartEvalRun(context.Background(), EvalStartRequest{
		WorkspaceID: wsZeroScope,
		Topic:       "零员工冷启动空间评审",
	})
	if err != nil {
		t.Fatalf("StartEvalRun wsZero: %v", err)
	}
	if len(runZero.Participants) != EvalMaxParticipants {
		t.Fatalf("expected %d ephemeral lenses for 0-employee workspace, got %d", EvalMaxParticipants, len(runZero.Participants))
	}
	for _, p := range runZero.Participants {
		if !p.IsTemporary || p.AgentID != "" {
			t.Fatalf("0-employee workspace must ONLY use ephemeral read-only lenses, got %+v", p)
		}
	}
	orch.mu.Lock()
	agentCountZeroAfter := len(orch.agents)
	orch.mu.Unlock()
	if agentCountZeroAfter != agentCountAfter {
		t.Fatalf("0-employee cold-start must never persist temporary agents: before=%d after=%d", agentCountAfter, agentCountZeroAfter)
	}

	// 4. parseEvalStance safety: unknown defaults to conditional; "不反对" must NOT misfire as reject.
	if st := parseEvalStance("", "我不反对该方向，但需要再核对细节"); st != storage.EvalStanceConditional {
		t.Fatalf("expected unknown/ambiguous content to default to conditional (not reject/approve), got %q", st)
	}
	if st := parseEvalStance("", "STANCE: approve\n通过"); st != storage.EvalStanceApprove {
		t.Fatalf("expected explicit STANCE: approve, got %q", st)
	}
}

func TestDraftPlansImmutableHashAtomicApproveConcurrentIdempotencyAndLimits(t *testing.T) {
	musedeskHome := t.TempDir()
	dataDir := filepath.Join(musedeskHome, "data")
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "proj-drafts")
	_ = os.MkdirAll(wsDir, 0o755)

	var kickoffPromptsMu sync.Mutex
	var kickoffPrompts []string
	var kickoffCount atomic.Int32
	drv := &fakeA2ADriver{
		onOpen: func(_ driver.SessionOptions) *fakeA2ASession {
			return newFakeA2ASession(func(_ context.Context, text string) string {
				kickoffCount.Add(1)
				kickoffPromptsMu.Lock()
				kickoffPrompts = append(kickoffPrompts, text)
				kickoffPromptsMu.Unlock()
				return "已开工"
			})
		},
	}

	orch := New("h_draft", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	wsScope := orch.resolveWorkspacePathScope(wsDir)
	lead := orch.CreateAgent("空间总管", "总管", protocol.EngineClaude, wsDir)

	makeReq := func(title string) CreateDraftPlanRequest {
		return CreateDraftPlanRequest{
			WorkspaceID:    wsScope,
			SourceThreadID: "dm-" + lead.ID,
			Title:          title,
			KickoffPrompt:  "请按既定规格立即开始执行首期交付",
			Payload: DraftPlanPayload{
				WorkspaceID:   wsScope,
				WorkspacePath: wsDir,
				Title:         title,
				Summary:       "自动搭台执行小组",
				CreateAgents: []AdminCreateAgentInput{
					{ClientRef: "dev1", Name: "全栈开发", Role: "开发", Engine: string(protocol.EngineClaude), PermissionMode: "auto"},
					{ClientRef: "qa1", Name: "质量验收", Role: "测试", Engine: string(protocol.EngineClaude), PermissionMode: "ask"},
				},
				CreateGroups: []AdminCreateGroupInput{
					{Name: title + "执行群", MemberRefs: []string{"dev1", "qa1"}, LeadRef: "dev1", RunMode: storage.RunModeExecution},
				},
			},
		}
	}

	// 1. Pending draft ceiling (EvalMaxPendingDraftsPerSpace = 5): 5 created, 6th rejected!
	var drafts []*storage.DraftPlanRow
	for i := 0; i < EvalMaxPendingDraftsPerSpace; i++ {
		d, err := orch.ProposeDraftFromTurn("dm-"+lead.ID, lead.ID, makeReq("草案_"+string(rune('A'+i))))
		if err != nil {
			t.Fatalf("create draft #%d failed: %v", i+1, err)
		}
		drafts = append(drafts, d)
	}
	if _, err := orch.CreateDraftPlan(makeReq("超限草案")); !errors.Is(err, storage.ErrDraftLimitReached) {
		t.Fatalf("expected ErrDraftLimitReached on 6th pending draft, got %v", err)
	}

	target := drafts[0]

	// 2. ownerNote > 500 runes rejected!
	tooLongNote := strings.Repeat("字", DraftMaxOwnerNoteRunes+1)
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID: target.ID, WorkspaceID: wsScope, PayloadHash: target.PayloadHash, OwnerNote: tooLongNote,
	}); !errors.Is(err, ErrOwnerNoteTooLong) {
		t.Fatalf("expected ErrOwnerNoteTooLong, got %v", err)
	}

	// 3. Tampered payload_hash rejected (zero agents/groups created)!
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID: target.ID, WorkspaceID: wsScope, PayloadHash: "deadbeef0000", OwnerNote: "正常备注",
	}); !errors.Is(err, storage.ErrDraftHashMismatch) {
		t.Fatalf("expected ErrDraftHashMismatch, got %v", err)
	}

	// 4. Concurrent double-click (8 goroutines approve same draft simultaneously):
	//    EXACTLY 1 succeeds, creates 1 group + 2 agents + 1 task_run, dispatches kickoffPrompt ONCE!
	const workers = 8
	var okCount atomic.Int32
	var alreadyCount atomic.Int32
	var winRes *ApproveDraftPlanResult
	var resMu sync.Mutex
	var wg sync.WaitGroup
	startCh := make(chan struct{})

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startCh
			res, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
				DraftID:     target.ID,
				WorkspaceID: wsScope,
				PayloadHash: target.PayloadHash,
				OwnerNote:   "优先跑通核心主链路",
			})
			if err == nil {
				okCount.Add(1)
				resMu.Lock()
				winRes = res
				resMu.Unlock()
			} else if errors.Is(err, storage.ErrDraftAlreadyDecided) {
				alreadyCount.Add(1)
			} else {
				t.Errorf("unexpected approve error: %v", err)
			}
		}()
	}
	close(startCh)
	wg.Wait()

	if okCount.Load() != 1 || alreadyCount.Load() != workers-1 {
		t.Fatalf("expected exactly 1 approval winner and %d ErrDraftAlreadyDecided, got ok=%d already=%d",
			workers-1, okCount.Load(), alreadyCount.Load())
	}
	if winRes == nil || winRes.CreatedGroupID == "" || !winRes.KickoffDispatched || len(winRes.CreatedTaskIDs) != 1 {
		t.Fatalf("unexpected winner approval result: %+v", winRes)
	}

	// Wait for async kickoff prompt to run and verify it fired ONCE with ownerNote appended.
	waitUntil(t, 3*time.Second, "kickoff prompt dispatched once", func() bool {
		return kickoffCount.Load() >= 1
	})
	time.Sleep(150 * time.Millisecond)
	if got := kickoffCount.Load(); got != 1 {
		t.Fatalf("expected kickoffPrompt dispatched exactly ONCE, got %d", got)
	}
	kickoffPromptsMu.Lock()
	joined := strings.Join(kickoffPrompts, "\n")
	kickoffPromptsMu.Unlock()
	if !strings.Contains(joined, "请按既定规格立即开始执行首期交付") || !strings.Contains(joined, "优先跑通核心主链路") {
		t.Fatalf("kickoff prompt missing base text or ownerNote: %s", joined)
	}

	// Verify persisted draft state AND atomic thread_runs.run_mode == "execution" in SQLite!
	savedDraft, err := orch.Store().GetDraftPlan(target.ID, wsScope)
	if err != nil || savedDraft == nil || savedDraft.Status != storage.DraftStatusApproved || !savedDraft.KickoffDispatched || savedDraft.CreatedGroupID != winRes.CreatedGroupID {
		t.Fatalf("unexpected persisted approved draft: %+v err=%v", savedDraft, err)
	}
	groupRunRow, err := orch.Store().GetThreadRun(winRes.CreatedGroupID, wsScope)
	if err != nil || groupRunRow == nil || groupRunRow.RunMode != storage.RunModeExecution {
		t.Fatalf("expected approved draft group persisted with thread_runs.run_mode=execution, got %+v err=%v", groupRunRow, err)
	}

	// 5. Reject second draft cleanly.
	if err := orch.RejectDraftPlan(drafts[1].ID, wsScope, "暂不推进"); err != nil {
		t.Fatalf("RejectDraftPlan failed: %v", err)
	}
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID: drafts[1].ID, WorkspaceID: wsScope, PayloadHash: drafts[1].PayloadHash,
	}); !errors.Is(err, storage.ErrDraftAlreadyDecided) {
		t.Fatalf("expected ErrDraftAlreadyDecided after reject, got %v", err)
	}

	// 6. __general__ workspace draft MUST reject out-of-bounds target paths (e.g. external project dir).
	outsideDir := filepath.Join(tmp, "outside-secret-proj")
	_ = os.MkdirAll(outsideDir, 0o755)
	if _, err := orch.CreateDraftPlan(CreateDraftPlanRequest{
		WorkspaceID: storage.GeneralWorkspaceID,
		Title:       "通用空间越界路径测试",
		Payload: DraftPlanPayload{
			WorkspaceID:   storage.GeneralWorkspaceID,
			WorkspacePath: outsideDir,
			Title:         "越界草案",
			CreateAgents:  []AdminCreateAgentInput{{Name: "越界员工", Role: "开发", WorkspacePath: outsideDir}},
		},
	}); err == nil {
		t.Fatal("expected __general__ draft targeting external directory to be rejected")
	}

	// 7. Empty kickoffPrompt + empty ownerNote must NOT set kickoff_dispatched=1.
	noKickoffDraft, err := orch.CreateDraftPlan(CreateDraftPlanRequest{
		WorkspaceID: wsScope,
		Title:       "无开工语草案",
		Payload: DraftPlanPayload{
			WorkspaceID: wsScope, WorkspacePath: wsDir, Title: "无开工语草案",
			CreateAgents: []AdminCreateAgentInput{
				{ClientRef: "nk1", Name: "员工1", Role: "开发"},
				{ClientRef: "nk2", Name: "员工2", Role: "测试"},
			},
			CreateGroups: []AdminCreateGroupInput{
				{Name: "无开工语群", MemberRefs: []string{"nk1", "nk2"}, LeadRef: "nk1"},
			},
		},
	})
	if err != nil {
		t.Fatalf("CreateDraftPlan noKickoff: %v", err)
	}
	nkRes, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{
		DraftID: noKickoffDraft.ID, WorkspaceID: wsScope, PayloadHash: noKickoffDraft.PayloadHash,
	})
	if err != nil || nkRes.KickoffDispatched {
		t.Fatalf("expected kickoffDispatched=false when kickoffPrompt and ownerNote are both empty, got res=%+v err=%v", nkRes, err)
	}
	nkSaved, _ := orch.Store().GetDraftPlan(noKickoffDraft.ID, wsScope)
	if nkSaved == nil || nkSaved.KickoffDispatched {
		t.Fatalf("expected DB kickoff_dispatched=0 when no kickoff was sent, got %+v", nkSaved)
	}
	// Ordinary draft group without workflow or explicit runMode defaults to discussion mode.
	nkRunRow, err := orch.Store().GetThreadRun(nkRes.CreatedGroupID, wsScope)
	if err != nil || nkRunRow == nil || nkRunRow.RunMode != storage.RunModeDiscussion {
		t.Fatalf("expected ordinary draft group without workflow to default to discussion mode, got %+v err=%v", nkRunRow, err)
	}
}

func TestHostStateIncludesAndClearsPendingDrafts(t *testing.T) {
	dataDir := filepath.Join(t.TempDir(), "musedesk", "data")
	wsDir := t.TempDir()
	var mu sync.Mutex
	var envs []protocol.Envelope
	orch := New("h_draft_hs", dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		envs = append(envs, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	if err := orch.Store().UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_draft_hs", Name: "DraftHS", RootPath: wsDir, LastActiveAt: time.Now().UnixMilli(),
	}); err != nil {
		t.Fatalf("UpsertWorkspace: %v", err)
	}
	draft, err := orch.CreateDraftPlan(CreateDraftPlanRequest{
		WorkspaceID:    "ws_draft_hs",
		SourceThreadID: "dm-sec",
		Title:          "建 Bug 反馈群",
		Payload: DraftPlanPayload{
			WorkspaceID: "ws_draft_hs", WorkspacePath: wsDir, Title: "建 Bug 反馈群", Summary: "建 Bug 反馈群",
			CreateAgents: []AdminCreateAgentInput{{ClientRef: "a1", Name: "负责人", Role: "开发"}, {ClientRef: "a2", Name: "测试", Role: "QA"}},
			CreateGroups: []AdminCreateGroupInput{{Name: "Bug反馈群", MemberRefs: []string{"a1", "a2"}, LeadRef: "a1"}},
		},
	})
	if err != nil {
		t.Fatalf("CreateDraftPlan: %v", err)
	}

	readLastHostStateDrafts := func() []storage.DraftPlanRow {
		mu.Lock()
		envs = nil
		mu.Unlock()
		orch.handleSyncNow(context.Background())
		mu.Lock()
		defer mu.Unlock()
		for i := len(envs) - 1; i >= 0; i-- {
			if envs[i].Type != "host.state" {
				continue
			}
			raw, err := json.Marshal(envs[i].Body["pendingDrafts"])
			if err != nil {
				t.Fatalf("marshal pendingDrafts: %v", err)
			}
			var out []storage.DraftPlanRow
			if err := json.Unmarshal(raw, &out); err != nil {
				t.Fatalf("unmarshal pendingDrafts: %v (%s)", err, string(raw))
			}
			return out
		}
		t.Fatalf("expected host.state envelope")
		return nil
	}

	before := readLastHostStateDrafts()
	if len(before) != 1 || before[0].ID != draft.ID || before[0].SourceThreadID != "dm-sec" {
		t.Fatalf("expected 1 pending draft in host.state, got %+v", before)
	}

	if err := orch.RejectDraftPlan(draft.ID, "ws_draft_hs", "已另行创建"); err != nil {
		t.Fatalf("RejectDraftPlan: %v", err)
	}
	after := readLastHostStateDrafts()
	if len(after) != 0 {
		t.Fatalf("expected 0 pending drafts in host.state after reject, got %+v", after)
	}
}
