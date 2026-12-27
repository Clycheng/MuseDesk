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
	if o.brokenChainGen == nil {
		o.brokenChainGen = map[string]uint64{}
	}
	o.brokenChainGen[threadID]++
	var cancel context.CancelFunc
	if o.brokenChainCancels != nil {
		cancel = o.brokenChainCancels[threadID]
		delete(o.brokenChainCancels, threadID)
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
	if o.brokenChainGen == nil {
		o.brokenChainGen = map[string]uint64{}
	}
	if o.brokenChainCancels == nil {
		o.brokenChainCancels = map[string]context.CancelFunc{}
	}
	if prev := o.brokenChainCancels[threadID]; prev != nil {
		prev()
	}
	o.brokenChainGen[threadID]++
	myGen := o.brokenChainGen[threadID]
	timerCtx, cancel := context.WithCancel(o.baseCtx)
	o.brokenChainCancels[threadID] = cancel
	delay := o.brokenChainDelay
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
		if o.closed || o.brokenChainGen[threadID] != myGen {
			o.mu.Unlock()
			return
		}
		delete(o.brokenChainCancels, threadID)
		o.mu.Unlock()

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
	if ctx.Err() != nil {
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
	interval := o.watchdogInterval
	if interval <= 0 {
		interval = DefaultWatchdogInterval
	}
	o.bgWG.Add(1)
	o.mu.Unlock()

	go func() {
		defer o.bgWG.Done()
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case nowTick := <-ticker.C:
				o.RunWatchdogTick(ctx, nowTick)
			}
		}
	}()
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
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		if row.StallTimeoutSec <= 0 {
			continue
		}
		refMs := row.LastProgressAt
		if row.LastNudgeAt > refMs {
			refMs = row.LastNudgeAt
		}
		if refMs <= 0 {
			refMs = row.UpdatedAt
		}
		if refMs <= 0 || nowMs-refMs < int64(row.StallTimeoutSec)*1000 {
			continue
		}

		targetAgent, wsOK := o.resolveWatchdogTarget(row)
		if !wsOK {
			continue
		}
		acted++

		if row.NoProgressTurns >= StallNoProgressTurns {
			row.Status = storage.RunStatusStalled
			row.PausedReason = fmt.Sprintf("任务超时（>%ds）且连续 %d 次催办无进展，已自动挂起等待人工介入。", row.StallTimeoutSec, StallNoProgressTurns)
			row.ActiveAgentID = ""
			row.ActiveTurnID = ""
			o.saveAndBroadcastThreadRun(row)
			o.sendEnv("agent.event", row.ThreadID, "", map[string]any{
				"kind":    "error",
				"code":    "runtime_stalled",
				"message": row.PausedReason,
			})
			continue
		}

		row.NoProgressTurns++
		row.LastNudgeAt = nowMs
		o.saveAndBroadcastThreadRun(row)
		if targetAgent != "" {
			o.spawnWatchdogNudge(ctx, row, targetAgent)
		}
	}
	return acted
}

func (o *Orchestrator) resolveWatchdogTarget(row storage.ThreadRunRow) (string, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	th, ok := o.threads[row.ThreadID]
	if !ok || th == nil {
		return "", false
	}
	// Enforce workspace_id boundary before acting.
	thWS := o.resolveThreadWorkspaceIDLocked(th)
	if row.WorkspaceID != "" && thWS != "" && row.WorkspaceID != thWS {
		return "", false
	}
	if th.Type == "dm" {
		return th.AgentID, true
	}
	if th.LeadAgentID != "" && o.agents[th.LeadAgentID] != nil {
		return th.LeadAgentID, true
	}
	if len(th.Members) > 0 {
		return th.Members[0], true
	}
	return "", true
}

func (o *Orchestrator) spawnWatchdogNudge(ctx context.Context, row storage.ThreadRunRow, targetAgent string) {
	o.mu.Lock()
	if o.closed {
		o.mu.Unlock()
		return
	}
	o.bgWG.Add(1)
	o.mu.Unlock()

	nudgeNum := row.NoProgressTurns
	prompt := fmt.Sprintf(
		"【系统停滞守夜催办（第 %d/%d 次）】该线程处于运行态但已超过 %d 秒无新进展。"+
			"请核查当前执行是否卡住：若可继续推进请直接 @ 成员或继续交付；若已完成请输出 `TURN_END: done`；若需要老板决策请输出 `TURN_END: await_user`。",
		nudgeNum, StallNoProgressTurns, row.StallTimeoutSec,
	)
	go func() {
		defer o.bgWG.Done()
		thMu := o.getThreadTurnMutex(row.ThreadID)
		thMu.Lock()
		defer thMu.Unlock()
		if ctx.Err() != nil {
			return
		}
		turnCtx, cancel := context.WithCancel(ctx)
		gen := o.setTurnCancel(row.ThreadID, cancel)
		defer func() {
			cancel()
			o.clearTurnCancelIfMatch(row.ThreadID, gen)
		}()
		o.runAgentTurnWithMeta(turnCtx, row.ThreadID, targetAgent, prompt, nil, nil, a2aTurnMeta{
			TriggerMode:   TriggerModeSystem,
			HopCount:      1,
			SkipRunRecord: true,
		})
	}()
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
		go o.HandleRuntimeResume(ctx, tid, action)
	case "runtime.stop":
		go o.HandleRuntimeStop(ctx, tid)
	case "runtime.clearStall":
		go o.HandleRuntimeClearStall(ctx, tid)
	default:
		return false
	}
	return true
}

func (o *Orchestrator) cancelThreadAutonomousLocked(threadID string) {
	if o.startupRecoveryPending != nil {
		delete(o.startupRecoveryPending, threadID)
	}
	if o.workflowRecoverySystem != nil {
		delete(o.workflowRecoverySystem, threadID)
	}
	if o.brokenChainGen == nil {
		o.brokenChainGen = map[string]uint64{}
	}
	o.brokenChainGen[threadID]++
	if o.brokenChainCancels != nil {
		if cancel := o.brokenChainCancels[threadID]; cancel != nil {
			cancel()
		}
		delete(o.brokenChainCancels, threadID)
	}
}

func (o *Orchestrator) clearWorkflowRecoverySystem(threadID string) {
	o.mu.Lock()
	if o.workflowRecoverySystem != nil {
		delete(o.workflowRecoverySystem, threadID)
	}
	o.mu.Unlock()
}

func (o *Orchestrator) workflowTurnMeta(threadID string) a2aTurnMeta {
	o.mu.Lock()
	isSys := o.workflowRecoverySystem != nil && o.workflowRecoverySystem[threadID]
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
	if o.workflowRecoverySystem == nil {
		o.workflowRecoverySystem = map[string]bool{}
	}
	o.workflowRecoverySystem[threadID] = true
	o.bgWG.Add(1)
	o.mu.Unlock()
	go func() {
		defer o.bgWG.Done()
		o.HandleWorkflowAction(ctx, threadID, "retry")
	}()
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
		if row, ok := o.getOrInitThreadRunRow(threadID); ok {
			row.Status = storage.RunStatusUserStopped
			row.ActiveAgentID = ""
			row.ActiveTurnID = ""
			row.HasSideEffect = false
			row.PausedReason = "流水线已取消"
			o.saveAndBroadcastThreadRun(row)
		}
	}
}
