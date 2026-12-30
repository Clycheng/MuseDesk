package orchestrator

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

func (o *Orchestrator) BuildAntiAmnesiaContext(threadID, agentID string) string {
	o.mu.Lock()
	t, ok := o.threads[threadID]
	if !ok {
		o.mu.Unlock()
		return ""
	}
	msgs := make([]MessageRecord, len(t.Messages))
	copy(msgs, t.Messages)
	wsID := t.WorkspaceID
	wsPath := t.WorkspacePath
	if agentID == "" {
		if t.Type == "group" {
			agentID = t.LeadAgentID
		} else {
			agentID = t.AgentID
		}
	}
	names := map[string]string{}
	for id, a := range o.agents {
		names[id] = a.Name
	}
	o.mu.Unlock()

	wsScope := o.resolveEffectiveScope(wsID, wsPath)
	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		o.refreshMemoryStaleness(threadID, wsPath)
	}

	items, epochs, wsRow := o.loadAntiAmnesiaInputs(threadID, wsScope, wsPath)
	bySlot := partitionMemoryItemsBySlot(items)

	var sb strings.Builder
	// 1. Agent Identity Guard
	if idHeader := o.buildAgentIdentityHeader(threadID, agentID); idHeader != "" {
		sb.WriteString(idHeader)
		sb.WriteString("\n\n")
	}
	// 1b. Workspace Isolation & Git Identity Policy Guard (Gate 4)
	writeWorkspacePolicySection(&sb, wsRow)
	// 2. Capability Primer + L0 Shared Project Docs (strictly scoped to current workspace; no ws_shared bleed)
	if primer := o.buildCapabilityPrimer(agentID); primer != "" {
		sb.WriteString(primer)
		sb.WriteString("\n\n")
	}
	o.writeL0PinnedDocsSection(&sb, wsScope)
	// 3. Hard Constraints (NEVER VIOLATE) — hash-deduped, filtered, capped <= 8.
	writeHardConstraintsSection(&sb, bySlot["constraint"])
	// 4. User Verbatim Timeline (Original Requirements & Corrections)
	if timeline := buildUserVerbatimTimeline(msgs, 2800); timeline != "" {
		sb.WriteString("## User Verbatim Timeline (Original Requirements & Corrections)\n")
		sb.WriteString(timeline)
		sb.WriteString("\n\n")
	}
	// 5. Structured Working Memory Ledger (6 Slots — remaining 5 non-constraint slots)
	writeWorkingMemoryLedgerSection(&sb, bySlot)
	// 6. L2 Recent Hot Window (last 6 full turns after handoff, or hotWindowTurns=12 before handoff)
	writeRecentHotWindowSection(&sb, msgs, names, len(epochs) > 0)
	// 7. L3 Live Workspace Git State
	writeLiveWorkspaceGitSection(&sb, wsPath)
	// 8. Virtual Memory Lazy Hydration Rule
	sb.WriteString("## Virtual Memory Lazy Hydration Rule\n")
	fmt.Fprintf(&sb,
		"Working memory holds verified conclusions and `[ref: seq N]` anchors. Never guess missing historical errors or discussions; call `musedesk_read_turn(threadId=%q, seq=N)` or `musedesk_get_working_memory(threadId=%q)` on demand.",
		threadID, threadID,
	)

	return strings.TrimSpace(sb.String())
}

func (o *Orchestrator) loadAntiAmnesiaInputs(threadID, wsScope, wsPath string) ([]storage.MemoryItem, []storage.SessionEpoch, *storage.WorkspaceRow) {
	if o.store == nil {
		return nil, nil, nil
	}
	items, _ := o.store.ListEffectiveMemoryItems(threadID, wsScope, true)
	epochs, _ := o.store.ListSessionEpochs(threadID, 1)
	var wsRow *storage.WorkspaceRow
	if wsScope != "" && !storage.IsGeneralWorkspaceID(wsScope) && !strings.HasPrefix(wsScope, "path:") {
		wsRow, _ = o.store.GetWorkspace(wsScope)
	}
	if wsRow == nil && wsPath != "" {
		wsRow, _ = o.store.GetWorkspaceByPath(wsPath)
	}
	return items, epochs, wsRow
}

func writeWorkspacePolicySection(sb *strings.Builder, wsRow *storage.WorkspaceRow) {
	if wsRow == nil || (len(wsRow.AllowedRoots) == 0 && strings.TrimSpace(wsRow.GitAuthorEmail) == "" && strings.TrimSpace(wsRow.DefaultEngine) == "") {
		return
	}
	sb.WriteString("<workspace_policy>\n")
	fmt.Fprintf(sb, "Workspace: %s (%s)\n", wsRow.Name, wsRow.ID)
	if len(wsRow.AllowedRoots) > 0 {
		sb.WriteString("Allowed Roots: " + strings.Join(wsRow.AllowedRoots, ", ") + "\n")
	}
	if strings.TrimSpace(wsRow.GitAuthorEmail) != "" {
		authorName := strings.TrimSpace(wsRow.GitAuthorName)
		if authorName == "" {
			authorName = wsRow.Name
		}
		fmt.Fprintf(sb, "Required Git Commit Author: %s <%s> (NEVER commit with another workspace's Git account)\n", authorName, strings.TrimSpace(wsRow.GitAuthorEmail))
	}
	sb.WriteString("</workspace_policy>\n\n")
}

func (o *Orchestrator) writeL0PinnedDocsSection(sb *strings.Builder, wsScope string) {
	if o.store == nil {
		return
	}
	docs, _ := o.store.ListSharedDocs(wsScope, "")
	var pinnedDocs []storage.SharedDocRow
	for _, d := range docs {
		if d.Pinned {
			pinnedDocs = append(pinnedDocs, d)
			if len(pinnedDocs) >= maxL0PinnedDocs {
				break
			}
		}
	}
	if len(pinnedDocs) == 0 {
		return
	}
	sb.WriteString("## L0 Pinned Project Documents (readable directly from disk)\n")
	for _, d := range pinnedDocs {
		docPath := d.MirrorPath
		if docPath == "" {
			docPath = d.SourcePath
		}
		fmt.Fprintf(sb, "- [PINNED] %s (source: %s, path: %s)\n", d.Title, d.SourceEngine, docPath)
		if o.harvester != nil {
			if body, err := o.harvester.ReadDocContent(&d); err == nil && strings.TrimSpace(body) != "" {
				sb.WriteString("  ```markdown\n  ")
				sb.WriteString(strings.ReplaceAll(truncateRunes(strings.TrimSpace(body), maxL0PinnedDocRunes), "\n", "\n  "))
				sb.WriteString("\n  ```\n")
			}
		}
	}
	sb.WriteString("\n")
}

func partitionMemoryItemsBySlot(items []storage.MemoryItem) map[string][]storage.MemoryItem {
	bySlot := map[string][]storage.MemoryItem{}
	for _, it := range items {
		bySlot[it.Slot] = append(bySlot[it.Slot], it)
	}
	for slot := range bySlot {
		list := bySlot[slot]
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].Locked != list[j].Locked {
				return list[i].Locked
			}
			return list[i].UpdatedAt > list[j].UpdatedAt
		})
		bySlot[slot] = list
	}
	return bySlot
}

func writeHardConstraintsSection(sb *strings.Builder, raw []storage.MemoryItem) {
	constraints := dedupeAndFilterConstraints(raw, maxInjectedConstraints)
	if len(constraints) == 0 {
		return
	}
	sb.WriteString("## Hard Constraints (NEVER VIOLATE)\n")
	for _, c := range constraints {
		var tags []string
		if c.Locked {
			tags = append(tags, "[LOCKED]")
		}
		if c.Stale {
			tags = append(tags, "[STALE - verify file]")
		}
		if c.RefSeq > 0 {
			tags = append(tags, fmt.Sprintf("[ref: seq %d]", c.RefSeq))
		}
		tagPrefix := ""
		if len(tags) > 0 {
			tagPrefix = strings.Join(tags, " ") + " "
		}
		fmt.Fprintf(sb, "- %s%s\n", tagPrefix, c.Content)
	}
	sb.WriteString("\n")
}

func writeWorkingMemoryLedgerSection(sb *strings.Builder, bySlot map[string][]storage.MemoryItem) {
	ledgerSlots := []struct {
		key   string
		title string
	}{
		{"decision", "Decisions"},
		{"dead_end", "Dead Ends (Avoid Repeating)"},
		{"working_set", "Working Set (Hot Files)"},
		{"fact", "Verified Facts"},
		{"cursor", "Progress Cursor"},
	}
	hasLedger := false
	for _, s := range ledgerSlots {
		if len(bySlot[s.key]) > 0 {
			hasLedger = true
			break
		}
	}
	if !hasLedger {
		return
	}
	sb.WriteString("## Structured Working Memory Ledger (6 Slots)\n")
	for _, s := range ledgerSlots {
		list := bySlot[s.key]
		if len(list) == 0 {
			continue
		}
		fmt.Fprintf(sb, "### %s\n", s.title)
		for _, it := range list {
			var tags []string
			if it.Locked {
				tags = append(tags, "[LOCKED]")
			}
			if it.RefSeq > 0 {
				tags = append(tags, fmt.Sprintf("[ref: seq %d]", it.RefSeq))
			}
			if it.Stale {
				tags = append(tags, "[文件已变更，请核实]")
			}
			suffix := ""
			if len(tags) > 0 {
				suffix = " " + strings.Join(tags, " ")
			}
			fmt.Fprintf(sb, "- %s%s\n", it.Content, suffix)
		}
	}
	sb.WriteString("\n")
}

func writeRecentHotWindowSection(sb *strings.Builder, msgs []MessageRecord, names map[string]string, hasEpochs bool) {
	if len(msgs) == 0 {
		return
	}
	windowSize := hotWindowTurns
	if hasEpochs {
		windowSize = 6
	}
	start := 0
	if len(msgs) > windowSize {
		start = len(msgs) - windowSize
	}
	sb.WriteString("## L2 Recent Hot Window\n")
	for idx, m := range msgs[start:] {
		trimmed := strings.TrimSpace(m.Text)
		if trimmed == "" || strings.HasPrefix(trimmed, handoffMarkerPrefix) || strings.HasPrefix(trimmed, rescueMarkerPrefix) {
			continue
		}
		who := resolveSenderName(m.From, names)
		seq := start + idx + 1
		body := m.Text
		if utf8.RuneCountInString(body) > maxHotWindowMessageRunes {
			truncated := strings.TrimSuffix(truncateRunes(body, maxHotWindowMessageRunes), "…")
			body = fmt.Sprintf("%s... [已截断，完整原文可用 musedesk_read_turn(seq=%d) 查看]", truncated, seq)
		}
		fmt.Fprintf(sb, "- [%s] [seq %d]: %s\n", who, seq, body)
	}
	sb.WriteString("\n")
}

func writeLiveWorkspaceGitSection(sb *strings.Builder, wsPath string) {
	if wsPath == "" || storage.IsPseudoWorkspace("", wsPath) {
		return
	}
	gctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	diff, err := workspace.InspectDiff(gctx, wsPath)
	cancel()
	if err != nil || diff == nil || (diff.Branch == "" && len(diff.ChangedFiles) == 0) {
		return
	}
	sb.WriteString("## L3 Live Workspace Git State\n")
	fmt.Fprintf(sb, "- Workspace: %s (branch: %s)\n", wsPath, diff.Branch)
	if len(diff.ChangedFiles) > 0 {
		limit := len(diff.ChangedFiles)
		if limit > 15 {
			limit = 15
		}
		sb.WriteString("- Modified files: " + strings.Join(diff.ChangedFiles[:limit], ", ") + "\n")
	}
	sb.WriteString("\n")
}

func buildUserVerbatimTimeline(msgs []MessageRecord, budgetChars int) string {
	type userEntry struct {
		seq  int
		line string
	}
	var entries []userEntry
	for i, m := range msgs {
		if m.From != "user" {
			continue
		}
		clean := reFencedCodeBlock.ReplaceAllString(strings.TrimSpace(m.Text), "[code omitted]")
		clean = strings.TrimSpace(strings.Join(strings.Fields(clean), " "))
		if clean == "" {
			continue
		}
		seq := i + 1
		preview := truncateRunes(clean, 240)
		entries = append(entries, userEntry{
			seq:  seq,
			line: fmt.Sprintf("- [ref: seq %d] %s", seq, preview),
		})
	}
	if len(entries) == 0 {
		return ""
	}

	// If all user entries fit in budget, preserve every single one verbatim.
	total := 0
	for _, e := range entries {
		total += len(e.line) + 1
	}
	if total <= budgetChars {
		lines := make([]string, len(entries))
		for i, e := range entries {
			lines[i] = e.line
		}
		return strings.Join(lines, "\n")
	}

	// Otherwise keep the earliest original requirements (up to 40% budget) + latest corrections (remaining budget).
	headBudget := budgetChars * 4 / 10
	var head []string
	usedHead := 0
	headIdx := 0
	for headIdx < len(entries) {
		l := entries[headIdx].line
		if len(head) > 0 && usedHead+len(l)+1 > headBudget {
			break
		}
		head = append(head, l)
		usedHead += len(l) + 1
		headIdx++
	}

	tailBudget := budgetChars - usedHead - 80
	var tailRev []string
	usedTail := 0
	for i := len(entries) - 1; i >= headIdx; i-- {
		l := entries[i].line
		if len(tailRev) > 0 && usedTail+len(l)+1 > tailBudget {
			break
		}
		tailRev = append(tailRev, l)
		usedTail += len(l) + 1
	}
	// Reverse tailRev into chronological order
	for i, j := 0, len(tailRev)-1; i < j; i, j = i+1, j-1 {
		tailRev[i], tailRev[j] = tailRev[j], tailRev[i]
	}

	var out []string
	out = append(out, head...)
	omitted := len(entries) - len(head) - len(tailRev)
	if omitted > 0 {
		out = append(out, fmt.Sprintf("- ...(%d intermediate user turns omitted; hydrate exact turns via `musedesk_read_turn`)", omitted))
	}
	out = append(out, tailRev...)
	return strings.Join(out, "\n")
}

func summarizeCarriedMemory(items []storage.MemoryItem) string {
	if len(items) == 0 {
		return "已开启全新干净上下文窗口，全部历史对话保留在虚拟记忆库中可随时按需回查。"
	}
	order := []struct {
		slot  string
		label string
	}{
		{"constraint", "红线"},
		{"decision", "决策"},
		{"dead_end", "避坑"},
		{"working_set", "热文件"},
		{"fact", "事实"},
		{"cursor", "进度"},
	}
	grouped := map[string][]storage.MemoryItem{}
	for _, it := range items {
		grouped[it.Slot] = append(grouped[it.Slot], it)
	}
	var lines []string
	for _, s := range order {
		for _, it := range grouped[s.slot] {
			tag := ""
			if it.Locked {
				tag = "[锁定] "
			}
			lines = append(lines, fmt.Sprintf("• [%s] %s%s", s.label, tag, truncateRunes(it.Content, 100)))
			if len(lines) >= 8 {
				break
			}
		}
		if len(lines) >= 8 {
			break
		}
	}
	return strings.Join(lines, "\n")
}
