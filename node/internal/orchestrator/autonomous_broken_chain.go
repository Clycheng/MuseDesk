package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) cancelBrokenChainTimer(threadID string) {
	o.mu.Lock()
	if o.auto.brokenChainGen == nil {
		o.auto.brokenChainGen = map[string]uint64{}
	}
	o.auto.brokenChainGen[threadID]++
	var cancel context.CancelFunc
	if o.auto.brokenChainCancels != nil {
		cancel = o.auto.brokenChainCancels[threadID]
		delete(o.auto.brokenChainCancels, threadID)
	}
	o.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func (o *Orchestrator) scheduleBrokenChainThrowback(
	threadID, leadID, lastSpeakerName, lastReply string,
	executedTurns, roundLimit int,
	seedSummary []protocol.RelaySummaryItem,
	nudgesSoFar int,
) {
	o.mu.Lock()
	if o.closed || threadID == "" || leadID == "" || nudgesSoFar >= MaxBrokenChainNudges {
		o.mu.Unlock()
		return
	}
	if o.auto.brokenChainGen == nil {
		o.auto.brokenChainGen = map[string]uint64{}
	}
	if o.auto.brokenChainCancels == nil {
		o.auto.brokenChainCancels = map[string]context.CancelFunc{}
	}
	if prev := o.auto.brokenChainCancels[threadID]; prev != nil {
		prev()
	}
	o.auto.brokenChainGen[threadID]++
	myGen := o.auto.brokenChainGen[threadID]
	timerCtx, cancel := context.WithCancel(o.baseCtx)
	o.auto.brokenChainCancels[threadID] = cancel
	delay := o.auto.brokenChainDelay
	if delay <= 0 {
		delay = DefaultBrokenChainDelay
	}
	o.bgWG.Add(1)
	o.mu.Unlock()

	summaryCopy := append([]protocol.RelaySummaryItem(nil), seedSummary...)
	go func() {
		defer o.bgWG.Done()
		defer cancel()
		t := time.NewTimer(delay)
		defer t.Stop()
		select {
		case <-timerCtx.Done():
			return
		case <-t.C:
		}
		o.mu.Lock()
		if o.closed || o.auto.brokenChainGen[threadID] != myGen {
			o.mu.Unlock()
			return
		}
		delete(o.auto.brokenChainCancels, threadID)
		o.mu.Unlock()

		if o.isUserStoppedLatched(threadID) {
			return
		}
		row, ok := o.getOrInitThreadRunRow(threadID)
		if !ok || row.Status == storage.RunStatusUserStopped || row.Status == storage.RunStatusCompleted ||
			row.Status == storage.RunStatusAwaitingApproval || row.Status == storage.RunStatusStalled {
			return
		}
		o.runBrokenChainLeadNudge(timerCtx, threadID, leadID, lastSpeakerName, lastReply, executedTurns, roundLimit, summaryCopy, nudgesSoFar+1)
	}()
}

func (o *Orchestrator) runBrokenChainLeadNudge(
	ctx context.Context,
	threadID, leadID, lastSpeakerName, lastReply string,
	executedTurns, roundLimit int,
	seedSummary []protocol.RelaySummaryItem,
	nextNudgeCount int,
) {
	if strings.TrimSpace(lastSpeakerName) == "" {
		lastSpeakerName = "成员"
	}
	excerpt := buildRelayExcerpt(lastReply, 140)
	prompt := fmt.Sprintf(
		"【系统断链兜底回抛（第 %d/%d 次）】成员「%s」刚发言结束（摘要：%s），但既未 @ 下一位同事，也未声明 `TURN_END: done` 或 `TURN_END: await_user`。\n"+
			"请作为带头人立即收口：\n"+
			"1. 若还需下一棒推进，请直接 @ 对应成员并给出明确任务；\n"+
			"2. 若本轮交付已全部完成，请直接总结结论并在末尾单独一行输出 `TURN_END: done`；\n"+
			"3. 若需等待老板拍板或补充信息，请说明卡点并在末尾单独一行输出 `TURN_END: await_user`。",
		nextNudgeCount, MaxBrokenChainNudges, lastSpeakerName, excerpt,
	)

	thMu := o.getThreadTurnMutex(threadID)
	thMu.Lock()
	defer thMu.Unlock()
	if ctx.Err() != nil || o.isUserStoppedLatched(threadID) {
		return
	}
	turnCtx, cancel := context.WithCancel(ctx)
	gen := o.setTurnCancel(threadID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(threadID, gen)
	}()

	meta := a2aTurnMeta{
		TriggerMode:       TriggerModeSystem,
		HopCount:          1,
		BrokenChainNudges: nextNudgeCount,
	}
	step := relayStep{agentID: leadID, prompt: prompt, hop: 1}
	o.dispatchChainWithCheckpoint(turnCtx, threadID, []relayStep{step}, executedTurns, roundLimit, seedSummary, meta)
}
