package orchestrator

import (
	"context"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) onTurnStartRuntime(ctx context.Context, threadID, wsID, agentID, turnID string, isWatchdogNudge bool) bool {
	if ctx != nil && ctx.Err() != nil {
		return false
	}
	o.markStartupRecoveryHandled(threadID)

	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch[threadID] {
		o.auto.runtimeMu.Unlock()
		return false
	}
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok || row.Status == storage.RunStatusUserStopped {
		o.auto.runtimeMu.Unlock()
		return false
	}
	if strings.TrimSpace(wsID) != "" {
		row.WorkspaceID = storage.NormalizeWorkspaceScope(wsID)
	}
	row.Status = storage.RunStatusRunning
	row.ActiveAgentID = agentID
	row.ActiveTurnID = turnID
	row.HasSideEffect = false
	if !isWatchdogNudge {
		row.LastProgressAt = time.Now().UnixMilli()
	}
	row.PausedReason = ""
	saved := o.persistThreadRunRow(row)
	o.auto.runtimeMu.Unlock()

	o.broadcastRuntimeState(saved)
	return true
}

func (o *Orchestrator) markTurnSideEffect(threadID, wsID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.auto.runtimeMu.Lock()
	defer o.auto.runtimeMu.Unlock()
	scope := strings.TrimSpace(wsID)
	if scope == "" {
		o.mu.Lock()
		scope = o.resolveThreadWorkspaceIDLocked(o.threads[threadID])
		o.mu.Unlock()
	} else {
		scope = storage.NormalizeWorkspaceScope(scope)
	}
	if o.store != nil {
		_ = o.store.MarkThreadRunSideEffect(threadID, scope)
	}
	o.mu.Lock()
	if th, ok := o.threads[threadID]; ok && th != nil {
		th.RunHasSideEffect = true
	}
	o.mu.Unlock()
}

func (o *Orchestrator) recordThreadRunProgress(threadID string, madeProgress bool) int {
	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch[threadID] {
		o.auto.runtimeMu.Unlock()
		return 0
	}
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok || row.Status == storage.RunStatusUserStopped {
		o.auto.runtimeMu.Unlock()
		return 0
	}
	if madeProgress {
		row.NoProgressTurns = 0
		row.LastProgressAt = time.Now().UnixMilli()
	} else {
		row.NoProgressTurns++
	}
	saved := o.persistThreadRunRow(row)
	o.auto.runtimeMu.Unlock()

	o.broadcastRuntimeState(saved)
	return saved.NoProgressTurns
}

func (o *Orchestrator) finalizeThreadRunIfNotShutdown(ctx context.Context, threadID, status, pausedReason string) {
	if ctx != nil && ctx.Err() != nil {
		return
	}
	o.mu.Lock()
	closed := o.closed
	o.mu.Unlock()
	if closed {
		return
	}
	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch[threadID] {
		o.auto.runtimeMu.Unlock()
		return
	}
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok || row.Status == storage.RunStatusUserStopped || row.Status == storage.RunStatusAwaitingApproval {
		o.auto.runtimeMu.Unlock()
		return
	}
	row.Status = storage.NormalizeRunStatus(status)
	row.ActiveAgentID = ""
	row.ActiveTurnID = ""
	row.HasSideEffect = false
	row.PausedReason = pausedReason
	if row.Status == storage.RunStatusCompleted || row.Status == storage.RunStatusIdle {
		row.NoProgressTurns = 0
	}
	saved := o.persistThreadRunRow(row)
	o.auto.runtimeMu.Unlock()

	o.broadcastRuntimeState(saved)
}

func (o *Orchestrator) clearActiveTurnPreserveRunning(threadID string) {
	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch[threadID] {
		o.auto.runtimeMu.Unlock()
		return
	}
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok || row.Status != storage.RunStatusRunning {
		o.auto.runtimeMu.Unlock()
		return
	}
	row.ActiveTurnID = ""
	row.HasSideEffect = false
	row.UpdatedAt = time.Now().UnixMilli()
	updated := true
	if o.store != nil {
		updated, _ = o.store.UpdateThreadRunIfStatus(row, storage.RunStatusRunning)
	}
	if updated {
		o.mu.Lock()
		o.syncThreadRunToMemoryLocked(row.ThreadID, row)
		o.mu.Unlock()
	}
	o.auto.runtimeMu.Unlock()
	if updated {
		o.broadcastRuntimeState(row)
	}
}
