package memorymcp

import (
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func formatVerbatimTurnEntry(curSeq, targetSeq int, from, engine string, ts int64, text, steps string) string {
	role := from
	if role != "user" && role != "system" && engine != "" {
		role = "assistant(" + engine + ")"
	}
	targetTag := ""
	if curSeq == targetSeq {
		targetTag = " [TARGET]"
	}
	tsStr := ""
	if ts > 0 {
		tsStr = " " + time.UnixMilli(ts).Format("2006-01-02 15:04:05")
	}
	var entry strings.Builder
	fmt.Fprintf(&entry, "## [seq %d]%s [%s%s]\n", curSeq, targetTag, role, tsStr)
	entry.WriteString(truncateRunes(strings.TrimSpace(text), 6000))
	entry.WriteString("\n")
	if strings.TrimSpace(steps) != "" {
		entry.WriteString("\nSteps:\n")
		entry.WriteString(truncateRunes(strings.TrimSpace(steps), 1200))
		entry.WriteString("\n")
	}
	entry.WriteString("\n")
	return entry.String()
}

func (s *Server) toolReadTurn(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	threadID := strArg(args, "threadId")
	if threadID == "" {
		return "threadId is required", true
	}
	if scoped {
		tWS, found, _ := s.store.ResolveThreadWorkspaceScope(threadID)
		if !found || tWS != callerWS {
			return "403 Forbidden: cross-workspace turn access denied", true
		}
	}
	seq := intArgExact(args, "seq", 0)
	if seq < 1 {
		return "seq is required and must be a positive 1-based turn index", true
	}
	window := intArgExact(args, "window", 2)
	if window < 0 {
		window = 0
	}
	if window > 8 {
		window = 8
	}

	msgs, total, err := s.store.GetThreadMessagesRange(threadID, seq, window)
	if err != nil {
		return fmt.Sprintf("read_turn error: %v", err), true
	}
	if total == 0 {
		return fmt.Sprintf("Thread %q has no messages.", threadID), false
	}
	if len(msgs) == 0 {
		return fmt.Sprintf("Turn seq %d is out of range for thread %q (total turns: %d).", seq, threadID, total), true
	}

	startSeq := seq - window
	if startSeq < 1 {
		startSeq = 1
	}
	endSeq := startSeq + len(msgs) - 1

	var sb strings.Builder
	fmt.Fprintf(&sb, "# Verbatim Turns: `%s` (seq %d–%d of %d, target seq %d)\n\n", threadID, startSeq, endSeq, total, seq)
	const totalBudget = 24000
	written := 0
	for i, m := range msgs {
		chunk := formatVerbatimTurnEntry(startSeq+i, seq, m.From, m.Engine, m.TS, m.Text, m.Steps)
		if written > 0 && written+len(chunk) > totalBudget {
			sb.WriteString("...(truncated to stay within response budget)\n")
			break
		}
		sb.WriteString(chunk)
		written += len(chunk)
	}
	return sb.String(), false
}

func formatWorkingMemoryItem(it storage.MemoryItem, showSlot bool) string {
	var tags []string
	if it.Locked {
		tags = append(tags, "[LOCKED]")
	}
	if it.Stale {
		tags = append(tags, "[STALE]")
	}
	if showSlot {
		tags = append(tags, "("+it.Slot+")")
	}
	prefix := ""
	if len(tags) > 0 {
		prefix = strings.Join(tags, " ") + " "
	}
	var meta []string
	if it.FilePath != "" {
		meta = append(meta, fmt.Sprintf("file=`%s`", it.FilePath))
	}
	if it.RefSeq > 0 {
		meta = append(meta, fmt.Sprintf("[ref: seq %d]", it.RefSeq))
	}
	suffix := ""
	if len(meta) > 0 {
		suffix = " " + strings.Join(meta, " ")
	}
	return fmt.Sprintf("- %s%s%s\n", prefix, strings.TrimSpace(it.Content), suffix)
}

func appendStaleMemoryWarnings(sb *strings.Builder, staleItems []storage.MemoryItem) {
	if len(staleItems) == 0 {
		return
	}
	fmt.Fprintf(sb, "## Stale Warnings (%d item(s) flagged `[STALE]` below — verify files before relying)\n", len(staleItems))
	for _, it := range staleItems {
		loc := it.FilePath
		if loc == "" {
			loc = truncateRunes(strings.TrimSpace(it.Content), 60)
		}
		slotLabel := canonicalMemorySlot(it.Slot)
		if slotLabel == "" {
			slotLabel = it.Slot
		}
		if it.ID != "" {
			fmt.Fprintf(sb, "- `%s` [%s] `%s`\n", it.ID, slotLabel, loc)
		} else {
			fmt.Fprintf(sb, "- [%s] `%s`\n", slotLabel, loc)
		}
	}
	sb.WriteString("\n")
}

func (s *Server) toolGetWorkingMemory(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	threadID := strArg(args, "threadId")
	if threadID == "" {
		return "threadId is required", true
	}
	tWS, found, _ := s.store.ResolveThreadWorkspaceScope(threadID)
	if scoped && (!found || tWS != callerWS) {
		return "403 Forbidden: cross-workspace working memory access denied", true
	}
	items, err := s.store.ListEffectiveMemoryItems(threadID, tWS, true)
	if err != nil {
		return fmt.Sprintf("working memory lookup error: %v", err), true
	}
	if len(items) == 0 {
		return fmt.Sprintf("No working memory items recorded for thread %q.", threadID), false
	}

	slots := []struct {
		key   string
		title string
	}{
		{key: "constraint", title: "1. Constraints (Locked & Active)"},
		{key: "decision", title: "2. Decisions"},
		{key: "dead_end", title: "3. Dead Ends (Do Not Retry)"},
		{key: "working_set", title: "4. Working Set"},
		{key: "fact", title: "5. Facts"},
		{key: "cursor", title: "6. Cursor (Current Progress & Next Step)"},
	}
	grouped := map[string][]storage.MemoryItem{}
	var other, staleItems []storage.MemoryItem
	lockedCount := 0

	for _, it := range items {
		if it.Locked {
			lockedCount++
		}
		if it.Stale {
			staleItems = append(staleItems, it)
		}
		if canon := canonicalMemorySlot(it.Slot); canon == "" {
			other = append(other, it)
		} else {
			grouped[canon] = append(grouped[canon], it)
		}
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "# Working Memory Ledger: `%s` (%d items, %d locked, %d stale)\n", threadID, len(items), lockedCount, len(staleItems))
	if epochs, eerr := s.store.ListSessionEpochs(threadID, 1); eerr == nil && len(epochs) > 0 {
		ep := epochs[0]
		fmt.Fprintf(&sb, "Latest Epoch: #%d (engine=%s, reason=%s, context=%.1f%%, carried=%d)\n",
			ep.EpochNum, ep.Engine, ep.Reason, ep.ContextPercent, ep.CarriedCount)
	}
	sb.WriteString("\n")

	appendStaleMemoryWarnings(&sb, staleItems)

	for _, sp := range slots {
		list := grouped[sp.key]
		sb.WriteString("## " + sp.title + "\n")
		if len(list) == 0 {
			sb.WriteString("- (none)\n\n")
			continue
		}
		for _, it := range list {
			sb.WriteString(formatWorkingMemoryItem(it, false))
		}
		sb.WriteString("\n")
	}

	if len(other) > 0 {
		sb.WriteString("## Other Memory Items\n")
		for _, it := range other {
			sb.WriteString(formatWorkingMemoryItem(it, true))
		}
		sb.WriteString("\n")
	}

	fmt.Fprintf(&sb, "Use `musedesk_read_turn(threadId=%q, seq=N)` to hydrate exact verbatim turns for any `[ref: seq N]` citation.", threadID)
	return sb.String(), false
}
