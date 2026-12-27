package orchestrator

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	StallNoProgressTurns        = 2
	ExecutionSafetyValveTurns   = 30
	DiscussionDefaultRelayTurns = protocol.DeepDiscussGroupRelayTurns // 15
	MaxBrokenChainNudges        = 2
)

var (
	turnEndSignalRe   = regexp.MustCompile(`(?im)^\s*(?:\*{1,2}|__)?TURN_END(?:\*{1,2}|__)?\s*[:：]\s*(?:\*{1,2}|__)?(done|await_user)(?:\*{1,2}|__)?\s*[.。!！]*$`)
	mdLinkRe          = regexp.MustCompile(`!?\[([^\]]+)\]\([^)]+\)`)
	pureBracketHeadRe = regexp.MustCompile(`^(?:【[^】]+】|\[[^\]]+\])\s*$`)
	pureBoldHeadRe    = regexp.MustCompile(`^(?:\*\*[^*]+\*\*|__[^_]+__)\s*[:：]?\s*$`)
	stageMarkerRe     = regexp.MustCompile(`(?i)\b(STAGE_PROGRESS|DELIVERABLE|COMMIT|PR\s*#\d+|git\s+commit)\b`)
)

// spawnBG runs fn inside a bgWG-tracked goroutine iff the orchestrator is not closed.
// Holding o.mu across the o.closed check and o.bgWG.Add(1) prevents Close() races.
func (o *Orchestrator) spawnBG(fn func()) bool {
	o.mu.Lock()
	if o.closed {
		o.mu.Unlock()
		return false
	}
	o.bgWG.Add(1)
	o.mu.Unlock()
	go func() {
		defer o.bgWG.Done()
		fn()
	}()
	return true
}

func (o *Orchestrator) withBaseContext(ctx context.Context) (context.Context, context.CancelFunc) {
	base := o.baseCtx
	if ctx == nil {
		if base != nil {
			return context.WithCancel(base)
		}
		return context.WithCancel(context.Background())
	}
	if base == nil || base == ctx {
		return context.WithCancel(ctx)
	}
	derived, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(base, cancel)
	return derived, func() {
		stop()
		cancel()
	}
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
	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch != nil {
		delete(o.auto.userStoppedLatch, threadID)
	}
	o.auto.runtimeMu.Unlock()
}

func (o *Orchestrator) isUserStoppedLatched(threadID string) bool {
	o.auto.runtimeMu.Lock()
	latched := o.auto.userStoppedLatch != nil && o.auto.userStoppedLatch[threadID]
	o.auto.runtimeMu.Unlock()
	return latched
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

// parseTurnEndSignal extracts explicit TURN_END: done | await_user outside fenced/inline code.
func parseTurnEndSignal(replyText string) string {
	cleaned := stripNonMentionMarkdown(replyText)
	m := turnEndSignalRe.FindStringSubmatch(cleaned)
	if len(m) < 2 {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(m[1]))
}

func hasStageTransitionMarker(replyText string) bool {
	if stageMarkerRe.MatchString(replyText) {
		return true
	}
	for _, kw := range []string{"已修改", "已创建", "已写入", "已提交", "已合入", "测试通过", "编译通过", "交付物"} {
		if strings.Contains(replyText, kw) {
			return true
		}
	}
	return false
}

// cleanRelayExcerptText strips fenced code blocks and blockquotes, removes backtick delimiters
// while PRESERVING filenames/commands inside inline code spans, and flattens Markdown links.
func cleanRelayExcerptText(raw string) string {
	if raw == "" {
		return ""
	}
	lines := strings.Split(raw, "\n")
	out := make([]string, 0, len(lines))
	inFence := false
	var fenceChar byte
	fenceLen := 0

	for _, line := range lines {
		trimmed := strings.TrimLeft(line, " \t")
		if inFence {
			if n := countLeadingChar(trimmed, fenceChar); n >= fenceLen && strings.TrimSpace(trimmed[n:]) == "" {
				inFence = false
			}
			continue
		}
		if n := countLeadingChar(trimmed, '`'); n >= 3 {
			inFence = true
			fenceChar = '`'
			fenceLen = n
			continue
		}
		if n := countLeadingChar(trimmed, '~'); n >= 3 {
			inFence = true
			fenceChar = '~'
			fenceLen = n
			continue
		}
		if strings.HasPrefix(trimmed, ">") {
			continue
		}
		clean := mdLinkRe.ReplaceAllString(line, "$1")
		clean = strings.ReplaceAll(clean, "`", "")
		out = append(out, clean)
	}
	return strings.Join(out, "\n")
}

func isPureSectionHeaderLine(rawLine string) bool {
	trimmed := strings.TrimSpace(rawLine)
	if trimmed == "" {
		return true
	}
	if mdHeadingPrefixRe.MatchString(trimmed) {
		return true
	}
	if pureBracketHeadRe.MatchString(trimmed) || pureBoldHeadRe.MatchString(trimmed) {
		return true
	}
	return false
}

func normalizeExcerptLine(rawLine string) string {
	line := strings.TrimSpace(rawLine)
	line = mdHeadingPrefixRe.ReplaceAllString(line, "")
	line = mdListPrefixRe.ReplaceAllString(line, "")
	line = strings.ReplaceAll(line, "**", "")
	line = strings.ReplaceAll(line, "__", "")
	line = strings.TrimSpace(strings.Trim(line, "|"))
	return strings.Join(strings.Fields(line), " ")
}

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
			o.sendEnv("agent.event", saved.ThreadID, "", map[string]any{
				"kind":    "error",
				"code":    "runtime_stalled",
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

func (o *Orchestrator) handleIncomingRuntime(ctx context.Context, env protocol.Envelope) bool {
	tid := resolveEnvelopeThreadID(env)
	switch env.Type {
	case "runtime.setMode":
		mode, _ := env.Body["runMode"].(string)
		if mode == "" {
			mode, _ = env.Body["mode"].(string)
		}
		_ = o.SetThreadRunMode(tid, mode)
	case "runtime.resume":
		action, _ := env.Body["action"].(string)
		if action == "" {
			action = "continue"
		}
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.HandleRuntimeResume(runCtx, tid, action)
		})
	case "runtime.stop":
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.HandleRuntimeStop(runCtx, tid)
		})
	case "runtime.clearStall":
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.HandleRuntimeClearStall(runCtx, tid)
		})
	default:
		return false
	}
	return true
}

func (o *Orchestrator) cancelThreadAutonomousLocked(threadID string) {
	if o.auto.startupRecoveryPending != nil {
		delete(o.auto.startupRecoveryPending, threadID)
	}
	if o.auto.workflowRecoverySystem != nil {
		delete(o.auto.workflowRecoverySystem, threadID)
	}
	if o.auto.brokenChainGen == nil {
		o.auto.brokenChainGen = map[string]uint64{}
	}
	o.auto.brokenChainGen[threadID]++
	if o.auto.brokenChainCancels != nil {
		if cancel := o.auto.brokenChainCancels[threadID]; cancel != nil {
			cancel()
		}
		delete(o.auto.brokenChainCancels, threadID)
	}
}

func (o *Orchestrator) clearWorkflowRecoverySystem(threadID string) {
	o.mu.Lock()
	if o.auto.workflowRecoverySystem != nil {
		delete(o.auto.workflowRecoverySystem, threadID)
	}
	o.mu.Unlock()
}

func (o *Orchestrator) workflowTurnMeta(threadID string) a2aTurnMeta {
	o.mu.Lock()
	isSys := o.auto.workflowRecoverySystem != nil && o.auto.workflowRecoverySystem[threadID]
	o.mu.Unlock()
	if isSys {
		return a2aTurnMeta{TriggerMode: TriggerModeSystem, HopCount: 1}
	}
	return a2aTurnMeta{TriggerMode: "user"}
}

func (o *Orchestrator) resumeWorkflowAsSystem(ctx context.Context, threadID string) {
	o.mu.Lock()
	if o.closed {
		o.mu.Unlock()
		return
	}
	if o.auto.workflowRecoverySystem == nil {
		o.auto.workflowRecoverySystem = map[string]bool{}
	}
	o.auto.workflowRecoverySystem[threadID] = true
	o.mu.Unlock()
	o.spawnBG(func() {
		runCtx, cancel := o.withBaseContext(ctx)
		defer cancel()
		o.HandleWorkflowAction(runCtx, threadID, "retry")
	})
}

func (o *Orchestrator) handleWorkflowSkipAction(threadID string) *workflowLaunchSpec {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || len(th.Workflow.Steps) == 0 {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	switch wf.Status {
	case protocol.WorkflowStatusBlocked, protocol.WorkflowStatusWaitingApproval, protocol.WorkflowStatusRunning:
	default:
		o.mu.Unlock()
		return nil
	}
	curIdx := wf.CurrentStepIndex
	if curIdx < 0 {
		curIdx = 0
	}
	if curIdx >= len(wf.Steps) {
		curIdx = len(wf.Steps) - 1
	}
	wf.BlockedReason = ""
	wf.BlockedDraftSummary = ""
	wf.Steps[curIdx].Status = protocol.WorkflowStepDone
	if curIdx+1 >= len(wf.Steps) {
		wf.Status = protocol.WorkflowStatusCompleted
		wf.UpdatedAt = time.Now().UnixMilli()
		o.persistThreadLocked(th)
		snap := protocol.CloneWorkflowState(wf)
		o.mu.Unlock()
		o.broadcastWorkflowUpdated(threadID, snap, nil)
		return nil
	}
	wf.CurrentStepIndex = curIdx + 1
	wf.Steps[wf.CurrentStepIndex].Status = protocol.WorkflowStepRunning
	wf.Status = protocol.WorkflowStatusRunning
	wf.UpdatedAt = time.Now().UnixMilli()
	o.workflowRunGen[threadID]++
	runGen := o.workflowRunGen[threadID]
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(wf)
	o.mu.Unlock()

	o.broadcastWorkflowUpdated(threadID, snap, nil)
	return &workflowLaunchSpec{
		runGen:           runGen,
		extraInstruction: "用户已确认跳过上一中断步骤，请直接从当前步骤继续推进。",
	}
}

func (o *Orchestrator) syncThreadRunFromWorkflow(threadID string, wf *protocol.WorkflowState) {
	if wf == nil || strings.TrimSpace(threadID) == "" {
		return
	}
	switch wf.Status {
	case protocol.WorkflowStatusCompleted:
		o.clearWorkflowRecoverySystem(threadID)
		o.finalizeThreadRunIfNotShutdown(context.Background(), threadID, storage.RunStatusCompleted, "")
	case protocol.WorkflowStatusWaitingApproval:
		o.finalizeThreadRunIfNotShutdown(context.Background(), threadID, storage.RunStatusAwaitingApproval, "流水线等待人工确认继续")
	case protocol.WorkflowStatusBlocked:
		o.finalizeThreadRunIfNotShutdown(context.Background(), threadID, storage.RunStatusStalled, wf.BlockedReason)
	case protocol.WorkflowStatusCancelled:
		o.clearWorkflowRecoverySystem(threadID)
		o.persistUserStopped(threadID, "流水线已取消")
	}
}
