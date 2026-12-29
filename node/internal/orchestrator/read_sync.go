package orchestrator

import (
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	terminalKindCompleted   = "completed"
	terminalKindAwaitUser   = "await_user"
	terminalKindFailed      = "failed"
	terminalKindInterrupted = "interrupted"
)

var (
	reFencedCode     = regexp.MustCompile("(?s)(```.*?```|~~~.*?~~~)")
	reInlineCode     = regexp.MustCompile("`[^`\\n]+`")
	reMarkdownLink   = regexp.MustCompile(`(?i)\[([^\]]+)\]\((?:https?://|mailto:|/)[^)]*\)`)
	reBareURL        = regexp.MustCompile(`(?i)https?://\S+`)
	reBlockquoteLine = regexp.MustCompile(`(?m)^\s*>.*$`)
	reTurnEndDone    = regexp.MustCompile(`(?im)^\s*TURN_END\s*:\s*done\b`)
	reTurnEndAwait   = regexp.MustCompile(`(?im)^\s*TURN_END\s*:\s*await_user\b`)
	rePoliteClosing  = regexp.MustCompile(`(?i)(?:如有(?:任何)?需要(?:请)?(?:随时)?(?:告诉我|找我|联系我|告知|说)[。！？!?]*|有(?:任何)?问题(?:欢迎|请)?(?:随时)?(?:找我|联系我|告诉我|问我|沟通)[。！？!?]*|还有(?:什么|其他)(?:我)?可以帮(?:你|您)(?:的吗|忙的吗)?[。！？!?]*|还有其他需要(?:我)?(?:帮忙|协助|处理)的吗[。！？!?]*|需要我继续做什么吗[。！？!?]*|如需进一步[^。！？!?]{0,20}请(?:随时)?(?:告知|联系|告诉)[。！？!?]*|如果还需要[^。！？!?]{0,20}(?:随时|直接)(?:说|告诉我|找我)[。！？!?]*|let me know if (?:you need|there(?:'s| is) anything|i can help|you have any (?:other )?questions)[^.!?\n]{0,40}[.!?]*|(?:is there )?anything else (?:i can|you(?:'d| would) like me to) (?:help(?: you)?(?: with)?|do|assist(?: with)?)[^.!?\n]{0,30}[.!?]*|feel free to (?:ask|reach out|let me know)[^.!?\n]{0,40}[.!?]*|happy to help if you need[^.!?\n]{0,40}[.!?]*|just let me know if you want[^.!?\n]{0,40}[.!?]*)`)
	reActionRequest  = regexp.MustCompile(`(?i)(?:请确认|请拍板|请决定|请选择|请提供|请告知|请补充|请回复|请告诉我|你倾向哪|你更倾向|选方案|选\s*[A-Za-z0-9甲乙一二]\s*还是|是否继续|是否需要我|要不要(?:我)?(?:直接|继续|现在)|要我直接|等你确认|等你拍板|等你回复|需要你(?:确认|决定|拍板|选择|提供|补充)|下一步(?:你)?(?:想|希望|打算)|\b(?:please confirm|please decide|please choose|please provide|please share|please let me know (?:which|what|whether|if we should)|which option|which approach|do you prefer|would you like me to|should i (?:proceed|continue|go ahead|deploy|merge|push)|do you want me to|waiting for your (?:decision|confirmation|approval|input)|can you (?:confirm|clarify|provide|share))\b)`)
)

// ClassifyTurnTerminal performs zero-token deterministic classification of a completed AI turn.
func ClassifyTurnTerminal(reply string, hasPendingApproval, failed, interrupted bool) (string, bool) {
	if interrupted {
		return terminalKindInterrupted, false
	}
	if failed {
		return terminalKindFailed, false
	}
	if hasPendingApproval {
		return terminalKindAwaitUser, true
	}
	trimmed := strings.TrimSpace(reply)
	if trimmed == "" || reTurnEndDone.MatchString(trimmed) {
		return terminalKindCompleted, false
	}
	if reTurnEndAwait.MatchString(trimmed) {
		return terminalKindAwaitUser, true
	}

	stripped := reBlockquoteLine.ReplaceAllString(
		reBareURL.ReplaceAllString(
			reMarkdownLink.ReplaceAllString(
				reInlineCode.ReplaceAllString(reFencedCode.ReplaceAllString(trimmed, " "), " "), "$1"),
			" "),
		" ")

	var lines []string
	for _, ln := range strings.Split(stripped, "\n") {
		if t := strings.TrimSpace(ln); t != "" {
			lines = append(lines, t)
		}
	}
	if len(lines) == 0 {
		return terminalKindCompleted, false
	}
	if len(lines) > 3 {
		lines = lines[len(lines)-3:]
	}
	for _, clause := range splitClausesPreservingQuestion(strings.Join(lines, "\n")) {
		sub := strings.TrimSpace(strings.TrimRight(strings.TrimLeft(
			rePoliteClosing.ReplaceAllString(clause, ""), " \t，,、。；;：:！!？?-—·"),
			"*_~\"'”’）)】] \t"))
		if sub == "" {
			continue
		}
		if ((strings.HasSuffix(sub, "?") || strings.HasSuffix(sub, "？")) && utf8.RuneCountInString(sub) >= 4) ||
			reActionRequest.MatchString(sub) {
			return terminalKindAwaitUser, true
		}
	}
	return terminalKindCompleted, false
}

func splitClausesPreservingQuestion(text string) []string {
	var out []string
	var cur strings.Builder
	for _, r := range text {
		cur.WriteRune(r)
		if r == '。' || r == '！' || r == '!' || r == '？' || r == '?' || r == '；' || r == ';' || r == '\n' {
			if s := strings.TrimSpace(cur.String()); s != "" {
				out = append(out, s)
			}
			cur.Reset()
		}
	}
	if s := strings.TrimSpace(cur.String()); s != "" {
		out = append(out, s)
	}
	return out
}

func (o *Orchestrator) hasPendingApprovalForThread(threadID string) bool {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return false
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	th := o.threads[tid]
	if th == nil {
		return false
	}
	if th.Workflow != nil && (th.Workflow.Status == protocol.WorkflowStatusWaitingApproval || th.Workflow.Status == protocol.WorkflowStatusBlocked) {
		return true
	}
	if th.RelayCheckpoint != nil && th.RelayCheckpoint.Status == "paused" {
		return true
	}
	for _, aid := range th.Members {
		if a := o.agents[aid]; a != nil && a.Status == "waiting" {
			return true
		}
	}
	return th.AgentID != "" && o.agents[th.AgentID] != nil && o.agents[th.AgentID].Status == "waiting"
}

func (o *Orchestrator) handleThreadMarkRead(env protocol.Envelope) {
	if o.store == nil || protocol.ParseTeamActor(env.Body).IsMember() {
		return
	}
	if mOrigin, _ := env.Body["memberOrigin"].(bool); mOrigin {
		return
	}
	rawCursors := o.parseMarkReadBody(env)
	if len(rawCursors) == 0 {
		return
	}
	merged, err := o.store.UpsertThreadReadCursors(rawCursors)
	if err != nil || len(merged) == 0 {
		return
	}
	o.sendEnv("thread.read.updated", "", "", map[string]any{"cursors": merged})
}

func (o *Orchestrator) parseMarkReadBody(env protocol.Envelope) []storage.ThreadReadCursorRow {
	now := time.Now().UnixMilli()
	var items []storage.ThreadReadCursorRow

	appendKnown := func(tid string, msgID, ts int64, count int) {
		tid = strings.TrimSpace(tid)
		if tid == "" {
			return
		}
		o.mu.Lock()
		th := o.threads[tid]
		var fbMsgID, fbTS int64
		if th != nil {
			fbMsgID, fbTS = th.LastMessageID, th.LastMessageAt
			if n := len(th.Messages); n > 0 {
				fbMsgID = max(fbMsgID, th.Messages[n-1].ID)
				fbTS = max(fbTS, th.Messages[n-1].TS)
			}
		}
		o.mu.Unlock()
		if th == nil {
			return
		}
		if msgID <= 0 {
			msgID = fbMsgID
		}
		if ts <= 0 {
			ts = fbTS
		}
		if ts <= 0 {
			ts = now
		}
		items = append(items, storage.ThreadReadCursorRow{
			ThreadID: tid, LastReadMsgID: msgID, LastReadTS: ts, CountableCount: count, UpdatedAt: now,
		})
	}

	if rawList, ok := env.Body["cursors"].([]any); ok {
		for _, entry := range rawList {
			if m, ok := entry.(map[string]any); ok {
				tid, _ := m["threadId"].(string)
				appendKnown(tid, parseBodyInt64(m, "lastReadMsgId"), parseBodyInt64(m, "lastReadTs"), parseBodyInt(m, "countableCount"))
			}
		}
	}
	if rawIDs, ok := env.Body["threadIds"].([]any); ok {
		for _, entry := range rawIDs {
			if s, ok := entry.(string); ok {
				appendKnown(s, 0, 0, 0)
			}
		}
	}
	if len(items) == 0 {
		if tid := resolveEnvelopeThreadID(env); tid != "" {
			appendKnown(tid, parseBodyInt64(env.Body, "lastReadMsgId"), parseBodyInt64(env.Body, "lastReadTs"), parseBodyInt(env.Body, "countableCount"))
		}
	}
	return items
}

func (o *Orchestrator) snapshotReadCursors() map[string]storage.ThreadReadCursorRow {
	if o.store == nil {
		return nil
	}
	all, err := o.store.ListThreadReadCursors()
	if err != nil || len(all) == 0 {
		return nil
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	filtered := make(map[string]storage.ThreadReadCursorRow, len(all))
	for tid, row := range all {
		if o.threads[tid] != nil {
			filtered[tid] = row
		}
	}
	if len(filtered) == 0 {
		return nil
	}
	return filtered
}

// IsThreadUnreadSince implements channel.HostBackend by re-checking SQLite read watermarks
// and latest user replies right before an IM unread fallback fires.
func (o *Orchestrator) IsThreadUnreadSince(threadID string, sinceTs int64) bool {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return false
	}
	o.mu.Lock()
	th := o.threads[tid]
	var memUserTS int64
	if th != nil {
		for i := len(th.Messages) - 1; i >= 0; i-- {
			if th.Messages[i].From == "user" {
				memUserTS = th.Messages[i].TS
				break
			}
		}
	}
	store := o.store
	o.mu.Unlock()
	if th == nil || (sinceTs > 0 && memUserTS >= sinceTs) {
		return false
	}
	if store != nil && sinceTs > 0 {
		if dbUserTS, err := store.GetLatestUserMessageTS(tid); err == nil && dbUserTS >= sinceTs {
			return false
		}
		if cur, err := store.GetThreadReadCursor(tid); err == nil && cur != nil && cur.LastReadTS >= sinceTs {
			return false
		}
	}
	return true
}
