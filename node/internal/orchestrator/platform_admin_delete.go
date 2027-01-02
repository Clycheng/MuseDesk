package orchestrator

import (
	"context"
	"fmt"
	"net/http"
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
