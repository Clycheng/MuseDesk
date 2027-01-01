package orchestrator

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestBuildDraftKickoffTextAllBranches(t *testing.T) {
	if got := buildDraftKickoffText("  ", " "); got != "" {
		t.Fatalf("both empty = %q", got)
	}
	if got := buildDraftKickoffText(" 启动任务 ", ""); got != "启动任务" {
		t.Fatalf("prompt only = %q", got)
	}
	if got := buildDraftKickoffText("", " 优先上线 "); got != "【老板开工指示】\n优先上线" {
		t.Fatalf("note only = %q", got)
	}
	if got := buildDraftKickoffText("启动任务", "优先上线"); got != "启动任务\n\n【老板补充说明】\n优先上线" {
		t.Fatalf("both present = %q", got)
	}
}

func TestDraftPlanApproveRejectGuardsAndPrepareGroups(t *testing.T) {
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "ws-a")
	_ = os.MkdirAll(wsA, 0o755)
	orch := New("h_draft_split", filepath.Join(tmp, "data"), wsA, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{}); err == nil {
		t.Fatalf("expected missing draftId/payloadHash error")
	}
	longNote := strings.Repeat("注", DraftMaxOwnerNoteRunes+1)
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{DraftID: "d1", PayloadHash: "h1", OwnerNote: longNote}); !errors.Is(err, ErrOwnerNoteTooLong) {
		t.Fatalf("expected ErrOwnerNoteTooLong, got %v", err)
	}
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{DraftID: "missing", PayloadHash: "h1"}); !errors.Is(err, storage.ErrDraftNotFound) {
		t.Fatalf("expected ErrDraftNotFound, got %v", err)
	}

	wsScope := orch.resolveWorkspacePathScope(wsA)
	payloadJSON := `{"workspacePath":"","summary":"test","createAgents":[]}`
	hash := sha256HexString(payloadJSON)
	row := storage.DraftPlanRow{
		ID: "draft_guard_1", WorkspaceID: wsScope, SourceThreadID: "dm-sec",
		Title: "T1", PayloadJSON: payloadJSON, PayloadHash: hash,
		Status: storage.DraftStatusPending, CreatedAt: 1000,
	}
	if err := orch.store.CreateDraftPlanAtomic(row, 10); err != nil {
		t.Fatalf("CreateDraftPlanAtomic: %v", err)
	}
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{DraftID: row.ID, WorkspaceID: "ws_other", PayloadHash: hash}); err == nil || !strings.Contains(err.Error(), "another workspace") {
		t.Fatalf("expected cross-workspace reject, got %v", err)
	}
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{DraftID: row.ID, WorkspaceID: wsScope, PayloadHash: "bad_hash"}); !errors.Is(err, storage.ErrDraftHashMismatch) {
		t.Fatalf("expected ErrDraftHashMismatch, got %v", err)
	}

	if err := orch.RejectDraftPlan("", wsScope, ""); err == nil {
		t.Fatalf("expected empty draftId error on RejectDraftPlan")
	}
	if err := orch.RejectDraftPlan(row.ID, "ws_other", ""); err == nil || !strings.Contains(err.Error(), "another workspace") {
		t.Fatalf("expected cross-workspace reject error, got %v", err)
	}
	if err := orch.RejectDraftPlan(row.ID, wsScope, "no"); err != nil {
		t.Fatalf("RejectDraftPlan first call err = %v", err)
	}
	if err := orch.RejectDraftPlan(row.ID, wsScope, "again"); !errors.Is(err, storage.ErrDraftAlreadyDecided) {
		t.Fatalf("expected ErrDraftAlreadyDecided on repeat reject, got %v", err)
	}
	if _, err := orch.ApproveDraftPlan(context.Background(), ApproveDraftPlanRequest{DraftID: row.ID, WorkspaceID: wsScope, PayloadHash: hash}); !errors.Is(err, storage.ErrDraftAlreadyDecided) {
		t.Fatalf("expected ErrDraftAlreadyDecided on approve after reject, got %v", err)
	}

	out := &preparedDraftApproval{}
	err := orch.prepareDraftGroups(out, &row, DraftPlanPayload{
		CreateGroups: []AdminCreateGroupInput{{Name: "Tiny", MemberRefs: []string{"only_one"}}},
	}, map[string]string{}, map[string]string{}, 2000)
	if err == nil || !strings.Contains(err.Error(), "fewer than 2") {
		t.Fatalf("expected <2 members error, got %v", err)
	}
	out2 := &preparedDraftApproval{}
	err = orch.prepareDraftGroups(out2, &row, DraftPlanPayload{
		WorkspacePath: wsA,
		CreateGroups:  []AdminCreateGroupInput{{Name: "Squad", MemberRefs: []string{"r1", "r2", "r1"}, LeadRef: "nonexistent"}},
	}, map[string]string{"r1": "a1", "r2": "a2"}, map[string]string{"a1": "甲", "a2": "乙"}, 2000)
	if err != nil || len(out2.memThreads) != 1 || out2.memThreads[0].LeadAgentID != "a1" || len(out2.memThreads[0].Members) != 2 {
		t.Fatalf("unexpected prepareDraftGroups fallback result: err=%v threads=%+v", err, out2.memThreads)
	}
}

func TestDraftPlanConcurrentRejectRace(t *testing.T) {
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "ws-race")
	_ = os.MkdirAll(wsA, 0o755)
	orch := New("h_draft_race", filepath.Join(tmp, "data"), wsA, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	wsScope := orch.resolveWorkspacePathScope(wsA)
	payloadJSON := `{"workspacePath":"","summary":"race"}`
	row := storage.DraftPlanRow{
		ID: "draft_race_1", WorkspaceID: wsScope, SourceThreadID: "dm-sec",
		Title: "Race", PayloadJSON: payloadJSON, PayloadHash: sha256HexString(payloadJSON),
		Status: storage.DraftStatusPending, CreatedAt: 1000,
	}
	if err := orch.store.CreateDraftPlanAtomic(row, 10); err != nil {
		t.Fatalf("CreateDraftPlanAtomic: %v", err)
	}

	var mu sync.Mutex
	var okCount, decidedCount int
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := orch.RejectDraftPlan(row.ID, wsScope, "concurrent")
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				okCount++
			} else if errors.Is(err, storage.ErrDraftAlreadyDecided) {
				decidedCount++
			} else {
				t.Errorf("unexpected error: %v", err)
			}
		}()
	}
	wg.Wait()
	if okCount != 1 || decidedCount != 3 {
		t.Fatalf("expected exactly 1 winner and 3 ErrDraftAlreadyDecided, got ok=%d decided=%d", okCount, decidedCount)
	}
}
