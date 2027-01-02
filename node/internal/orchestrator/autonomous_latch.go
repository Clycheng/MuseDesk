package orchestrator

import (
	"strings"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) setUserStoppedLatch(threadID string) {
	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch == nil {
		o.auto.userStoppedLatch = map[string]bool{}
	}
	o.auto.userStoppedLatch[threadID] = true
	o.auto.runtimeMu.Unlock()
}

func (o *Orchestrator) clearUserStoppedLatch(threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	var broadcastRow *storage.ThreadRunRow
	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch != nil {
		delete(o.auto.userStoppedLatch, threadID)
	}
	if row, ok := o.getOrInitThreadRunRow(threadID); ok && row.Status == storage.RunStatusUserStopped {
		row.Status = storage.RunStatusIdle
		row.PausedReason = ""
		row.ActiveAgentID = ""
		row.ActiveTurnID = ""
		row.HasSideEffect = false
		saved := o.persistThreadRunRow(row)
		broadcastRow = &saved
	}
	o.auto.runtimeMu.Unlock()
	if broadcastRow != nil {
		o.broadcastRuntimeState(*broadcastRow)
	}
}

func (o *Orchestrator) isUserStoppedLatched(threadID string) bool {
	o.auto.runtimeMu.Lock()
	latched := o.auto.userStoppedLatch != nil && o.auto.userStoppedLatch[threadID]
	o.auto.runtimeMu.Unlock()
	return latched
}

// isTargetThreadUserStopped checks both the in-memory user-stopped latch and persisted thread_runs status
// without holding o.mu across runtimeMu (preserving lock order runtimeMu -> o.mu).
func (o *Orchestrator) isTargetThreadUserStopped(threadID string) bool {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return false
	}
	if o.isUserStoppedLatched(tid) {
		return true
	}
	o.mu.Lock()
	th := o.threads[tid]
	memStopped := th != nil && th.RunStatus == storage.RunStatusUserStopped
	wsScope := ""
	if th != nil {
		wsScope = o.resolveThreadWorkspaceScopeLocked(th)
	}
	o.mu.Unlock()
	if memStopped {
		return true
	}
	if o.store != nil {
		if row, err := o.store.GetThreadRun(tid, wsScope); err == nil && row != nil && row.Status == storage.RunStatusUserStopped {
			return true
		}
	}
	return false
}

func (o *Orchestrator) persistUserStopped(threadID, reason string) {
	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch == nil {
		o.auto.userStoppedLatch = map[string]bool{}
	}
	o.auto.userStoppedLatch[threadID] = true
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		o.auto.runtimeMu.Unlock()
		return
	}
	row.Status = storage.RunStatusUserStopped
	row.ActiveAgentID = ""
	row.ActiveTurnID = ""
	row.HasSideEffect = false
	row.PausedReason = reason
	saved := o.persistThreadRunRow(row)
	o.auto.runtimeMu.Unlock()
	o.broadcastRuntimeState(saved)
}

func (o *Orchestrator) markStartupRecoveryHandled(threadID string) {
	o.mu.Lock()
	if o.auto.startupRecoveryPending != nil {
		delete(o.auto.startupRecoveryPending, threadID)
	}
	o.mu.Unlock()
}
