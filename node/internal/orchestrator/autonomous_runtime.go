package orchestrator

import (
	"context"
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
	runtimeMu                   sync.Mutex
	userStoppedLatch            map[string]bool
	startupRecoveryPending      map[string]bool
	workflowRecoverySystem      map[string]bool
	brokenChainGen              map[string]uint64
	brokenChainCancels          map[string]context.CancelFunc
	recoveryDelay               time.Duration
	brokenChainDelay            time.Duration
	watchdogInterval            time.Duration
	quotaBreaker                *QuotaCircuitBreaker
	evalHardTimeout             time.Duration
	evalDailyLimit              int
	evalLaneInvoker             EvalLaneInvoker
	autopilotNowFn              func() time.Time
	autopilotCooldownDelayFn    func(cooldownSec int) time.Duration
	autopilotCooldowns          map[string]*autopilotCooldownEntry
	autopilotCooldownGen        map[string]uint64
	autopilotSummaryEmitted     map[string]bool
	autopilotRecoveredCooldowns map[string]int64
}

func newAutonomousState() autonomousState {
	return autonomousState{
		userStoppedLatch:            map[string]bool{},
		startupRecoveryPending:      map[string]bool{},
		workflowRecoverySystem:      map[string]bool{},
		brokenChainGen:              map[string]uint64{},
		brokenChainCancels:          map[string]context.CancelFunc{},
		recoveryDelay:               DefaultRecoveryDelay,
		brokenChainDelay:            DefaultBrokenChainDelay,
		watchdogInterval:            DefaultWatchdogInterval,
		quotaBreaker:                NewQuotaCircuitBreaker(),
		autopilotCooldowns:          map[string]*autopilotCooldownEntry{},
		autopilotCooldownGen:        map[string]uint64{},
		autopilotSummaryEmitted:     map[string]bool{},
		autopilotRecoveredCooldowns: map[string]int64{},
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
	var ap *protocol.ThreadAutopilotState
	o.mu.Lock()
	if th, ok := o.threads[row.ThreadID]; ok && th != nil && th.Autopilot != nil {
		ap = th.Autopilot.Clone()
	}
	o.mu.Unlock()
	payload := map[string]any{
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
	}
	if ap != nil {
		payload["autopilot"] = ap
	}
	o.sendEnv(protocol.EnvelopeTypeRuntimeStateUpdated, row.ThreadID, row.ActiveAgentID, payload)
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
