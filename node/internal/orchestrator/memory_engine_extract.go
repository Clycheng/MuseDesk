package orchestrator

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) extractMemoryFromUserMessage(threadID, wsID, text string, refSeq int) int {
	if o.store == nil || threadID == "" {
		return 0
	}
	if strings.TrimSpace(wsID) == "" {
		wsID = o.resolveThreadWorkspaceID(threadID)
	} else {
		wsID = storage.NormalizeWorkspaceScope(wsID)
	}
	trimmed := strings.TrimSpace(text)
	if isBlockedMemoryPromptText(trimmed) {
		return 0
	}
	cleaned := reFencedCodeBlock.ReplaceAllString(trimmed, "\n")
	clauses := splitCleanClauses(cleaned)
	extracted := 0
	for _, clause := range clauses {
		runeLen := utf8.RuneCountInString(clause)
		if runeLen < 4 || runeLen > 220 {
			continue
		}
		slot := classifyUserClause(clause)
		if slot == "" {
			continue
		}
		if _, err := o.store.UpsertMemoryItem(storage.MemoryItem{
			ThreadID:    threadID,
			WorkspaceID: wsID,
			Slot:        slot,
			Content:     clause,
			Source:      "user_explicit",
			RefSeq:      refSeq,
		}); err == nil {
			extracted++
			o.capUnlockedSlotItems(threadID, slot, maxAutoSlotItems)
		}
	}
	return extracted
}

func splitCleanClauses(text string) []string {
	lines := strings.Split(text, "\n")
	var out []string
	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		// Split on Chinese punctuation first, then English sentence endings.
		parts := splitOnSentenceBounds(line)
		for _, p := range parts {
			c := strings.TrimSpace(reLeadingBullet.ReplaceAllString(strings.TrimSpace(p), ""))
			if c != "" {
				out = append(out, c)
			}
		}
	}
	return out
}

func splitOnSentenceBounds(s string) []string {
	var parts []string
	var cur strings.Builder
	runes := []rune(s)
	for i := 0; i < len(runes); i++ {
		r := runes[i]
		cur.WriteRune(r)
		isBreak := false
		switch r {
		case '。', '！', '？', '；':
			isBreak = true
		case '.', '!', '?', ';':
			// Split on English punctuation only when followed by whitespace or end-of-line,
			// so filenames like `main.go` or `v0.5.7` stay intact.
			if i == len(runes)-1 || runes[i+1] == ' ' || runes[i+1] == '\t' {
				isBreak = true
			}
		}
		if isBreak {
			if seg := strings.TrimSpace(cur.String()); seg != "" {
				parts = append(parts, seg)
			}
			cur.Reset()
		}
	}
	if seg := strings.TrimSpace(cur.String()); seg != "" {
		parts = append(parts, seg)
	}
	return parts
}

func classifyUserClause(clause string) string {
	trimmed := strings.TrimSpace(clause)
	if trimmed == "" {
		return ""
	}
	// Filter out questions ending with `?` or `？` (even if wrapped in trailing quotes/brackets).
	noTrail := strings.TrimRight(trimmed, ` "'`+"`"+`”’）)]】》`)
	if strings.HasSuffix(noTrail, "?") || strings.HasSuffix(noTrail, "？") {
		return ""
	}
	low := strings.ToLower(trimmed)
	for _, q := range questionNoiseCuesCN {
		if strings.Contains(trimmed, q) {
			return ""
		}
	}
	for _, p := range questionNoisePrefixesEN {
		if strings.HasPrefix(low, p) {
			return ""
		}
	}
	for _, cue := range decisionCuesCN {
		if strings.Contains(trimmed, cue) {
			return "decision"
		}
	}
	for _, cue := range decisionCuesEN {
		if strings.Contains(low, cue) {
			return "decision"
		}
	}
	return ""
}

func (o *Orchestrator) recordToolWorkingSetPaths(threadID, wsID, agentID, wsPath string, paths []string, refSeq int) bool {
	if len(paths) == 0 {
		return false
	}
	changed := false
	wsClean := ""
	if wsPath != "" {
		wsClean = filepath.Clean(wsPath)
	}
	for _, rawP := range paths {
		absPath := ""
		relPath := filepath.Clean(rawP)
		if filepath.IsAbs(rawP) {
			absPath = filepath.Clean(rawP)
			if wsClean != "" {
				if rel, err := filepath.Rel(wsClean, absPath); err == nil && !strings.HasPrefix(rel, "..") {
					relPath = rel
				}
			}
		} else if wsClean != "" {
			absPath = filepath.Join(wsClean, relPath)
		}
		hash := computeFileHash12(absPath)
		storedFilePath := relPath
		if absPath != "" && hash != "" {
			storedFilePath = absPath
		}
		if _, err := o.store.UpsertMemoryItem(storage.MemoryItem{
			ThreadID:    threadID,
			WorkspaceID: wsID,
			AgentID:     agentID,
			Slot:        "working_set",
			Content:     relPath,
			FilePath:    storedFilePath,
			FileHash:    hash,
			Source:      "tool_verified",
			Stale:       false,
			RefSeq:      refSeq,
		}); err == nil {
			changed = true
		}
	}
	o.capAutoWorkingSet(threadID, maxAutoWorkingSetItems)
	return changed
}

// extractMemoryFromToolEvent deterministically captures tool dead ends, code working set
// file hashes, and verified test/build facts from normalized AgentEvents.
func (o *Orchestrator) extractMemoryFromToolEvent(threadID, wsID, agentID, wsPath string, ev protocol.AgentEvent, refSeq int) bool {
	if o.store == nil || threadID == "" || ev.Kind != "tool.completed" {
		return false
	}
	if strings.TrimSpace(wsID) == "" {
		if strings.TrimSpace(wsPath) != "" {
			wsID = o.resolveEffectiveScope("", wsPath)
		} else {
			wsID = o.resolveThreadWorkspaceID(threadID)
		}
	} else {
		wsID = storage.NormalizeWorkspaceScope(wsID)
	}
	changed := false
	toolName := strings.TrimSpace(ev.Name)
	if toolName == "" {
		toolName = "tool"
	}
	summary := strings.TrimSpace(strings.Join(strings.Fields(ev.Summary), " "))

	// 1. Dead Ends: failed tool invocations
	if ev.OK != nil && !*ev.OK {
		content := fmt.Sprintf("工具 %s 失败: %s", toolName, truncateRunes(summary, 180))
		if summary == "" {
			content = fmt.Sprintf("工具 %s 执行失败", toolName)
		}
		if _, err := o.store.UpsertMemoryItem(storage.MemoryItem{
			ThreadID:    threadID,
			WorkspaceID: wsID,
			AgentID:     agentID,
			Slot:        "dead_end",
			Content:     content,
			Source:      "tool_verified",
			RefSeq:      refSeq,
		}); err == nil {
			changed = true
			o.capUnlockedSlotItems(threadID, "dead_end", maxAutoSlotItems)
		}
	}

	// 2. Working Set: extract workspace file paths & compute SHA-256[:12] hashes
	if o.recordToolWorkingSetPaths(threadID, wsID, agentID, wsPath, extractCodeFilePaths(ev.Summary+" "+ev.Name), refSeq) {
		changed = true
	}

	// 3. Verified Facts: successful test / build / typecheck runs
	if ev.OK != nil && *ev.OK && isVerifiedTestOrBuild(toolName, summary) {
		factText := fmt.Sprintf("验证通过 (%s): %s", toolName, truncateRunes(summary, 160))
		if summary == "" {
			factText = fmt.Sprintf("验证通过 (%s)", toolName)
		}
		if _, err := o.store.UpsertMemoryItem(storage.MemoryItem{
			ThreadID:    threadID,
			WorkspaceID: wsID,
			AgentID:     agentID,
			Slot:        "fact",
			Content:     factText,
			Source:      "tool_verified",
			RefSeq:      refSeq,
		}); err == nil {
			changed = true
			o.capUnlockedSlotItems(threadID, "fact", maxAutoSlotItems)
		}
	}

	return changed
}

func (o *Orchestrator) capUnlockedSlotItems(threadID, slot string, maxItems int) {
	if o.store == nil || threadID == "" || slot == "" || maxItems <= 0 {
		return
	}
	items, err := o.store.ListActiveMemoryItems(threadID)
	if err != nil {
		return
	}
	var unlocked []storage.MemoryItem
	for _, it := range items {
		if it.Slot == slot && !it.Locked {
			unlocked = append(unlocked, it)
		}
	}
	if len(unlocked) <= maxItems {
		return
	}
	sort.Slice(unlocked, func(i, j int) bool {
		if unlocked[i].UpdatedAt != unlocked[j].UpdatedAt {
			return unlocked[i].UpdatedAt > unlocked[j].UpdatedAt
		}
		return unlocked[i].ID > unlocked[j].ID
	})
	for _, old := range unlocked[maxItems:] {
		_ = o.store.DeleteMemoryItem(threadID, old.ID)
	}
}

func extractCodeFilePaths(text string) []string {
	if strings.TrimSpace(text) == "" {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	add := func(p string) {
		p = strings.TrimSpace(strings.Trim(p, `"'`+"`"+`()[]{}.,:;`))
		if p == "" || strings.HasPrefix(p, "http://") || strings.HasPrefix(p, "https://") {
			return
		}
		if strings.Contains(p, "://") {
			return
		}
		clean := filepath.Clean(p)
		if clean == "." || clean == "/" || seen[clean] {
			return
		}
		seen[clean] = true
		out = append(out, clean)
	}
	for _, m := range reAbsCodeFilePath.FindAllStringSubmatch(text, -1) {
		if len(m) >= 2 {
			add(m[1])
		}
	}
	for _, m := range reCodeFilePath.FindAllStringSubmatch(text, -1) {
		if len(m) >= 2 {
			// Skip if this relative fragment is just the suffix of an already captured absolute path.
			cand := filepath.Clean(m[1])
			covered := false
			for existing := range seen {
				if filepath.IsAbs(existing) && strings.HasSuffix(existing, string(os.PathSeparator)+cand) {
					covered = true
					break
				}
			}
			if !covered {
				add(cand)
			}
		}
	}
	return out
}

func isVerifiedTestOrBuild(toolName, summary string) bool {
	combined := strings.ToLower(toolName + " " + summary)
	for _, kw := range verifiedFactKeywords {
		if strings.Contains(combined, kw) {
			return true
		}
	}
	return false
}

func (o *Orchestrator) capAutoWorkingSet(threadID string, limit int) {
	o.capUnlockedSlotItems(threadID, "working_set", limit)
}

// refreshMemoryStaleness re-hashes every file-grounded memory item on disk and marks it stale
// if the file is missing or its SHA-256[:12] digest changed.
func (o *Orchestrator) refreshMemoryStaleness(threadID, wsPath string) {
	if o.store == nil || threadID == "" {
		return
	}
	items, err := o.store.ListActiveMemoryItems(threadID)
	if err != nil {
		return
	}
	for _, it := range items {
		if it.FilePath == "" || it.FileHash == "" {
			continue
		}
		fullPath := it.FilePath
		if !filepath.IsAbs(fullPath) && wsPath != "" {
			fullPath = filepath.Join(wsPath, fullPath)
		}
		curHash := computeFileHash12(fullPath)
		isStale := curHash == "" || curHash != it.FileHash
		if isStale != it.Stale {
			_ = o.store.SetMemoryItemStale(threadID, it.ID, isStale)
		}
	}
}

// BuildAgentProfileBlock renders a compact `<agent_profile>` context block from an agent's
// structured profile (Summary, Core Instructions, Strengths, and Preferred Skills;
// ExamplePrompts are strictly UI-only and never injected).
