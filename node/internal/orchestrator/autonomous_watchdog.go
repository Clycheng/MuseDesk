package orchestrator

import (
	"context"
	"fmt"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	StallNoProgressTurns        = 2
	ExecutionSafetyValveTurns   = 60
	DiscussionDefaultRelayTurns = protocol.DeepDiscussGroupRelayTurns // 15
	MaxBrokenChainNudges        = 2
)

func (o *Orchestrator) startAutonomousWatchdog(ctx context.Context) {
	o.mu.Lock()
	interval := o.auto.watchdogInterval
	if interval <= 0 {
		interval = DefaultWatchdogInterval
	}
	o.mu.Unlock()

	o.spawnBG(func() {
		runCtx, cancel := o.withBaseContext(ctx)
		defer cancel()
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-runCtx.Done():
				return
			case nowTick := <-ticker.C:
				o.RunWatchdogTick(runCtx, nowTick)
			}
		}
	})
}

func isThreadRunStalledAt(row storage.ThreadRunRow, nowMs int64) bool {
	if row.StallTimeoutSec <= 0 {
		return false
	}
	refMs := row.LastProgressAt
	if row.LastNudgeAt > refMs {
		refMs = row.LastNudgeAt
	}
	if refMs <= 0 {
		refMs = row.UpdatedAt
	}
	return refMs > 0 && nowMs-refMs >= int64(row.StallTimeoutSec)*1000
}

// RunWatchdogTick performs a lightweight 0-Token SQLite scan of running thread_runs.
// When no thread has exceeded stall_timeout_sec, it makes zero LLM calls.
// When a running thread stalls past stall_timeout_sec, it nudges the lead with TriggerMode="system",
// and after StallNoProgressTurns (2) consecutive stalled nudges transitions the thread to "stalled".
func (o *Orchestrator) RunWatchdogTick(ctx context.Context, now time.Time) int {
	if o.store == nil {
		return 0
	}
	rows, err := o.store.ListRunningThreadRuns()
	if err != nil || len(rows) == 0 {
		return 0
	}
	nowMs := now.UnixMilli()
	acted := 0
	for _, cand := range rows {
		if ctx.Err() != nil {
			break
		}
		if !isThreadRunStalledAt(cand, nowMs) {
			continue
		}
		targetAgent, thWS, wsOK := o.resolveWatchdogTarget(cand)
		if !wsOK {
			continue
		}

		var saved storage.ThreadRunRow
		var transitionToStalled bool
		var updated bool

		o.auto.runtimeMu.Lock()
		if !o.auto.userStoppedLatch[cand.ThreadID] {
			fresh, ferr := o.store.GetThreadRun(cand.ThreadID, thWS)
			if ferr == nil && fresh != nil && fresh.Status == storage.RunStatusRunning && isThreadRunStalledAt(*fresh, nowMs) {
				next := *fresh
				next.UpdatedAt = nowMs
				if next.NoProgressTurns >= StallNoProgressTurns {
					transitionToStalled = true
					next.Status = storage.RunStatusStalled
					next.PausedReason = fmt.Sprintf("任务超时（>%ds）且连续 %d 次催办无进展，已自动挂起等待人工介入。", next.StallTimeoutSec, StallNoProgressTurns)
					next.ActiveAgentID = ""
					next.ActiveTurnID = ""
				} else {
					next.NoProgressTurns++
					next.LastNudgeAt = nowMs
				}
				if okUpd, uerr := o.store.UpdateThreadRunIfStatus(next, storage.RunStatusRunning); uerr == nil && okUpd {
					updated = true
					saved = next
					o.mu.Lock()
					o.syncThreadRunToMemoryLocked(next.ThreadID, next)
					o.mu.Unlock()
				}
			}
		}
		o.auto.runtimeMu.Unlock()

		if !updated {
			continue
		}
		acted++
		o.broadcastRuntimeState(saved)
		if transitionToStalled {
			o.sendEnv(protocol.EnvelopeTypeAgentEvent, saved.ThreadID, "", map[string]any{
				"kind":    protocol.EventKindError,
				"code":    protocol.CodeRuntimeStalled,
				"message": saved.PausedReason,
			})
			continue
		}
		if targetAgent != "" {
			o.spawnWatchdogNudge(ctx, saved, targetAgent)
		}
	}
	return acted
}

func (o *Orchestrator) resolveWatchdogTarget(row storage.ThreadRunRow) (string, string, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	th, ok := o.threads[row.ThreadID]
	if !ok || th == nil {
		return "", "", false
	}
	thWS := o.resolveThreadWorkspaceIDLocked(th)
	if storage.NormalizeWorkspaceScope(row.WorkspaceID) != thWS {
		return "", "", false
	}
	if th.Type == "dm" {
		return th.AgentID, thWS, true
	}
	if th.LeadAgentID != "" && o.agents[th.LeadAgentID] != nil {
		return th.LeadAgentID, thWS, true
	}
	if len(th.Members) > 0 {
		return th.Members[0], thWS, true
	}
	return "", thWS, true
}

func (o *Orchestrator) spawnWatchdogNudge(ctx context.Context, row storage.ThreadRunRow, targetAgent string) {
	nudgeNum := row.NoProgressTurns
	prompt := fmt.Sprintf(
		"【系统停滞守夜催办（第 %d/%d 次）】该线程处于运行态但已超过 %d 秒无新进展。"+
			"请核查当前执行是否卡住：若可继续推进请直接 @ 成员或继续交付；若已完成请输出 `TURN_END: done`；若需要老板决策请输出 `TURN_END: await_user`。",
		nudgeNum, StallNoProgressTurns, row.StallTimeoutSec,
	)
	o.spawnBG(func() {
		runCtx, cancelBase := o.withBaseContext(ctx)
		defer cancelBase()
		thMu := o.getThreadTurnMutex(row.ThreadID)
		thMu.Lock()
		defer thMu.Unlock()
		if runCtx.Err() != nil || o.isUserStoppedLatched(row.ThreadID) {
			return
		}
		cur, ok := o.getOrInitThreadRunRow(row.ThreadID)
		if !ok || cur.Status != storage.RunStatusRunning {
			return
		}
		turnCtx, cancel := context.WithCancel(runCtx)
		gen := o.setTurnCancel(row.ThreadID, cancel)
		defer func() {
			cancel()
			o.clearTurnCancelIfMatch(row.ThreadID, gen)
		}()
		step := relayStep{agentID: targetAgent, prompt: prompt, hop: 1}
		o.dispatchChainWithCheckpoint(turnCtx, row.ThreadID, []relayStep{step}, 0, -1, nil, a2aTurnMeta{
			TriggerMode:     TriggerModeSystem,
			HopCount:        1,
			IsWatchdogNudge: true,
		})
	})
}
