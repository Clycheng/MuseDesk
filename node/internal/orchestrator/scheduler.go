package orchestrator

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) normalizeSchedulesOnStartup(now time.Time) {
	jobs, err := o.store.ListSchedules()
	if err != nil {
		return
	}
	for _, j := range jobs {
		changed := false
		if j.LastStatus == "running" {
			j.LastStatus = "error"
			if j.LastSummary == "" {
				j.LastSummary = "节点重启导致上次执行中断"
			}
			changed = true
		}
		if j.Enabled && j.Kind == "cron" && (j.NextRunMs <= 0 || j.NextRunMs < now.UnixMilli()) {
			if nextMs, err := computeNextRunMs(j, now); err == nil {
				j.NextRunMs = nextMs
				changed = true
			}
		}
		if changed {
			_ = o.store.UpsertSchedule(j)
		}
	}
}

// StartScheduler runs a lightweight local background ticker that triggers due scheduled tasks.
func (o *Orchestrator) StartScheduler(ctx context.Context) {
	if o.store == nil {
		return
	}
	o.normalizeSchedulesOnStartup(time.Now())
	o.startAutonomousWatchdog(ctx)
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case nowTick := <-ticker.C:
				o.checkDueSchedules(ctx, nowTick)
			}
		}
	}()
}

func (o *Orchestrator) checkDueSchedules(ctx context.Context, now time.Time) {
	if o.store == nil {
		return
	}
	jobs, err := o.store.ListSchedules()
	if err != nil {
		return
	}
	nowMs := now.UnixMilli()
	for _, job := range jobs {
		if !job.Enabled || job.NextRunMs <= 0 || job.NextRunMs > nowMs {
			continue
		}
		// Immediately advance next_run_ms before launching so we never double-fire on the next tick
		if job.Kind == "once" {
			job.Enabled = false
			job.NextRunMs = 0
		} else if nextMs, err := computeNextRunMs(job, now); err == nil {
			job.NextRunMs = nextMs
		}
		_ = o.store.UpsertSchedule(job)
		go o.executeScheduleJob(ctx, job.ID, false)
	}
}

func quotaHasBucketAtLeast(q *protocol.EngineQuota, threshold float64) bool {
	if q == nil {
		return false
	}
	for _, b := range q.Buckets {
		if b.UsedPercent >= threshold {
			return true
		}
	}
	return false
}

func (o *Orchestrator) findQuotaFallbackEngineLocked(curEng protocol.EngineID) protocol.EngineID {
	for _, eid := range []protocol.EngineID{protocol.EngineAntigravity, protocol.EngineClaude, protocol.EngineCodex} {
		if cooling, _, _ := o.isEngineEvolutionCoolingDown(eid); cooling {
			continue
		}
		if q := o.lastQuotas[eid]; eid != curEng && q != nil && q.LoggedIn && !quotaHasBucketAtLeast(q, 95) {
			return eid
		}
	}
	return ""
}

func (o *Orchestrator) maybeFallbackEngineForQuota(threadID string) string {
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Type != "dm" || th.AgentID == "" {
		o.mu.Unlock()
		return ""
	}
	a := o.agents[th.AgentID]
	if a == nil || !quotaHasBucketAtLeast(o.lastQuotas[a.Engine], 99) {
		o.mu.Unlock()
		return ""
	}
	curEng, candidate, agentID := a.Engine, o.findQuotaFallbackEngineLocked(a.Engine), a.ID
	o.mu.Unlock()
	if candidate == "" || o.SwitchAgentEngine(agentID, candidate) != nil {
		return ""
	}
	return fmt.Sprintf("（原引擎 %s 额度已满，已自动切换至 %s 执行）", engineDisplayCN(string(curEng)), engineDisplayCN(string(candidate)))
}

func (o *Orchestrator) tryClaimScheduleRun(scheduleID string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.runningSchedules == nil {
		o.runningSchedules = map[string]bool{}
	}
	if o.runningSchedules[scheduleID] {
		return false
	}
	o.runningSchedules[scheduleID] = true
	return true
}

func (o *Orchestrator) executeScheduleJob(ctx context.Context, scheduleID string, manual bool) {
	if o.store == nil || scheduleID == "" || !o.tryClaimScheduleRun(scheduleID) {
		return
	}
	o.executeScheduleJobClaimed(ctx, scheduleID, manual)
}

func (o *Orchestrator) latestScheduleReply(threadID string, beforeLen int) string {
	o.mu.Lock()
	defer o.mu.Unlock()
	th, ok := o.threads[threadID]
	if !ok || len(th.Messages) <= beforeLen {
		return ""
	}
	for i := len(th.Messages) - 1; i >= beforeLen; i-- {
		m := th.Messages[i]
		if m.From != "user" && m.From != "system" && strings.TrimSpace(m.Text) != "" {
			return strings.TrimSpace(m.Text)
		}
	}
	return ""
}

func buildSchedulePrompt(job *storage.ScheduleRow, manual bool, fallbackNote, probeSummary string) string {
	triggerLabel := "定时任务"
	if manual {
		triggerLabel = "定时任务 · 手动试跑"
	}
	if probeSummary != "" {
		return fmt.Sprintf("[%s：%s · 条件守夜触发]%s\n%s\n\n%s", triggerLabel, job.Name, fallbackNote, probeSummary, job.Prompt)
	}
	return fmt.Sprintf("[%s：%s]%s\n%s", triggerLabel, job.Name, fallbackNote, job.Prompt)
}

func (o *Orchestrator) saveScheduleOutcome(scheduleID string, job *storage.ScheduleRow, latestReply string) {
	if fresh, ferr := o.store.GetSchedule(scheduleID); ferr == nil && fresh != nil {
		job = fresh
	}
	job.LastRunMs = time.Now().UnixMilli()
	job.RunCount++
	if latestReply != "" {
		job.LastStatus = "ok"
		job.LastSummary = truncateRunes(strings.Join(strings.Fields(latestReply), " "), 160)
	} else {
		job.LastStatus = "error"
		job.LastSummary = "本次执行未返回内容（可能被中断或引擎异常）"
	}
	if err := o.store.UpsertSchedule(*job); err != nil {
		slog.Warn("save schedule result failed", "id", job.ID, "err", err)
	}
	o.broadcastSchedulesState()
	if job.NotifyChannels && o.channelBridge != nil && latestReply != "" {
		o.channelBridge.NotifyScheduledResult(fmt.Sprintf("⏰ 定时任务完成 · %s", job.Name), latestReply)
	}
}

func (o *Orchestrator) executeScheduleJobClaimed(ctx context.Context, scheduleID string, manual bool) {
	defer func() { o.mu.Lock(); delete(o.runningSchedules, scheduleID); o.mu.Unlock() }()
	job, err := o.store.GetSchedule(scheduleID)
	if err != nil || job == nil {
		return
	}
	if o.getThread(job.ThreadID) == nil {
		job.LastRunMs, job.LastStatus, job.LastSummary = time.Now().UnixMilli(), "error", "目标 Agent 或群聊已不存在"
		_ = o.store.UpsertSchedule(*job)
		o.broadcastSchedulesState()
		return
	}
	shouldWake, probeSummary := o.runConditionalScheduleProbe(ctx, job, manual)
	if !shouldWake {
		return
	}
	job.LastRunMs, job.LastStatus = time.Now().UnixMilli(), "running"
	_ = o.store.UpsertSchedule(*job)
	o.broadcastSchedulesState()
	fallbackNote := ""
	if job.FallbackEngine {
		fallbackNote = o.maybeFallbackEngineForQuota(job.ThreadID)
	}
	o.mu.Lock()
	beforeLen := 0
	if th, ok := o.threads[job.ThreadID]; ok {
		beforeLen = len(th.Messages)
	}
	o.mu.Unlock()
	fullPrompt := buildSchedulePrompt(job, manual, fallbackNote, probeSummary)
	runCtx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	if strings.TrimSpace(job.ProbeType) != ProbeTypeNone {
		o.dispatchSystemScheduleTurn(runCtx, job.ThreadID, fullPrompt)
	} else {
		o.HandleUserMessageWithOptions(runCtx, job.ThreadID, fullPrompt, SendOptions{})
	}
	o.saveScheduleOutcome(scheduleID, job, o.latestScheduleReply(job.ThreadID, beforeLen))
}
