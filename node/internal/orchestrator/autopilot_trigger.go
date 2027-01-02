package orchestrator

import (
	"context"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	autopilotWaveBusyMsg   = "当前波次正在执行中，请等待本波结束或点击「立即停止」后再操作。"
	autopilotNotEnabledMsg = "全自动进化尚未开启，请先开启全自动进化开关后再启动下一波。"
	autopilotNoLeadMsg     = "群内未找到可执行任务的成员，请先添加群成员后再启动下一波。"
)

func (o *Orchestrator) hasActiveTurnForThread(threadID string) bool {
	o.mu.Lock()
	active := o.isThreadTurnActiveLocked(threadID, nil)
	o.mu.Unlock()
	return active
}

func (o *Orchestrator) resetAutopilotBreakerState(threadID string, ap storage.ThreadRunAutopilotRow) (storage.ThreadRunAutopilotRow, storage.ThreadRunRow, bool) {
	ap.ConsecutiveFailures = 0
	ap.HandoffStreak = 0
	ap.LastStopReason = ""
	ap.CooldownUntilMs = 0
	if ap.WaveTurns >= ap.Config.MaxTurnsPerWave {
		ap.WaveTurns = 0
	}
	savedAp := o.persistAndSyncAutopilot(threadID, ap)

	o.auto.runtimeMu.Lock()
	runRow, okRow := o.getOrInitThreadRunRow(threadID)
	if okRow {
		runRow.NoProgressTurns = 0
		runRow.PausedReason = ""
		runRow.LastProgressAt = o.autopilotNow().UnixMilli()
		if runRow.Status == storage.RunStatusStalled || runRow.Status == storage.RunStatusUserStopped {
			runRow.Status = storage.RunStatusIdle
		}
		runRow = o.persistThreadRunRow(runRow)
	}
	o.auto.runtimeMu.Unlock()
	return savedAp, runRow, okRow
}

// TriggerAutopilotWave handles manual immediate wave dispatch or breaker-only reset for a free group.
func (o *Orchestrator) TriggerAutopilotWave(ctx context.Context, threadID string, resetBreakers, resetOnly bool) {
	tid := strings.TrimSpace(threadID)
	if tid == "" || ctx.Err() != nil {
		return
	}

	thMu := o.getThreadTurnMutex(tid)
	if !thMu.TryLock() {
		o.emitThreadErrorEvent(tid, protocol.CodeAutopilotWaveBusy, autopilotWaveBusyMsg)
		o.broadcastAutopilotAuthoritativeState(tid)
		return
	}
	defer thMu.Unlock()

	if ctx.Err() != nil {
		return
	}
	if o.hasActiveTurnForThread(tid) {
		o.emitThreadErrorEvent(tid, protocol.CodeAutopilotWaveBusy, autopilotWaveBusyMsg)
		o.broadcastAutopilotAuthoritativeState(tid)
		return
	}

	ap, ok := o.loadThreadAutopilot(tid)
	if !ok {
		o.emitThreadErrorEvent(tid, "invalid_autopilot_config", "仅普通项目群支持全自动进化操作。")
		return
	}

	if resetOnly {
		o.clearUserStoppedLatch(tid)
		o.cancelAutopilotCooldown(tid, false)
		_, runRow, okRow := o.resetAutopilotBreakerState(tid, ap)
		if okRow {
			o.broadcastRuntimeState(runRow)
		}
		o.MarkSyncDirty()
		return
	}

	if !ap.Enabled {
		o.emitThreadErrorEvent(tid, protocol.CodeAutopilotNotEnabled, autopilotNotEnabledMsg)
		o.broadcastAutopilotAuthoritativeState(tid)
		return
	}

	leadID := o.resolveAutopilotLeadAgent(tid)
	if leadID == "" {
		o.emitThreadErrorEvent(tid, "invalid_autopilot_config", autopilotNoLeadMsg)
		o.broadcastAutopilotAuthoritativeState(tid)
		return
	}

	// Daily budget exhaustion cannot be bypassed by resetBreakers; check before mutating breaker state.
	if ap.WavesToday >= ap.Config.MaxWavesPerDay {
		_, _ = o.CheckAutopilotPreStep(ctx, tid, leadID)
		return
	}

	o.cancelAutopilotCooldown(tid, false)
	o.clearUserStoppedLatch(tid)

	if resetBreakers {
		var runRow storage.ThreadRunRow
		var okRow bool
		ap, runRow, okRow = o.resetAutopilotBreakerState(tid, ap)
		if okRow {
			o.broadcastRuntimeState(runRow)
		}
	} else if ap.CooldownUntilMs > 0 {
		ap.CooldownUntilMs = 0
		ap = o.persistAndSyncAutopilot(tid, ap)
		if row, okRow := o.getOrInitThreadRunRow(tid); okRow {
			o.broadcastRuntimeState(row)
		}
	}

	if _, blocked := o.CheckAutopilotPreStep(ctx, tid, leadID); blocked {
		return
	}

	wctx := o.buildAutopilotWaveContext(ctx, tid, ap.Config)
	sigCount := wctx.SignalCount
	o.applyAutopilotContextSignals(tid, wctx.ConstitutionPath, wctx.ConstitutionFound, &sigCount, wctx.Signals)
	if row, okRow := o.getOrInitThreadRunRow(tid); okRow {
		o.broadcastRuntimeState(row)
	}
	o.MarkSyncDirty()

	turnCtx, cancelTurn := context.WithCancel(ctx)
	turnGen := o.setTurnCancel(tid, cancelTurn)
	defer func() {
		cancelTurn()
		o.clearTurnCancelIfMatch(tid, turnGen)
	}()
	prompt := "【手动立即开波】\n" + formatAutopilotWakeupPrompt(max(1, ap.WaveIndex), ap.WavesToday, ap.Config.MaxWavesPerDay, wctx)
	o.dispatchChainWithCheckpoint(turnCtx, tid, []relayStep{{agentID: leadID, prompt: prompt, hop: 1}}, 0, -1, nil, a2aTurnMeta{TriggerMode: TriggerModeSystem, HopCount: 1})
}
