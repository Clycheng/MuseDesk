package orchestrator

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	AdminMaxUpdateGroups  = 5
	AdminMaxDeleteAgents  = 20
	AdminMaxDeleteGroups  = 5
	AdminFreeDeleteWindow = 30 * time.Minute
)

type AdminDeletedEntityRef struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	WorkspaceID string `json:"workspaceId"`
}

type AdminPlanDeleteItemPreview struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	WorkspaceID    string `json:"workspaceId"`
	WorkspaceLabel string `json:"workspaceLabel"`
	MessageCount   int    `json:"messageCount"`
	MemoryCount    int    `json:"memoryCount"`
	AgeMinutes     int    `json:"ageMinutes"`
}

type preparedDeleteTarget struct {
	AdminPlanDeleteItemPreview
	CreatedAtMs int64
	Age         time.Duration
}

type preparedDeletePlan struct {
	Agents []preparedDeleteTarget
	Groups []preparedDeleteTarget
}

var (
	adminClockMu  sync.RWMutex
	adminClockMap = map[*Orchestrator]func() time.Time{}
)

func (o *Orchestrator) adminNow() time.Time {
	adminClockMu.RLock()
	fn := adminClockMap[o]
	adminClockMu.RUnlock()
	if fn != nil {
		return fn()
	}
	return time.Now()
}

func (o *Orchestrator) setAdminNowFuncForTest(fn func() time.Time) {
	adminClockMu.Lock()
	if fn == nil {
		delete(adminClockMap, o)
	} else {
		adminClockMap[o] = fn
	}
	adminClockMu.Unlock()
}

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
		if items, err := o.store.ListMemoryItems(threadID); err == nil {
			memCount = len(items)
		}
	}
	if o.dataDir != "" {
		dsn := fmt.Sprintf("file:%s?mode=ro&_pragma=busy_timeout(2000)", filepath.Join(o.dataDir, "node.db"))
		if db, err := sql.Open("sqlite", dsn); err == nil {
			defer func() { _ = db.Close() }()
			q := `SELECT created_at FROM threads WHERE id = ?`
			if isAgent {
				q = `SELECT created_at FROM agents WHERE id = ?`
			}
			_ = db.QueryRow(q, entityID).Scan(&createdAtMs)
			var dbMsgs, dbMems int
			if db.QueryRow(`SELECT COUNT(*) FROM messages WHERE thread_id = ?`, threadID).Scan(&dbMsgs) == nil && dbMsgs > msgCount {
				msgCount = dbMsgs
			}
			if db.QueryRow(`SELECT COUNT(*) FROM memory_items WHERE thread_id = ?`, threadID).Scan(&dbMems) == nil && dbMems > memCount {
				memCount = dbMems
			}
		}
	}
	if createdAtMs <= 0 {
		createdAtMs = parseEntityIDTimestampMs(entityID)
	}
	return createdAtMs, msgCount, memCount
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
		if th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusRunning {
			continue
		}
		for _, st := range th.Workflow.Steps {
			if st.AgentID == agentID {
				return true
			}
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

func (o *Orchestrator) validateAdminDeletePlan(
	callerAgentID, callerScopeID string,
	delAgentIDs, delGroupIDs []string,
	wsByID, wsByPath map[string]storage.WorkspaceRow,
) (*preparedDeletePlan, int, string, string) {
	plan := &preparedDeletePlan{}
	if len(delAgentIDs) == 0 && len(delGroupIDs) == 0 {
		return plan, 0, "", ""
	}
	now := o.adminNow()
	var runningRuns []storage.ThreadRunRow
	if o.store != nil {
		runningRuns, _ = o.store.ListRunningThreadRuns()
	}
	for _, id := range delAgentIDs {
		target, code, status, detail := o.validateSingleDeleteAgent(callerAgentID, callerScopeID, id, wsByID, wsByPath, runningRuns, now)
		if target.ID != "" {
			plan.Agents = append(plan.Agents, target)
		}
		if code != 0 {
			return plan, code, status, detail
		}
	}
	for _, gid := range delGroupIDs {
		target, code, status, detail := o.validateSingleDeleteGroup(callerScopeID, gid, wsByID, wsByPath, runningRuns, now)
		if target.ID != "" {
			plan.Groups = append(plan.Groups, target)
		}
		if code != 0 {
			return plan, code, status, detail
		}
	}
	return plan, 0, "", ""
}

func (o *Orchestrator) validateSingleDeleteAgent(
	callerAgentID, callerScopeID, targetID string,
	wsByID, wsByPath map[string]storage.WorkspaceRow,
	runningRuns []storage.ThreadRunRow,
	now time.Time,
) (preparedDeleteTarget, int, string, string) {
	o.mu.Lock()
	ag, dm := o.agents[targetID], o.threads["dm-"+targetID]
	active := o.isAgentActiveForDeleteLocked(targetID, runningRuns)
	var agName, agWSID, agWSPath string
	var isAdmin bool
	var memMsgs int
	if ag != nil {
		agName, agWSPath, isAdmin = ag.Name, ag.WorkspacePath, ag.IsPlatformAdmin
	}
	if dm != nil {
		agWSID, memMsgs = strings.TrimSpace(dm.WorkspaceID), len(dm.Messages)
		if strings.TrimSpace(agWSPath) == "" {
			agWSPath = dm.WorkspacePath
		}
	}
	o.mu.Unlock()

	if o.store != nil && !isAdmin {
		if persistedAdmin, err := o.store.IsAgentPlatformAdmin(targetID); err == nil && persistedAdmin {
			isAdmin = true
		}
	}
	scopeID, wsLabel, _ := o.workspaceDisplayInfo(agWSID, agWSPath, wsByID, wsByPath)
	target := o.buildDeleteTargetInfo(targetID, agName, scopeID, wsLabel, "dm-"+targetID, true, memMsgs, now)
	if targetID == callerAgentID || isAdmin {
		return target, http.StatusForbidden, "blocked_protected_agent", fmt.Sprintf("cannot delete protected platform admin agent %q", targetID)
	}
	if ag == nil {
		return target, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("deleteAgentIds target %q not found", targetID)
	}
	if scopeID == "" || scopeID != callerScopeID {
		return target, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("cannot delete cross-workspace agent %q (%s != %s)", targetID, scopeID, callerScopeID)
	}
	if active {
		return target, http.StatusConflict, "blocked_active_turn", fmt.Sprintf("cannot delete agent %q while it has an active turn, workflow, or lease", targetID)
	}
	return target, 0, "", ""
}

func (o *Orchestrator) validateSingleDeleteGroup(
	callerScopeID, groupID string,
	wsByID, wsByPath map[string]storage.WorkspaceRow,
	runningRuns []storage.ThreadRunRow,
	now time.Time,
) (preparedDeleteTarget, int, string, string) {
	o.mu.Lock()
	th := o.threads[groupID]
	active := o.isGroupActiveForDeleteLocked(groupID, runningRuns)
	var name, wsID, wsPath, thType string
	var memMsgs int
	if th != nil {
		name, wsID, wsPath, thType, memMsgs = th.Name, strings.TrimSpace(th.WorkspaceID), th.WorkspacePath, th.Type, len(th.Messages)
	}
	o.mu.Unlock()

	scopeID, wsLabel, _ := o.workspaceDisplayInfo(wsID, wsPath, wsByID, wsByPath)
	target := o.buildDeleteTargetInfo(groupID, name, scopeID, wsLabel, groupID, false, memMsgs, now)
	if th == nil || thType != "group" {
		return target, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("deleteGroupIds target %q not found", groupID)
	}
	if scopeID == "" || scopeID != callerScopeID {
		return target, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("cannot delete cross-workspace group %q (%s != %s)", groupID, scopeID, callerScopeID)
	}
	if active {
		return target, http.StatusConflict, "blocked_active_turn", fmt.Sprintf("cannot delete group %q while it has an active turn or running workflow", groupID)
	}
	return target, 0, "", ""
}

func (o *Orchestrator) reverifyAdminDeleteGuardrails(callerAgentID, callerScopeID string, prepDeletes *preparedDeletePlan, wsByID, wsByPath map[string]storage.WorkspaceRow) (int, string, string) {
	if prepDeletes == nil || (len(prepDeletes.Agents) == 0 && len(prepDeletes.Groups) == 0) {
		return 0, "", ""
	}
	aIDs, gIDs := make([]string, 0, len(prepDeletes.Agents)), make([]string, 0, len(prepDeletes.Groups))
	for _, a := range prepDeletes.Agents {
		aIDs = append(aIDs, a.ID)
	}
	for _, g := range prepDeletes.Groups {
		gIDs = append(gIDs, g.ID)
	}
	_, code, status, detail := o.validateAdminDeletePlan(callerAgentID, callerScopeID, aIDs, gIDs, wsByID, wsByPath)
	return code, status, detail
}

func isEligibleForAdminFreeDelete(req AdminApplyPlanRequest, nonUserTurn bool, prepDeletes *preparedDeletePlan) bool {
	if nonUserTurn || prepDeletes == nil || len(req.CreateAgents) > 0 || len(req.CreateGroups) > 0 || len(req.UpdateGroups) > 0 {
		return false
	}
	if len(prepDeletes.Agents) == 0 && len(prepDeletes.Groups) == 0 {
		return false
	}
	for _, list := range [][]preparedDeleteTarget{prepDeletes.Agents, prepDeletes.Groups} {
		for _, t := range list {
			if t.CreatedAtMs <= 0 || t.Age < 0 || t.Age > AdminFreeDeleteWindow {
				return false
			}
		}
	}
	return true
}

func buildAdminDeletePreviewItems(list []preparedDeleteTarget) []AdminPlanDeleteItemPreview {
	if len(list) == 0 {
		return nil
	}
	out := make([]AdminPlanDeleteItemPreview, 0, len(list))
	for _, item := range list {
		out = append(out, item.AdminPlanDeleteItemPreview)
	}
	return out
}

func buildAdminDeleteAuditSummary(prepDeletes *preparedDeletePlan, freeDelete bool) map[string]any {
	if prepDeletes == nil || (len(prepDeletes.Agents) == 0 && len(prepDeletes.Groups) == 0) {
		return nil
	}
	res := map[string]any{"freeDelete": freeDelete}
	if len(prepDeletes.Agents) > 0 {
		res["deleteAgents"] = buildAdminDeletePreviewItems(prepDeletes.Agents)
	}
	if len(prepDeletes.Groups) > 0 {
		res["deleteGroups"] = buildAdminDeletePreviewItems(prepDeletes.Groups)
	}
	return res
}

func (o *Orchestrator) executeAdminDeletions(ctx context.Context, prepDeletes *preparedDeletePlan) ([]AdminDeletedEntityRef, []AdminDeletedEntityRef, []string) {
	if prepDeletes == nil {
		return nil, nil, nil
	}
	var delGroups, delAgents []AdminDeletedEntityRef
	var errs []string
	for _, g := range prepDeletes.Groups {
		if err := o.DeleteGroup(ctx, g.ID); err != nil {
			errs = append(errs, fmt.Sprintf("删除群聊「%s」失败：%v", g.Name, err))
			continue
		}
		delGroups = append(delGroups, AdminDeletedEntityRef{ID: g.ID, Name: g.Name, WorkspaceID: g.WorkspaceID})
	}
	for _, a := range prepDeletes.Agents {
		if err := o.DeleteAgent(ctx, a.ID); err != nil {
			errs = append(errs, fmt.Sprintf("删除员工「%s」失败：%v", a.Name, err))
			continue
		}
		delAgents = append(delAgents, AdminDeletedEntityRef{ID: a.ID, Name: a.Name, WorkspaceID: a.WorkspaceID})
	}
	return delAgents, delGroups, errs
}

func (o *Orchestrator) executeAdminFreeDelete(
	ctx context.Context, aid, callerName, tid, callerScopeID, turnKey, summary string,
	prepDeletes *preparedDeletePlan, wsByID, wsByPath map[string]storage.WorkspaceRow,
) (int, AdminApplyPlanResult) {
	o.mu.Lock()
	curCaller, turn := o.agents[aid], o.activeTurns[turnKey]
	if curCaller == nil || !curCaller.IsPlatformAdmin {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, summary, "blocked_not_admin", buildAdminDeleteAuditSummary(prepDeletes, false), "platform admin revoked before free delete")
	}
	if turn == nil || turn.TriggerMode != "user" || turn.HopCount > 0 || turn.GroupRelayHop > 0 {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, summary, "blocked_relayed_turn", buildAdminDeleteAuditSummary(prepDeletes, false), "active user turn ended before free delete")
	}
	if turn.AdminPlanApplied >= AdminMaxAppliedPerTurn {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusTooManyRequests, aid, callerName, tid, summary, "blocked_rate_limit", buildAdminDeleteAuditSummary(prepDeletes, false), "per-turn applied limit already reached")
	}
	o.mu.Unlock()
	if code, status, detail := o.reverifyAdminDeleteGuardrails(aid, callerScopeID, prepDeletes, wsByID, wsByPath); code != 0 {
		return o.failAdminPlan(code, aid, callerName, tid, summary, status, buildAdminDeleteAuditSummary(prepDeletes, false), detail)
	}
	o.mu.Lock()
	if curTurn := o.activeTurns[turnKey]; curTurn != nil {
		curTurn.AdminPlanApplied++
	}
	o.mu.Unlock()

	delAgents, delGroups, errs := o.executeAdminDeletions(ctx, prepDeletes)
	status, decision, errMsg := "applied", "free_deleted", ""
	if len(errs) > 0 {
		status, decision, errMsg = "partial_failed", "partial_failed", sanitizeWorkflowErrorMessage(strings.Join(errs, "；"))
	}
	auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", summary, decision, buildAdminDeleteAuditSummary(prepDeletes, true), errMsg)
	receipt := protocol.AdminReceipt{
		ID: fmt.Sprintf("ar_%d_%d", o.adminNow().UnixNano(), o.seq.Add(1)), AuditID: auditID,
		Summary: summary, Status: status, ErrorMessage: errMsg, CreatedAt: o.adminNow().UnixMilli(),
	}
	o.mu.Lock()
	if curTurn := o.activeTurns[turnKey]; curTurn != nil {
		curTurn.AdminReceipts = append(curTurn.AdminReceipts, receipt)
	}
	if snap := o.liveTurns[tid]; snap != nil && snap.AgentID == aid {
		snap.AdminReceipts = append(snap.AdminReceipts, receipt)
	}
	o.mu.Unlock()
	o.sendEnv("agent.event", tid, aid, map[string]any{"kind": "admin.receipt", "receipt": receipt})
	o.MarkSyncDirty()
	return http.StatusOK, AdminApplyPlanResult{
		OK: status == "applied", Status: status, AuditID: auditID,
		DeletedAgents: delAgents, DeletedGroups: delGroups, FreeDelete: true,
		Message: fmt.Sprintf("Free-deleted %d employee(s) and %d group(s) within 30m window.", len(delAgents), len(delGroups)),
	}
}
