package orchestrator

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestPlatformAdminDeleteSplitTimestampAndTargetInfo(t *testing.T) {
	now := time.UnixMilli(1_700_000_600_000)
	if got := parseEntityIDTimestampMs("ag_1700000000000000000_1"); got != 1_700_000_000_000 {
		t.Fatalf("nanos parse got %d", got)
	}
	if got := parseEntityIDTimestampMs("grp_1700000000000_2"); got != 1_700_000_000_000 {
		t.Fatalf("millis parse got %d", got)
	}
	for _, bad := range []string{"", "no_underscore", "ag_abc", "ag_-5", "ag_12345"} {
		if got := parseEntityIDTimestampMs(bad); got != 0 {
			t.Fatalf("expected 0 for %q, got %d", bad, got)
		}
	}

	o := &Orchestrator{}
	tValid := o.buildDeleteTargetInfo("ag_1700000000000_1", "Alice", "ws1", "WS1", "dm-a", true, 3, now)
	if tValid.AgeMinutes != 10 || tValid.MessageCount != 3 || tValid.CreatedAtMs != 1_700_000_000_000 {
		t.Fatalf("unexpected valid target: %+v", tValid)
	}
	tMissing := o.buildDeleteTargetInfo("custom-id", "Bob", "ws1", "WS1", "dm-b", true, 0, now)
	if tMissing.AgeMinutes != -1 || tMissing.Age != -1 {
		t.Fatalf("expected -1 age for missing ts, got %+v", tMissing)
	}
}

func TestPlatformAdminDeleteSplitFreeDeleteAndAuditSummary(t *testing.T) {
	fresh := preparedDeleteTarget{
		AdminPlanDeleteItemPreview: AdminPlanDeleteItemPreview{ID: "ag_1", Name: "A1", WorkspaceID: "ws1", AgeMinutes: 5},
		CreatedAtMs:                1_700_000_000_000,
		Age:                        5 * time.Minute,
	}
	stale := fresh
	stale.Age = AdminFreeDeleteWindow + time.Minute

	plan := &preparedDeletePlan{Agents: []preparedDeleteTarget{fresh}}
	if !isEligibleForAdminFreeDelete(AdminApplyPlanRequest{}, false, plan) {
		t.Fatal("expected eligible within 30m window")
	}
	if isEligibleForAdminFreeDelete(AdminApplyPlanRequest{}, true, plan) {
		t.Fatal("non-user turn must not be eligible")
	}
	if isEligibleForAdminFreeDelete(AdminApplyPlanRequest{CreateAgents: []AdminCreateAgentInput{{Name: "X"}}}, false, plan) {
		t.Fatal("mixed create+delete must not be eligible")
	}
	if isEligibleForAdminFreeDelete(AdminApplyPlanRequest{}, false, &preparedDeletePlan{Agents: []preparedDeleteTarget{stale}}) {
		t.Fatal("expired entity must not be eligible")
	}
	if isEligibleForAdminFreeDelete(AdminApplyPlanRequest{}, false, &preparedDeletePlan{}) {
		t.Fatal("empty delete plan must not be eligible")
	}

	if buildAdminDeletePreviewItems(nil) != nil || buildAdminDeleteAuditSummary(nil, true) != nil {
		t.Fatal("nil inputs should return nil")
	}
	plan.Groups = []preparedDeleteTarget{{AdminPlanDeleteItemPreview: AdminPlanDeleteItemPreview{ID: "g1", Name: "G1"}}}
	summary := buildAdminDeleteAuditSummary(plan, true)
	if summary["freeDelete"] != true || summary["deleteAgents"] == nil || summary["deleteGroups"] == nil {
		t.Fatalf("unexpected audit summary: %+v", summary)
	}
}

func TestPlatformAdminDeleteSplitActiveGuards(t *testing.T) {
	o := &Orchestrator{
		agents: map[string]*AgentRecord{
			"a-idle": {ID: "a-idle", Status: "idle"},
			"a-busy": {ID: "a-busy", Status: "working", activeByThread: map[string]int{"grp-1": 1}},
		},
		threads: map[string]*ThreadRecord{
			"grp-1": {ID: "grp-1", Type: "group", Members: []string{"a-busy"}},
			"grp-wf": {
				ID: "grp-wf", Type: "group",
				Workflow: &protocol.WorkflowState{
					Status: protocol.WorkflowStatusWaitingApproval,
					Steps:  []protocol.WorkflowStep{{AgentID: "a-idle"}},
				},
			},
			"grp-idle": {ID: "grp-idle", Type: "group"},
		},
		activeTurns: map[string]*activeTurnState{},
		liveTurns:   map[string]*liveTurnSnapshot{},
		sessions:    map[string]*activeSession{},
		turnCancels: map[string]context.CancelFunc{},
	}

	o.mu.Lock()
	defer o.mu.Unlock()
	if !o.isAgentActiveForDeleteLocked("a-busy", nil) {
		t.Fatal("working agent must be active")
	}
	if !o.isAgentActiveForDeleteLocked("a-idle", nil) {
		t.Fatal("agent in waiting_approval workflow must be active")
	}
	if !o.isGroupActiveForDeleteLocked("grp-1", nil) || !o.isGroupActiveForDeleteLocked("grp-wf", nil) {
		t.Fatal("groups with active member or workflow must be active")
	}
	if o.isGroupActiveForDeleteLocked("grp-idle", nil) {
		t.Fatal("idle group should not be active")
	}
	if !o.isThreadTurnActiveLocked("grp-idle", []storage.ThreadRunRow{{ThreadID: "grp-idle"}}) {
		t.Fatal("running thread run must mark thread active")
	}
}

func TestPlatformAdminDeleteSplitClockRace(t *testing.T) {
	o := &Orchestrator{}
	fixed := time.Unix(1_700_000_000, 0)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			o.setAdminNowFuncForTest(func() time.Time { return fixed })
		}()
		go func() {
			defer wg.Done()
			_ = o.adminNow()
		}()
	}
	wg.Wait()
	if !o.adminNow().Equal(fixed) {
		t.Fatalf("expected fixed time %v, got %v", fixed, o.adminNow())
	}
	o.setAdminNowFuncForTest(nil)
}
