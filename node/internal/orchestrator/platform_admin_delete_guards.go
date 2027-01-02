package orchestrator

import (
	"strconv"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func parseEntityIDTimestampMs(id string) int64 {
	parts := strings.Split(strings.TrimSpace(id), "_")
	if len(parts) < 2 {
		return 0
	}
	v, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || v <= 0 {
		return 0
	}
	if v >= 1e17 {
		return v / int64(time.Millisecond)
	}
	if v >= 1e12 {
		return v
	}
	return 0
}

func (o *Orchestrator) queryAdminEntityDeleteMeta(entityID, threadID string, isAgent bool, memMsgs int) (createdAtMs int64, msgCount, memCount int) {
	msgCount = memMsgs
	if o.store != nil {
		var dbMsgs, dbMems int
		createdAtMs, dbMsgs, dbMems = o.store.GetAdminEntityDeleteMeta(entityID, threadID, isAgent)
		if dbMsgs > msgCount {
			msgCount = dbMsgs
		}
		memCount = dbMems
	}
	if createdAtMs <= 0 {
		createdAtMs = parseEntityIDTimestampMs(entityID)
	}
	return createdAtMs, msgCount, memCount
}

func (o *Orchestrator) buildDeleteTargetInfo(id, name, wsID, wsLabel, threadID string, isAgent bool, memMsgs int, now time.Time) preparedDeleteTarget {
	createdAtMs, msgCnt, memCnt := o.queryAdminEntityDeleteMeta(id, threadID, isAgent, memMsgs)
	age, ageMin := time.Duration(-1), -1
	if createdAtMs > 0 {
		age = now.Sub(time.UnixMilli(createdAtMs))
		if age >= 0 {
			ageMin = int(age / time.Minute)
		}
	}
	return preparedDeleteTarget{
		AdminPlanDeleteItemPreview: AdminPlanDeleteItemPreview{
			ID: id, Name: name, WorkspaceID: wsID, WorkspaceLabel: wsLabel,
			MessageCount: msgCnt, MemoryCount: memCnt, AgeMinutes: ageMin,
		},
		CreatedAtMs: createdAtMs,
		Age:         age,
	}
}

func (o *Orchestrator) isThreadTurnActiveLocked(threadID string, runningRuns []storage.ThreadRunRow) bool {
	if o.turnCancels[threadID] != nil {
		return true
	}
	if th := o.threads[threadID]; th != nil && th.RunStatus == storage.RunStatusRunning {
		return true
	}
	for _, at := range o.activeTurns {
		if at != nil && at.ThreadID == threadID {
			return true
		}
	}
	for _, lt := range o.liveTurns {
		if lt != nil && lt.ThreadID == threadID {
			return true
		}
	}
	prefix := threadID + ":"
	for k, as := range o.sessions {
		if as != nil && as.inFlight > 0 && strings.HasPrefix(k, prefix) {
			return true
		}
	}
	for _, rr := range runningRuns {
		if rr.ThreadID == threadID {
			return true
		}
	}
	return false
}

func (o *Orchestrator) isAgentActiveForDeleteLocked(agentID string, runningRuns []storage.ThreadRunRow) bool {
	ag := o.agents[agentID]
	if ag != nil && (ag.activeTurnCount > 0 || ag.Status == "working" || ag.Status == "waiting") {
		return true
	}
	if o.isThreadTurnActiveLocked("dm-"+agentID, runningRuns) || o.agentHoldsLeaseOrWorkflowLocked(agentID, ag) {
		return true
	}
	for _, at := range o.activeTurns {
		if at != nil && at.AgentID == agentID {
			return true
		}
	}
	for _, lt := range o.liveTurns {
		if lt != nil && lt.AgentID == agentID {
			return true
		}
	}
	for k, as := range o.sessions {
		if as != nil && as.inFlight > 0 && strings.HasSuffix(k, ":"+agentID) {
			return true
		}
	}
	for _, rr := range runningRuns {
		if rr.ActiveAgentID == agentID {
			return true
		}
	}
	return false
}

func agentInActiveWorkflowLocked(th *ThreadRecord, agentID string) bool {
	if th == nil || th.Workflow == nil || (th.Workflow.Status != protocol.WorkflowStatusRunning && th.Workflow.Status != protocol.WorkflowStatusWaitingApproval) {
		return false
	}
	for _, st := range th.Workflow.Steps {
		if st.AgentID == agentID {
			return true
		}
	}
	return false
}

func (o *Orchestrator) agentHoldsLeaseOrWorkflowLocked(agentID string, ag *AgentRecord) bool {
	if o.leases != nil {
		if ag != nil && strings.TrimSpace(ag.WorkspacePath) != "" && o.leases.Holder(ag.WorkspacePath) == agentID {
			return true
		}
		if dm := o.threads["dm-"+agentID]; dm != nil && strings.TrimSpace(dm.WorkspacePath) != "" && o.leases.Holder(dm.WorkspacePath) == agentID {
			return true
		}
	}
	for _, th := range o.threads {
		if th == nil {
			continue
		}
		if (o.leases != nil && strings.TrimSpace(th.WorkspacePath) != "" && o.leases.Holder(th.WorkspacePath) == agentID) || agentInActiveWorkflowLocked(th, agentID) {
			return true
		}
	}
	return false
}

func (o *Orchestrator) isGroupActiveForDeleteLocked(groupID string, runningRuns []storage.ThreadRunRow) bool {
	if o.isThreadTurnActiveLocked(groupID, runningRuns) {
		return true
	}
	th := o.threads[groupID]
	if th == nil {
		return false
	}
	if th.Workflow != nil && (th.Workflow.Status == protocol.WorkflowStatusRunning || th.Workflow.Status == protocol.WorkflowStatusWaitingApproval) {
		return true
	}
	for _, mid := range th.Members {
		if ma := o.agents[mid]; ma != nil && ma.activeByThread != nil && ma.activeByThread[groupID] > 0 {
			return true
		}
	}
	return false
}
