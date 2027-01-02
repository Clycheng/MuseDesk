package orchestrator

import (
	"context"
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) emitAutopilotDailySummary(threadID string, ap storage.ThreadRunAutopilotRow, stopReason string) {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return
	}
	dayKey := strings.TrimSpace(ap.WavesDayKey)
	if dayKey == "" {
		dayKey = o.autopilotNow().Local().Format("2006-01-02")
	}
	dedupKey := fmt.Sprintf("%s|%s|%d", tid, dayKey, ap.WavesToday)
	o.auto.runtimeMu.Lock()
	if o.auto.autopilotSummaryEmitted == nil {
		o.auto.autopilotSummaryEmitted = map[string]bool{}
	}
	if o.auto.autopilotSummaryEmitted[dedupKey] {
		o.auto.runtimeMu.Unlock()
		return
	}
	o.auto.autopilotSummaryEmitted[dedupKey] = true
	o.auto.runtimeMu.Unlock()

	reason := strings.TrimSpace(stopReason)
	if reason == "" {
		reason = "已完成今日波次计划"
	}
	summary := fmt.Sprintf(
		"【每日波次总结】日期：%s｜已完成波次：%d/%d｜下一波次：第 %d 波｜收口原因：%s",
		dayKey, ap.WavesToday, ap.Config.MaxWavesPerDay, max(1, ap.WaveIndex), reason,
	)
	o.appendMessage(tid, MessageRecord{From: "system", Text: summary, TS: o.autopilotNow().UnixMilli()})
	o.sendEnv(protocol.EnvelopeTypeAgentEvent, tid, "", map[string]any{
		"kind":    "system.notice",
		"message": summary,
	})
}

func (o *Orchestrator) currentAutopilotSignalCount(threadID string) int {
	o.mu.Lock()
	defer o.mu.Unlock()
	if th := o.threads[threadID]; th != nil && th.Autopilot != nil {
		return th.Autopilot.LastSignalCount
	}
	return 0
}

func (o *Orchestrator) haltAutopilotRun(ctx context.Context, threadID, runStatus, errCode, reason string, ap storage.ThreadRunAutopilotRow) {
	ap.LastStopReason = reason
	appendAutopilotWaveRecord(&ap, protocol.ThreadAutopilotWaveRecord{
		WaveIndex: max(1, ap.WaveIndex), Outcome: mapAutopilotHaltOutcome(errCode),
		Turns: ap.WaveTurns, SignalCount: o.currentAutopilotSignalCount(threadID),
		FinishedAtMs: o.autopilotNow().UnixMilli(), Reason: reason,
	})
	o.persistAndSyncAutopilot(threadID, ap)
	o.finalizeThreadRunIfNotShutdown(ctx, threadID, runStatus, reason)
	o.emitThreadErrorEvent(threadID, errCode, reason)
}

// CheckAutopilotPreStep enforces Wave Autopilot's 4 circuit breakers before dispatching a turn.
func (o *Orchestrator) CheckAutopilotPreStep(ctx context.Context, threadID, nextAgentID string) (handled bool, blocked bool) {
	ap, ok := o.loadThreadAutopilot(threadID)
	if !ok || !ap.Enabled {
		return false, false
	}
	if ap.WavesToday >= ap.Config.MaxWavesPerDay {
		reason := fmt.Sprintf("今日全自动进化已达预算上限（%d/%d 波），已自动停机等待次日重置或手动调整。", ap.WavesToday, ap.Config.MaxWavesPerDay)
		o.emitAutopilotDailySummary(threadID, ap, reason)
		o.haltAutopilotRun(ctx, threadID, storage.RunStatusCompleted, protocol.CodeAutopilotBudgetExhausted, reason, ap)
		return true, true
	}
	if ap.ConsecutiveFailures >= ap.Config.MaxConsecutiveFailures {
		reason := fmt.Sprintf("全自动进化连续失败已达熔断上限（%d/%d 次），已自动暂停等待人工介入。", ap.ConsecutiveFailures, ap.Config.MaxConsecutiveFailures)
		o.haltAutopilotRun(ctx, threadID, storage.RunStatusStalled, protocol.CodeRuntimeStalled, reason, ap)
		return true, true
	}
	if ap.WaveTurns >= ap.Config.MaxTurnsPerWave {
		ap.ConsecutiveFailures++
		reason := fmt.Sprintf("当前第 %d 波已达单波轮次上限（%d/%d 轮），已自动刹车防暗循环。", max(1, ap.WaveIndex), ap.WaveTurns, ap.Config.MaxTurnsPerWave)
		o.haltAutopilotRun(ctx, threadID, storage.RunStatusStalled, protocol.CodeAutopilotWaveLimit, reason, ap)
		return true, true
	}
	if snap := o.sampleEvolutionNProc(); snap.Supported && snap.Exceeds(procguard.EffectiveNProcWarnRatio()) {
		reason := fmt.Sprintf("本机进程水位偏高（%.0f%%），全自动进化已 0-Token 暂停保护宿主机。", snap.Ratio*100)
		o.haltAutopilotRun(ctx, threadID, storage.RunStatusStalled, protocol.CodeAutopilotResourceGuard, reason, ap)
		return true, true
	}
	if rep, okMaint := o.sampleEvolutionMaintStatus(ctx); okMaint && rep.Disk.LowDiskAlert {
		reason := fmt.Sprintf("本机磁盘空间偏低（剩余 %.1f%%），全自动进化已 0-Token 暂停保护宿主机。", rep.Disk.FreePercent)
		o.haltAutopilotRun(ctx, threadID, storage.RunStatusStalled, protocol.CodeAutopilotResourceGuard, reason, ap)
		return true, true
	}
	if nextAgentID != "" {
		if st, cooling := o.checkAgentQuotaCooldown(nextAgentID); cooling {
			ap.CooldownUntilMs = st.Until.UnixMilli()
			reason := formatQuotaCooldownNotice(st, o.getQuotaBreaker().now())
			o.haltAutopilotRun(ctx, threadID, storage.RunStatusStalled, protocol.CodeAutopilotResourceGuard, reason, ap)
			return true, true
		}
	}
	return true, false
}

// RecordAutopilotFailure increments consecutive_failures on engine/turn failures and trips the breaker at threshold.
func (o *Orchestrator) RecordAutopilotFailure(ctx context.Context, threadID, detail string) (handled bool, tripped bool) {
	ap, ok := o.loadThreadAutopilot(threadID)
	if !ok || !ap.Enabled {
		return false, false
	}
	ap.ConsecutiveFailures++
	if ap.ConsecutiveFailures >= ap.Config.MaxConsecutiveFailures {
		reason := fmt.Sprintf("全自动进化连续失败已达熔断上限（%d/%d 次：%s），已自动暂停等待人工介入。",
			ap.ConsecutiveFailures, ap.Config.MaxConsecutiveFailures, detail)
		o.haltAutopilotRun(ctx, threadID, storage.RunStatusStalled, protocol.CodeRuntimeStalled, reason, ap)
		return true, true
	}
	o.saveAndBroadcastAutopilot(threadID, ap, false)
	return true, false
}

// RecordAutopilotTurnOutcome updates wave counters and applies 3-state progress / stall rules.
func (o *Orchestrator) RecordAutopilotTurnOutcome(
	ctx context.Context,
	threadID string,
	kind RelayTurnProgressKind,
	waveDone bool,
) (handled bool, stalled bool, waveReset bool) {
	ap, ok := o.loadThreadAutopilot(threadID)
	if !ok || !ap.Enabled {
		return false, false, false
	}
	if ap.WaveIndex <= 0 {
		ap.WaveIndex = 1
	}
	ap.WaveTurns++
	if waveDone {
		appendAutopilotWaveRecord(&ap, protocol.ThreadAutopilotWaveRecord{
			WaveIndex: ap.WaveIndex, Outcome: protocol.AutopilotWaveOutcomeCompleted,
			Turns: ap.WaveTurns, SignalCount: o.currentAutopilotSignalCount(threadID),
			FinishedAtMs: o.autopilotNow().UnixMilli(), Reason: "WAVE_DONE",
		})
		ap.WavesToday++
		ap.WaveIndex++
		ap.WaveTurns, ap.ConsecutiveFailures, ap.HandoffStreak, ap.LastStopReason = 0, 0, 0, ""
		o.saveAndBroadcastAutopilot(threadID, ap, true)
		return true, false, true
	}
	switch kind {
	case ProgressSubstantive:
		ap.HandoffStreak = 0
		ap.ConsecutiveFailures = 0
		o.saveAndBroadcastAutopilot(threadID, ap, true)
		return true, false, false
	case ProgressValidHandoff:
		ap.HandoffStreak++
		if ap.HandoffStreak >= AutopilotMaxHandoffStreak {
			ap.ConsecutiveFailures++
			reason := fmt.Sprintf("连续 %d 轮仅成员交接而无实质推进，全自动进化已自动刹车等待介入。", AutopilotMaxHandoffStreak)
			o.haltAutopilotRun(ctx, threadID, storage.RunStatusStalled, protocol.CodeRuntimeStalled, reason, ap)
			return true, true, false
		}
		o.saveAndBroadcastAutopilot(threadID, ap, false)
		return true, false, false
	default:
		noProg := o.recordThreadRunProgress(threadID, false)
		if noProg >= AutopilotMaxNoProgressTurns {
			ap.ConsecutiveFailures++
			reason := fmt.Sprintf("连续 %d 轮无实质推进或复读循环，全自动进化已自动暂停等待介入。", AutopilotMaxNoProgressTurns)
			o.haltAutopilotRun(ctx, threadID, storage.RunStatusStalled, protocol.CodeRuntimeStalled, reason, ap)
			return true, true, false
		}
		o.saveAndBroadcastAutopilot(threadID, ap, false)
		return true, false, false
	}
}

func (o *Orchestrator) saveAndBroadcastAutopilot(threadID string, ap storage.ThreadRunAutopilotRow, resetNoProgress bool) {
	if resetNoProgress {
		_ = o.recordThreadRunProgress(threadID, true)
	}
	o.persistAndSyncAutopilot(threadID, ap)
	row, _ := o.getOrInitThreadRunRow(threadID)
	o.broadcastRuntimeState(row)
}

func (o *Orchestrator) resolveAutopilotLeadAgent(threadID string) string {
	o.mu.Lock()
	defer o.mu.Unlock()
	th := o.threads[threadID]
	if th == nil || th.Type != "group" || th.Workflow != nil {
		return ""
	}
	if th.LeadAgentID != "" && o.agents[th.LeadAgentID] != nil {
		return th.LeadAgentID
	}
	for _, mid := range th.Members {
		if o.agents[mid] != nil {
			return mid
		}
	}
	return ""
}
