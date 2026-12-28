package orchestrator

import (
	"context"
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
}

func TestDraftPlansImmutableHashAtomicApproveConcurrentIdempotencyAndLimits(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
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
					{Name: title + "执行群", MemberRefs: []string{"dev1", "qa1"}, LeadRef: "dev1"},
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

	// Verify persisted draft state in SQLite.
	savedDraft, err := orch.Store().GetDraftPlan(target.ID, wsScope)
	if err != nil || savedDraft == nil || savedDraft.Status != storage.DraftStatusApproved || !savedDraft.KickoffDispatched || savedDraft.CreatedGroupID != winRes.CreatedGroupID {
		t.Fatalf("unexpected persisted approved draft: %+v err=%v", savedDraft, err)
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
}
