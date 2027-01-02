package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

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
	if norm == storage.RunModeDiscussion {
		o.disableAutopilotOnStop(threadID, "已切回讨论模式，全自动进化已关闭")
	}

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
	o.disableAutopilotOnStop(threadID, "用户已手动停止")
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
	o.resetAutopilotBreakersOnClear(threadID)

	o.broadcastRuntimeState(saved)
	o.drainRecoveredPendingQueue(ctx, threadID, saved.WorkspaceID)
}
