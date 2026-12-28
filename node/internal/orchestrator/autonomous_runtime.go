package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	DefaultRecoveryDelay    = 3 * time.Second
	DefaultBrokenChainDelay = 3 * time.Second
	DefaultWatchdogInterval = 60 * time.Second

	RecoveryVerdictSafe            = "SAFE_TO_RESUME"
	RecoveryVerdictRequireApproval = "REQUIRE_APPROVAL"
)

type autonomousState struct {
	runtimeMu              sync.Mutex
	userStoppedLatch       map[string]bool
	startupRecoveryPending map[string]bool
	workflowRecoverySystem map[string]bool
	brokenChainGen         map[string]uint64
	brokenChainCancels     map[string]context.CancelFunc
	recoveryDelay          time.Duration
	brokenChainDelay       time.Duration
	watchdogInterval       time.Duration
	quotaBreaker           *QuotaCircuitBreaker
	evalHardTimeout        time.Duration
	evalDailyLimit         int
	evalLaneInvoker        EvalLaneInvoker
}

func newAutonomousState() autonomousState {
	return autonomousState{
		userStoppedLatch:       map[string]bool{},
		startupRecoveryPending: map[string]bool{},
		workflowRecoverySystem: map[string]bool{},
		brokenChainGen:         map[string]uint64{},
		brokenChainCancels:     map[string]context.CancelFunc{},
		recoveryDelay:          DefaultRecoveryDelay,
		brokenChainDelay:       DefaultBrokenChainDelay,
		watchdogInterval:       DefaultWatchdogInterval,
		quotaBreaker:           NewQuotaCircuitBreaker(),
	}
}

func (o *Orchestrator) SetRecoveryDelay(d time.Duration) {
	o.mu.Lock()
	o.auto.recoveryDelay = d
	o.mu.Unlock()
}

func (o *Orchestrator) SetBrokenChainDelay(d time.Duration) {
	o.mu.Lock()
	o.auto.brokenChainDelay = d
	o.mu.Unlock()
}

func (o *Orchestrator) SetWatchdogInterval(d time.Duration) {
	o.mu.Lock()
	o.auto.watchdogInterval = d
	o.mu.Unlock()
}

func (o *Orchestrator) defaultRunModeLocked(th *ThreadRecord) string {
	if th != nil && th.Workflow != nil {
		return storage.RunModeExecution
	}
	return storage.RunModeDiscussion
}

// resolveThreadWorkspaceIDLocked delegates to the canonical workspace scope resolver
// so default/general threads consistently persist under "__general__" across thread_runs,
// pending_queue, and A2A side-effect tracking.
func (o *Orchestrator) resolveThreadWorkspaceIDLocked(th *ThreadRecord) string {
	return o.resolveThreadWorkspaceScopeLocked(th)
}

func (o *Orchestrator) syncThreadRunToMemoryLocked(threadID string, row storage.ThreadRunRow) {
	if th, ok := o.threads[threadID]; ok && th != nil {
		th.RunMode = row.RunMode
		th.RunStatus = row.Status
		th.RunPausedReason = row.PausedReason
		th.RunHasSideEffect = row.HasSideEffect
	}
}

func (o *Orchestrator) getOrInitThreadRunRow(threadID string) (storage.ThreadRunRow, bool) {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil {
		o.mu.Unlock()
		return storage.ThreadRunRow{}, false
	}
	wsID := o.resolveThreadWorkspaceIDLocked(th)
	defMode := o.defaultRunModeLocked(th)
	o.mu.Unlock()

	if o.store != nil {
		if existing, err := o.store.GetThreadRun(threadID, wsID); err == nil && existing != nil {
			return *existing, true
		}
	}
	return storage.ThreadRunRow{
		ThreadID:        threadID,
		WorkspaceID:     wsID,
		RunMode:         defMode,
		Status:          storage.RunStatusIdle,
		StallTimeoutSec: storage.DefaultStallTimeoutSec,
		UpdatedAt:       time.Now().UnixMilli(),
	}, true
}

func (o *Orchestrator) persistThreadRunRow(row storage.ThreadRunRow) storage.ThreadRunRow {
	row.WorkspaceID = storage.NormalizeWorkspaceScope(row.WorkspaceID)
	row.RunMode = storage.NormalizeRunMode(row.RunMode)
	row.Status = storage.NormalizeRunStatus(row.Status)
	row.UpdatedAt = time.Now().UnixMilli()
	if o.store != nil {
		_ = o.store.UpsertThreadRun(row)
	}
	o.mu.Lock()
	o.syncThreadRunToMemoryLocked(row.ThreadID, row)
	o.mu.Unlock()
	return row
}

func (o *Orchestrator) broadcastRuntimeState(row storage.ThreadRunRow) {
	o.sendEnv(protocol.EnvelopeTypeRuntimeStateUpdated, row.ThreadID, row.ActiveAgentID, map[string]any{
		"threadId":        row.ThreadID,
		"workspaceId":     row.WorkspaceID,
		"runMode":         row.RunMode,
		"runStatus":       row.Status,
		"status":          row.Status,
		"activeAgentId":   row.ActiveAgentID,
		"activeTurnId":    row.ActiveTurnID,
		"hasSideEffect":   row.HasSideEffect,
		"noProgressTurns": row.NoProgressTurns,
		"stallTimeoutSec": row.StallTimeoutSec,
		"lastProgressAt":  row.LastProgressAt,
		"lastNudgeAt":     row.LastNudgeAt,
		"pausedReason":    row.PausedReason,
		"updatedAt":       row.UpdatedAt,
	})
}

func (o *Orchestrator) broadcastRecoveryCard(row storage.ThreadRunRow, leadName, reason string) {
	o.sendEnv("runtime.recovery.card", row.ThreadID, row.ActiveAgentID, map[string]any{
		"threadId":      row.ThreadID,
		"workspaceId":   row.WorkspaceID,
		"runMode":       row.RunMode,
		"status":        row.Status,
		"hasSideEffect": row.HasSideEffect,
		"leadAgentName": leadName,
		"pausedReason":  reason,
		"actions":       []string{"continue", "skip", "stop"},
	})
}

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

// SetThreadRunMode switches a thread between "execution" and "discussion" modes immediately.
func (o *Orchestrator) SetThreadRunMode(threadID, mode string) error {
	threadID = strings.TrimSpace(threadID)
	norm := strings.ToLower(strings.TrimSpace(mode))
	if threadID == "" {
		return fmt.Errorf("threadId required")
	}
	if norm != storage.RunModeExecution && norm != storage.RunModeDiscussion {
		return fmt.Errorf("invalid runMode %q: expected execution or discussion", mode)
	}
	o.auto.runtimeMu.Lock()
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		o.auto.runtimeMu.Unlock()
		return fmt.Errorf("thread %s not found", threadID)
	}
	row.RunMode = norm
	saved := o.persistThreadRunRow(row)
	o.auto.runtimeMu.Unlock()

	o.broadcastRuntimeState(saved)
	o.MarkSyncDirty()
	return nil
}

// HandleRuntimeStop sets the user-stopped latch, clears pending_queue, interrupts active turns
// (including read-only recovery inspections), and atomically persists user_stopped.
func (o *Orchestrator) HandleRuntimeStop(ctx context.Context, threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.setUserStoppedLatch(threadID)
	o.markStartupRecoveryHandled(threadID)
	o.clearWorkflowRecoverySystem(threadID)
	o.ClearThreadQueue(threadID)
	o.InterruptThread(ctx, threadID)
	o.persistUserStopped(threadID, "用户已手动停止")
}

// HandleRuntimeResume handles user actions ("continue" | "skip" | "stop") on recovery/stalled cards.
func (o *Orchestrator) HandleRuntimeResume(ctx context.Context, threadID, action string) {
	threadID = strings.TrimSpace(threadID)
	act := strings.ToLower(strings.TrimSpace(action))
	if threadID == "" {
		return
	}
	o.markStartupRecoveryHandled(threadID)
	if act == "stop" {
		o.HandleRuntimeStop(ctx, threadID)
		return
	}
	o.clearUserStoppedLatch(threadID)

	o.mu.Lock()
	th := o.threads[threadID]
	isWorkflow := th != nil && th.Workflow != nil
	o.mu.Unlock()

	o.auto.runtimeMu.Lock()
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		o.auto.runtimeMu.Unlock()
		return
	}
	row.HasSideEffect = false
	row.NoProgressTurns = 0
	row.PausedReason = ""
	if act == "skip" {
		row.Status = storage.RunStatusIdle
		row.ActiveAgentID = ""
		row.ActiveTurnID = ""
		saved := o.persistThreadRunRow(row)
		o.auto.runtimeMu.Unlock()
		o.broadcastRuntimeState(saved)
		if isWorkflow {
			o.clearWorkflowRecoverySystem(threadID)
			o.spawnBG(func() {
				runCtx, cancel := o.withBaseContext(ctx)
				defer cancel()
				o.HandleWorkflowAction(runCtx, threadID, "skip")
			})
			return
		}
		o.drainRecoveredPendingQueue(ctx, threadID, saved.WorkspaceID)
		return
	}
	row.Status = storage.RunStatusRunning
	saved := o.persistThreadRunRow(row)
	o.auto.runtimeMu.Unlock()

	o.broadcastRuntimeState(saved)
	if !o.drainRecoveredPendingQueue(ctx, threadID, saved.WorkspaceID) {
		o.resumeCleanInterruptedRun(ctx, saved, isWorkflow)
	}
}

// HandleRuntimeClearStall resets stall counters and unlocks a stalled thread.
func (o *Orchestrator) HandleRuntimeClearStall(ctx context.Context, threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.markStartupRecoveryHandled(threadID)
	o.clearUserStoppedLatch(threadID)
	o.auto.runtimeMu.Lock()
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		o.auto.runtimeMu.Unlock()
		return
	}
	row.NoProgressTurns = 0
	row.PausedReason = ""
	row.LastProgressAt = time.Now().UnixMilli()
	if row.Status == storage.RunStatusStalled {
		row.Status = storage.RunStatusIdle
	}
	saved := o.persistThreadRunRow(row)
	o.auto.runtimeMu.Unlock()

	o.broadcastRuntimeState(saved)
	o.drainRecoveredPendingQueue(ctx, threadID, saved.WorkspaceID)
}
