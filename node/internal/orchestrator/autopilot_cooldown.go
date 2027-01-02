package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type autopilotCooldownEntry struct {
	gen    uint64
	cancel context.CancelFunc
}

func (o *Orchestrator) effectiveAutopilotCooldownDelay(cooldownSec int) time.Duration {
	if o != nil && o.auto.autopilotCooldownDelayFn != nil {
		return o.auto.autopilotCooldownDelayFn(cooldownSec)
	}
	if cooldownSec <= 0 {
		cooldownSec = protocol.DefaultAutopilotCooldownSec
	}
	return time.Duration(cooldownSec) * time.Second
}

func (o *Orchestrator) cancelAutopilotCooldown(threadID string, clearPersisted bool) {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return
	}
	var cancel context.CancelFunc
	o.auto.runtimeMu.Lock()
	if o.auto.autopilotCooldownGen == nil {
		o.auto.autopilotCooldownGen = map[string]uint64{}
	}
	o.auto.autopilotCooldownGen[tid]++
	if entry := o.auto.autopilotCooldowns[tid]; entry != nil {
		cancel = entry.cancel
		delete(o.auto.autopilotCooldowns, tid)
	}
	o.auto.runtimeMu.Unlock()
	if cancel != nil {
		cancel()
	}
	if clearPersisted {
		if ap, ok := o.loadThreadAutopilot(tid); ok && ap.CooldownUntilMs > 0 {
			ap.CooldownUntilMs = 0
			o.persistAndSyncAutopilot(tid, ap)
			if row, okRow := o.getOrInitThreadRunRow(tid); okRow {
				o.broadcastRuntimeState(row)
			}
		}
	}
}

func (o *Orchestrator) stopAllAutopilotCooldowns() {
	var cancels []context.CancelFunc
	o.auto.runtimeMu.Lock()
	for tid, entry := range o.auto.autopilotCooldowns {
		o.auto.autopilotCooldownGen[tid]++
		if entry != nil && entry.cancel != nil {
			cancels = append(cancels, entry.cancel)
		}
		delete(o.auto.autopilotCooldowns, tid)
	}
	o.auto.runtimeMu.Unlock()
	for _, fn := range cancels {
		fn()
	}
}

func (o *Orchestrator) handleAutopilotWaveDoneIdle(ctx context.Context, threadID string) {
	ap, ok := o.loadThreadAutopilot(threadID)
	if !ok || !ap.Enabled {
		return
	}
	if ap.WavesToday >= ap.Config.MaxWavesPerDay {
		reason := fmt.Sprintf("今日全自动进化已达预算上限（%d/%d 波），已自动停机等待次日重置或手动调整。", ap.WavesToday, ap.Config.MaxWavesPerDay)
		o.emitAutopilotDailySummary(threadID, ap, reason)
		o.haltAutopilotRun(ctx, threadID, storage.RunStatusCompleted, protocol.CodeAutopilotBudgetExhausted, reason, ap)
		return
	}
	delay := o.effectiveAutopilotCooldownDelay(ap.Config.CooldownSec)
	ap.CooldownUntilMs = o.autopilotNow().Add(delay).UnixMilli()
	o.persistAndSyncAutopilot(threadID, ap)
	o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusIdle, "")
	o.armAutopilotCooldownTimer(threadID, delay)
}

func (o *Orchestrator) resumeRecoveredAutopilotCooldowns() {
	o.refreshAllAutopilotConstitutionStatus()
	o.auto.runtimeMu.Lock()
	pending := o.auto.autopilotRecoveredCooldowns
	o.auto.autopilotRecoveredCooldowns = map[string]int64{}
	o.auto.runtimeMu.Unlock()
	nowMs := o.autopilotNow().UnixMilli()
	for tid, untilMs := range pending {
		if untilMs <= 0 || o.isUserStoppedLatched(tid) {
			continue
		}
		delay := time.Second
		if remMs := untilMs - nowMs; remMs > 0 {
			delay = time.Duration(remMs) * time.Millisecond
		} else if o.auto.autopilotCooldownDelayFn != nil {
			delay = o.auto.autopilotCooldownDelayFn(1)
		}
		o.armAutopilotCooldownTimer(tid, delay)
	}
}

func (o *Orchestrator) armAutopilotCooldownTimer(threadID string, delay time.Duration) {
	delay = max(delay, time.Millisecond)
	o.auto.runtimeMu.Lock()
	if o.auto.autopilotCooldowns == nil {
		o.auto.autopilotCooldowns = map[string]*autopilotCooldownEntry{}
	}
	if o.auto.autopilotCooldownGen == nil {
		o.auto.autopilotCooldownGen = map[string]uint64{}
	}
	if prev := o.auto.autopilotCooldowns[threadID]; prev != nil && prev.cancel != nil {
		prev.cancel()
	}
	o.auto.autopilotCooldownGen[threadID]++
	myGen := o.auto.autopilotCooldownGen[threadID]
	timerCtx, cancel := o.withBaseContext(context.Background())
	o.auto.autopilotCooldowns[threadID] = &autopilotCooldownEntry{gen: myGen, cancel: cancel}
	o.auto.runtimeMu.Unlock()
	if !o.spawnBG(func() {
		defer cancel()
		t := time.NewTimer(delay)
		defer t.Stop()
		select {
		case <-timerCtx.Done():
			return
		case <-t.C:
		}
		o.runAutopilotCooldownWakeup(timerCtx, threadID, myGen)
	}) {
		cancel()
	}
}

func (o *Orchestrator) runAutopilotCooldownWakeup(ctx context.Context, threadID string, expectedGen uint64) {
	thMu := o.getThreadTurnMutex(threadID)
	thMu.Lock()
	defer thMu.Unlock()
	o.auto.runtimeMu.Lock()
	if o.auto.autopilotCooldownGen[threadID] != expectedGen {
		o.auto.runtimeMu.Unlock()
		return
	}
	delete(o.auto.autopilotCooldowns, threadID)
	o.auto.runtimeMu.Unlock()
	if ctx.Err() != nil || o.isUserStoppedLatched(threadID) {
		return
	}
	ap, ok := o.loadThreadAutopilot(threadID)
	if !ok || !ap.Enabled {
		return
	}
	ap.CooldownUntilMs = 0
	o.persistAndSyncAutopilot(threadID, ap)
	if row, okRow := o.getOrInitThreadRunRow(threadID); okRow {
		o.broadcastRuntimeState(row)
	}
	leadID := o.resolveAutopilotLeadAgent(threadID)
	if leadID == "" {
		return
	}
	if _, blocked := o.CheckAutopilotPreStep(ctx, threadID, leadID); blocked {
		return
	}
	wctx := o.buildAutopilotWaveContext(ctx, threadID, ap.Config)
	sigCount := wctx.SignalCount
	o.applyAutopilotContextSignals(threadID, wctx.ConstitutionPath, wctx.ConstitutionFound, &sigCount, wctx.Signals)
	if row, okRow := o.getOrInitThreadRunRow(threadID); okRow {
		o.broadcastRuntimeState(row)
	}
	o.MarkSyncDirty()
	turnCtx, cancelTurn := context.WithCancel(ctx)
	turnGen := o.setTurnCancel(threadID, cancelTurn)
	defer func() { cancelTurn(); o.clearTurnCancelIfMatch(threadID, turnGen) }()
	prompt := formatAutopilotWakeupPrompt(max(1, ap.WaveIndex), ap.WavesToday, ap.Config.MaxWavesPerDay, wctx)
	o.dispatchChainWithCheckpoint(turnCtx, threadID, []relayStep{{agentID: leadID, prompt: prompt, hop: 1}}, 0, -1, nil, a2aTurnMeta{TriggerMode: TriggerModeSystem, HopCount: 1})
}
