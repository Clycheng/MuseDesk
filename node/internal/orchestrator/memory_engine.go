package orchestrator

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

const (
	defaultContextWindowTokens = 200000
	maxAutoWorkingSetItems     = 12
	maxAutoSlotItems           = 12
	maxHotWindowMessageRunes   = 2400
	maxFileHashBytes           = 4 << 20 // 4 MiB
	handoffMarkerPrefix        = "[[MUSEDESK_HANDOFF]]"
	rescueMarkerPrefix         = "[[MUSEDESK_RESCUE]]"
	errHandoffActiveTurn       = "当前任务正在执行中，请等它完成或先点击停止后再整理记忆"
)

var (
	reFencedCodeBlock = regexp.MustCompile("(?s)```.*?```")
	reLeadingBullet   = regexp.MustCompile(`^\s*(?:[-*•]+|\d+[.)、])\s*`)
	reCodeFilePath    = regexp.MustCompile(`(?:^|[\s"'` + "`" + `(\[:,=])((?:[A-Za-z0-9._-]+/)*[A-Za-z0-9._-]+\.(?:go|tsx?|jsx?|py|md|json|sql|css|ya?ml))(?:\b|$)`)
	reAbsCodeFilePath = regexp.MustCompile(`(?:^|[\s"'` + "`" + `(\[:,=])(/[A-Za-z0-9._/-]+\.(?:go|tsx?|jsx?|py|md|json|sql|css|ya?ml))(?:\b|$)`)
)

var (
	constraintCuesCN = []string{
		"不要", "别动", "不能", "禁止", "严禁", "必须", "务必", "保留", "千万别", "绝对不", "只允许", "绝不",
	}
	constraintCuesEN = []string{
		"never ", "must not", "do not ", "don't ", "always ", "strictly ",
	}
	decisionCuesCN = []string{
		"就按", "定下来", "采用", "决定用", "方案选", "确认用", "统一用",
	}
	decisionCuesEN = []string{
		"we will use", "decided to", "let's go with",
	}
	questionNoiseCuesCN = []string{
		"要不要", "能不能", "是不是", "可不可以", "行不行", "好不好", "是否必须", "是否需要", "是否可以", "是否应该", "是否要", "没必要吧",
	}
	questionNoisePrefixesEN = []string{
		"can we ", "could we ", "should we ", "would we ", "do we need ", "why not ", "is it okay ", "is it ok ",
	}
	colloquialNoisePhrasesCN = []string{
		"不要紧", "不要问", "不要客气", "不要急", "不要慌", "不要担心", "不要怕", "不能算", "不能说", "不得不说", "必须承认", "必须说",
	}
	verifiedFactKeywords = []string{
		"go test", "pnpm build", "npm run build", "tsc", "pytest", "cargo test", "pass",
	}
)

func clampFloat(v, minV, maxV float64) float64 {
	if v < minV {
		return minV
	}
	if v > maxV {
		return maxV
	}
	return v
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}

func computeFileHash12(path string) string {
	if strings.TrimSpace(path) == "" {
		return ""
	}
	info, err := os.Stat(path)
	if err != nil || info.IsDir() || info.Size() > maxFileHashBytes {
		return ""
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])[:12]
}

func (o *Orchestrator) currentEpochNum(threadID string) int {
	if o.store == nil || threadID == "" {
		return 1
	}
	epochs, err := o.store.ListSessionEpochs(threadID, 1)
	if err != nil || len(epochs) == 0 || epochs[0].EpochNum < 1 {
		return 1
	}
	return epochs[0].EpochNum
}

func (o *Orchestrator) resolveEffectiveScope(wsID, wsPath string) string {
	if id := strings.TrimSpace(wsID); id != "" {
		return storage.NormalizeWorkspaceScope(id)
	}
	return o.resolveWorkspacePathScope(wsPath)
}

func (o *Orchestrator) resolveThreadWorkspaceID(threadID string) string {
	_, _, wsPath, wsID := o.resolveDefaultThreadAgent(threadID)
	return o.resolveEffectiveScope(wsID, wsPath)
}

func (o *Orchestrator) listThreadMemoryItems(threadID string, activeOnly bool) []storage.MemoryItem {
	if o.store == nil || strings.TrimSpace(threadID) == "" {
		return []storage.MemoryItem{}
	}
	wsID := o.resolveThreadWorkspaceID(threadID)
	items, _ := o.store.ListEffectiveMemoryItems(threadID, wsID, activeOnly)
	if items == nil {
		return []storage.MemoryItem{}
	}
	return items
}

// resolveAuthorizedMemoryTarget verifies that threadID owns itemID directly or via
// its own independent workspace's copied style snapshot (`ws-style-<wsID>`).
func (o *Orchestrator) resolveAuthorizedMemoryTarget(threadID, itemID string) (string, *storage.MemoryItem, bool) {
	if o.store == nil || strings.TrimSpace(threadID) == "" || strings.TrimSpace(itemID) == "" {
		return "", nil, false
	}
	it, err := o.store.GetMemoryItemByID(itemID)
	if err != nil || it == nil {
		return "", nil, false
	}
	if it.ThreadID == threadID {
		return threadID, it, true
	}
	wsID := o.resolveThreadWorkspaceID(threadID)
	styleTID := storage.WorkspaceStyleThreadID(wsID)
	if styleTID != "" && it.ThreadID == styleTID && strings.TrimSpace(it.WorkspaceID) == wsID {
		return styleTID, it, true
	}
	return "", it, false
}

func (o *Orchestrator) countMemoryStats(threadID string) (total int, locked int, counts map[string]int, items []storage.MemoryItem) {
	counts = map[string]int{
		"constraint":  0,
		"decision":    0,
		"dead_end":    0,
		"working_set": 0,
		"fact":        0,
		"cursor":      0,
	}
	if o.store == nil || threadID == "" {
		return 0, 0, counts, []storage.MemoryItem{}
	}
	items = o.listThreadMemoryItems(threadID, true)
	for _, it := range items {
		total++
		if it.Locked {
			locked++
		}
		if _, ok := counts[it.Slot]; ok {
			counts[it.Slot]++
		}
	}
	return total, locked, counts, items
}

func (o *Orchestrator) resolveDefaultThreadAgent(threadID string) (agentID string, engine protocol.EngineID, wsPath string, wsID string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	th := o.threads[threadID]
	if th == nil {
		return "", "", "", ""
	}
	wsPath = th.WorkspacePath
	wsID = th.WorkspaceID
	if th.Type == "group" {
		agentID = th.LeadAgentID
		if agentID == "" && len(th.Members) > 0 {
			agentID = th.Members[0]
		}
	} else {
		agentID = th.AgentID
	}
	if a, ok := o.agents[agentID]; ok && a != nil {
		engine = a.Engine
	}
	return agentID, engine, wsPath, wsID
}

func (o *Orchestrator) threadMessageCount(threadID string) int {
	o.mu.Lock()
	defer o.mu.Unlock()
	if th := o.threads[threadID]; th != nil {
		return len(th.Messages)
	}
	return 0
}

// pickHighestMemberHealthLocked returns the highest-watermark ContextHealth among all
// tracked members of threadID. Caller must hold o.mu.
func (o *Orchestrator) pickHighestMemberHealthLocked(threadID string) *protocol.ContextHealth {
	if o.agentHealth == nil || threadID == "" {
		return nil
	}
	prefix := threadID + ":"
	var best *protocol.ContextHealth
	for k, h := range o.agentHealth {
		if !strings.HasPrefix(k, prefix) || h == nil {
			continue
		}
		if best == nil ||
			h.UsedPercent > best.UsedPercent ||
			(h.UsedPercent == best.UsedPercent && h.ContextTokens > best.ContextTokens) ||
			(h.UsedPercent == best.UsedPercent && h.ContextTokens == best.ContextTokens && h.UpdatedAt > best.UpdatedAt) {
			cp := *h
			best = &cp
		}
	}
	return best
}

func (o *Orchestrator) getAgentHealth(threadID, agentID string) (protocol.ContextHealth, bool) {
	if threadID == "" || agentID == "" {
		return protocol.ContextHealth{}, false
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.agentHealth == nil {
		return protocol.ContextHealth{}, false
	}
	if h, ok := o.agentHealth[threadID+":"+agentID]; ok && h != nil {
		return *h, true
	}
	return protocol.ContextHealth{}, false
}

// buildThreadHealth computes an up-to-date ContextHealth snapshot combining live token telemetry
// (or estimation) with persisted memory config, item counts, and epoch state.
func (o *Orchestrator) buildThreadHealth(threadID string) protocol.ContextHealth {
	cfg := storage.ThreadMemoryConfig{
		ThreadID:      threadID,
		AutoHandoff:   true,
		SoftThreshold: 70,
		HardThreshold: 78,
	}
	if o.store != nil {
		if loaded, err := o.store.GetThreadMemoryConfig(threadID); err == nil {
			cfg = loaded
		}
	}
	total, locked, _, _ := o.countMemoryStats(threadID)
	epochNum := o.currentEpochNum(threadID)
	defAgent, defEngine, _, _ := o.resolveDefaultThreadAgent(threadID)

	o.mu.Lock()
	var existing *protocol.ContextHealth
	isGroup := false
	var msgs []MessageRecord
	if th := o.threads[threadID]; th != nil {
		isGroup = th.Type == "group"
		msgs = make([]MessageRecord, len(th.Messages))
		copy(msgs, th.Messages)
	}
	if isGroup {
		existing = o.pickHighestMemberHealthLocked(threadID)
	}
	if existing == nil && o.threadHealth != nil {
		if cur, ok := o.threadHealth[threadID]; ok && cur != nil {
			cp := *cur
			existing = &cp
		}
	}
	o.mu.Unlock()

	var h protocol.ContextHealth
	if existing != nil {
		h = *existing
	} else {
		// Estimate from message chars since last handoff so every thread has a live health pill immediately.
		estTokens, estWindow := estimateTokensFromMessages(msgs, cfg.LastHandoffMsgCount)
		usedPct := round1(clampFloat((float64(estTokens)/float64(estWindow))*100, 0, 100))
		h = protocol.ContextHealth{
			ThreadID:      threadID,
			AgentID:       defAgent,
			Engine:        defEngine,
			ContextTokens: estTokens,
			ContextWindow: estWindow,
			UsedPercent:   usedPct,
			Estimated:     true,
			UpdatedAt:     time.Now().UnixMilli(),
		}
	}
	if h.ThreadID == "" {
		h.ThreadID = threadID
	}
	if h.AgentID == "" {
		h.AgentID = defAgent
	}
	if h.Engine == "" {
		h.Engine = defEngine
	}
	if h.ContextWindow <= 0 {
		h.ContextWindow = defaultContextWindowTokens
	}
	h.EpochNum = epochNum
	h.AutoHandoff = cfg.AutoHandoff
	h.SoftThreshold = cfg.SoftThreshold
	h.HardThreshold = cfg.HardThreshold
	h.LockedCount = locked
	h.TotalMemoryCount = total
	h.CompactionRescues = cfg.CompactionRescues
	if h.UpdatedAt == 0 {
		h.UpdatedAt = time.Now().UnixMilli()
	}

	o.mu.Lock()
	if o.threadHealth == nil {
		o.threadHealth = map[string]*protocol.ContextHealth{}
	}
	cp := h
	o.threadHealth[threadID] = &cp
	o.mu.Unlock()
	return h
}

func estimateTokensFromMessages(msgs []MessageRecord, lastHandoffMsgCount int) (tokens int, window int) {
	window = defaultContextWindowTokens
	start := lastHandoffMsgCount
	if start < 0 {
		start = 0
	}
	if start > len(msgs) {
		start = len(msgs)
	}
	totalChars := 0
	for _, m := range msgs[start:] {
		if strings.HasPrefix(strings.TrimSpace(m.Text), handoffMarkerPrefix) || strings.HasPrefix(strings.TrimSpace(m.Text), rescueMarkerPrefix) {
			continue
		}
		totalChars += len(m.Text)
		if m.Steps != "" {
			totalChars += len(m.Steps) / 2
		}
	}
	if totalChars == 0 && len(msgs) <= 1 {
		return 0, window
	}
	tokens = int(float64(totalChars)/3.5) + 3000
	if tokens > window {
		tokens = window
	}
	return tokens, window
}

// recordContextUsage updates live per-thread context health and broadcasts a `context.health` envelope.
func (o *Orchestrator) recordContextUsage(threadID, agentID string, engine protocol.EngineID, ctxTokens, ctxWindow int, estimated bool) protocol.ContextHealth {
	if threadID == "" {
		return protocol.ContextHealth{}
	}
	if ctxWindow <= 0 {
		ctxWindow = defaultContextWindowTokens
	}
	if ctxTokens < 0 {
		ctxTokens = 0
	}
	usedPct := round1(clampFloat((float64(ctxTokens)/float64(ctxWindow))*100, 0, 100))

	cfg := storage.ThreadMemoryConfig{
		ThreadID:      threadID,
		AutoHandoff:   true,
		SoftThreshold: 70,
		HardThreshold: 78,
	}
	if o.store != nil {
		if loaded, err := o.store.GetThreadMemoryConfig(threadID); err == nil {
			cfg = loaded
		}
	}
	total, locked, _, _ := o.countMemoryStats(threadID)
	epochNum := o.currentEpochNum(threadID)

	h := protocol.ContextHealth{
		ThreadID:          threadID,
		AgentID:           agentID,
		Engine:            engine,
		ContextTokens:     ctxTokens,
		ContextWindow:     ctxWindow,
		UsedPercent:       usedPct,
		Estimated:         estimated,
		EpochNum:          epochNum,
		AutoHandoff:       cfg.AutoHandoff,
		SoftThreshold:     cfg.SoftThreshold,
		HardThreshold:     cfg.HardThreshold,
		LockedCount:       locked,
		TotalMemoryCount:  total,
		CompactionRescues: cfg.CompactionRescues,
		UpdatedAt:         time.Now().UnixMilli(),
	}

	o.mu.Lock()
	if o.threadHealth == nil {
		o.threadHealth = map[string]*protocol.ContextHealth{}
	}
	if o.agentHealth == nil {
		o.agentHealth = map[string]*protocol.ContextHealth{}
	}
	isGroup := false
	if th := o.threads[threadID]; th != nil && th.Type == "group" {
		isGroup = true
	}
	if agentID != "" {
		memberCopy := h
		o.agentHealth[threadID+":"+agentID] = &memberCopy
	}
	displayH := h
	if isGroup {
		if highest := o.pickHighestMemberHealthLocked(threadID); highest != nil {
			displayH = *highest
			displayH.EpochNum = epochNum
			displayH.AutoHandoff = cfg.AutoHandoff
			displayH.SoftThreshold = cfg.SoftThreshold
			displayH.HardThreshold = cfg.HardThreshold
			displayH.LockedCount = locked
			displayH.TotalMemoryCount = total
			displayH.CompactionRescues = cfg.CompactionRescues
		}
	}
	displayCopy := displayH
	o.threadHealth[threadID] = &displayCopy
	o.mu.Unlock()

	o.sendEnv("context.health", threadID, displayH.AgentID, map[string]any{
		"threadId": threadID,
		"health":   displayH,
	})
	return displayH
}

func (o *Orchestrator) estimateContextUsage(threadID, agentID string, engine protocol.EngineID) protocol.ContextHealth {
	cfg := storage.ThreadMemoryConfig{ThreadID: threadID, AutoHandoff: true, SoftThreshold: 70, HardThreshold: 78}
	if o.store != nil {
		if loaded, err := o.store.GetThreadMemoryConfig(threadID); err == nil {
			cfg = loaded
		}
	}
	o.mu.Lock()
	var msgs []MessageRecord
	if th := o.threads[threadID]; th != nil {
		msgs = make([]MessageRecord, len(th.Messages))
		copy(msgs, th.Messages)
	}
	o.mu.Unlock()

	tokens, window := estimateTokensFromMessages(msgs, cfg.LastHandoffMsgCount)
	return o.recordContextUsage(threadID, agentID, engine, tokens, window, true)
}

func (o *Orchestrator) snapshotAllContextHealth() map[string]protocol.ContextHealth {
	o.mu.Lock()
	tids := make([]string, 0, len(o.threads))
	for tid := range o.threads {
		tids = append(tids, tid)
	}
	o.mu.Unlock()

	out := make(map[string]protocol.ContextHealth, len(tids))
	for _, tid := range tids {
		out[tid] = o.buildThreadHealth(tid)
	}
	return out
}

func (o *Orchestrator) broadcastMemoryState(threadID string) {
	if threadID == "" {
		return
	}
	_, _, wsPath, wsID := o.resolveDefaultThreadAgent(threadID)
	docScope := o.resolveEffectiveScope(wsID, wsPath)
	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		o.refreshMemoryStaleness(threadID, wsPath)
	}
	var items []storage.MemoryItem
	var epochs []storage.SessionEpoch
	var injectedDocs []map[string]any
	if o.store != nil {
		items = o.listThreadMemoryItems(threadID, false)
		epochs, _ = o.store.ListSessionEpochs(threadID, 50)
		if docs, err := o.store.ListSharedDocs(docScope, ""); err == nil {
			unpinned := 0
			for _, d := range docs {
				if d.Pinned || unpinned < 6 {
					injectedDocs = append(injectedDocs, map[string]any{
						"id":           d.ID,
						"title":        d.Title,
						"pinned":       d.Pinned,
						"sourceEngine": d.SourceEngine,
						"workspaceId":  d.WorkspaceID,
						"summary":      d.Summary,
					})
					if !d.Pinned {
						unpinned++
					}
				}
			}
		}
	}
	if items == nil {
		items = []storage.MemoryItem{}
	}
	if epochs == nil {
		epochs = []storage.SessionEpoch{}
	}
	if injectedDocs == nil {
		injectedDocs = []map[string]any{}
	}
	health := o.buildThreadHealth(threadID)
	o.sendEnv("memory.state", threadID, health.AgentID, map[string]any{
		"threadId":     threadID,
		"workspaceId":  docScope,
		"items":        items,
		"epochs":       epochs,
		"health":       health,
		"injectedDocs": injectedDocs,
	})
}

// extractMemoryFromUserMessage runs zero-LLM deterministic extraction for hard constraints
// and explicit decisions from a user message.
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
	if trimmed == "" || strings.HasPrefix(trimmed, handoffMarkerPrefix) || strings.HasPrefix(trimmed, rescueMarkerPrefix) {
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
	// Strip benign colloquial phrases so "不要紧" / "不要问" don't false-trigger "不要",
	// while preserving any genuine constraint later in the same clause.
	sanitized := trimmed
	for _, noise := range colloquialNoisePhrasesCN {
		sanitized = strings.ReplaceAll(sanitized, noise, "")
	}
	sanitizedLow := strings.ToLower(sanitized)
	for _, cue := range constraintCuesCN {
		if strings.Contains(sanitized, cue) {
			return "constraint"
		}
	}
	for _, cue := range constraintCuesEN {
		if strings.Contains(sanitizedLow, cue) {
			return "constraint"
		}
	}
	for _, cue := range decisionCuesCN {
		if strings.Contains(sanitized, cue) {
			return "decision"
		}
	}
	for _, cue := range decisionCuesEN {
		if strings.Contains(sanitizedLow, cue) {
			return "decision"
		}
	}
	return ""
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
	paths := extractCodeFilePaths(ev.Summary + " " + ev.Name)
	if len(paths) > 0 {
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
// Returns "" when the agent has no profile or all runtime-relevant fields are empty.
func BuildAgentProfileBlock(a *AgentRecord) string {
	if a == nil || a.Profile == nil {
		return ""
	}
	norm := protocol.NormalizeAgentProfile(a.Profile)
	if norm == nil {
		return ""
	}
	if norm.Summary == "" && norm.Instructions == "" && len(norm.Strengths) == 0 && len(norm.BoundSkills) == 0 && len(norm.SkillRefs) == 0 {
		return ""
	}
	var sb strings.Builder
	sb.WriteString("<agent_profile>\n")
	if norm.Summary != "" {
		sb.WriteString("Summary: " + norm.Summary + "\n")
	}
	if norm.Instructions != "" {
		sb.WriteString("Core Instructions:\n" + norm.Instructions + "\n")
	}
	if len(norm.Strengths) > 0 {
		sb.WriteString("Strengths: " + strings.Join(norm.Strengths, ", ") + "\n")
	}
	preferredSkills := mergePreferredSkillIDs(norm.SkillRefs, norm.BoundSkills)
	if len(preferredSkills) > 0 {
		sb.WriteString("Preferred Skills: " + strings.Join(preferredSkills, ", ") + " (Prioritize invoking these installed skills when relevant; other global skills remain available on demand.)\n")
	}
	sb.WriteString("</agent_profile>")
	return sb.String()
}

func mergePreferredSkillIDs(refs []protocol.SkillRef, legacy []string) []string {
	if len(refs) == 0 && len(legacy) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(refs)+len(legacy))
	out := make([]string, 0, len(refs)+len(legacy))
	for _, r := range refs {
		id := strings.TrimSpace(r.ID)
		if id == "" {
			continue
		}
		key := strings.ToLower(id)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, id)
	}
	for _, id := range legacy {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		key := strings.ToLower(id)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, id)
	}
	return out
}

// buildAgentIdentityHeader creates a crisp `<agent_identity>` block (followed by `<agent_profile>`
// when configured) so an agent in a group or multi-engine session never loses its persona or capabilities.
func (o *Orchestrator) buildAgentIdentityHeader(threadID, agentID string) string {
	o.mu.Lock()
	a := o.agents[agentID]
	t := o.threads[threadID]
	if a == nil {
		o.mu.Unlock()
		return ""
	}
	agentCopy := *a
	agentCopy.Profile = protocol.CloneAgentProfile(a.Profile)
	var isGroup bool
	var groupName string
	var leadLabel string
	var memberLabels []string
	if t != nil && t.Type == "group" {
		isGroup = true
		groupName = t.Name
		for _, mid := range t.Members {
			if ma, ok := o.agents[mid]; ok && ma != nil {
				role := strings.TrimSpace(ma.Role)
				if role == "" {
					role = "成员"
				}
				label := fmt.Sprintf("%s (%s)", ma.Name, role)
				memberLabels = append(memberLabels, label)
				if mid == t.LeadAgentID {
					leadLabel = label
				}
			}
		}
	}
	o.mu.Unlock()

	role := strings.TrimSpace(agentCopy.Role)
	if role == "" {
		role = "AI 助手"
	}
	var sb strings.Builder
	sb.WriteString("<agent_identity>\n")
	sb.WriteString(fmt.Sprintf("You are %s (Role: %s, Engine: %s, Workspace: %s).\n",
		agentCopy.Name, role, engineDisplayCN(string(agentCopy.Engine)), agentCopy.WorkspacePath))
	if isGroup {
		if groupName != "" {
			sb.WriteString(fmt.Sprintf("Group Thread: %s\n", groupName))
		}
		if len(memberLabels) > 0 {
			sb.WriteString("Group Members: " + strings.Join(memberLabels, ", ") + "\n")
		}
		if leadLabel != "" {
			sb.WriteString("Group Lead: " + leadLabel + "\n")
		}
		sb.WriteString(fmt.Sprintf("Rule: Answer STRICTLY as %s (%s). Never impersonate, speak as, or sign off as any other group member.\n", agentCopy.Name, role))
	} else {
		sb.WriteString(fmt.Sprintf("Rule: Answer strictly in your role as %s (%s).\n", agentCopy.Name, role))
	}
	sb.WriteString("</agent_identity>")
	if profileBlock := BuildAgentProfileBlock(&agentCopy); profileBlock != "" {
		sb.WriteString("\n\n")
		sb.WriteString(profileBlock)
	}
	return sb.String()
}

// buildConstraintHeartbeat (Defense 1) injects a compact <=600-char reminder of hard constraints
// when context occupancy >= 35% or >= 4 messages have elapsed since the previous heartbeat.
func (o *Orchestrator) buildConstraintHeartbeat(threadID string) string {
	if o.store == nil || threadID == "" {
		return ""
	}
	items := o.listThreadMemoryItems(threadID, true)
	if len(items) == 0 {
		return ""
	}
	var constraints []storage.MemoryItem
	for _, it := range items {
		if it.Slot == "constraint" {
			constraints = append(constraints, it)
		}
	}
	if len(constraints) == 0 {
		return ""
	}

	cfg, _ := o.store.GetThreadMemoryConfig(threadID)
	msgCount := o.threadMessageCount(threadID)
	usedPct := 0.0
	o.mu.Lock()
	if o.threadHealth != nil {
		if h := o.threadHealth[threadID]; h != nil {
			usedPct = h.UsedPercent
		}
	}
	o.mu.Unlock()

	if usedPct < 35 && (msgCount-cfg.LastHeartbeatMsgCount) < 4 {
		return ""
	}

	sort.SliceStable(constraints, func(i, j int) bool {
		if constraints[i].Locked != constraints[j].Locked {
			return constraints[i].Locked
		}
		return constraints[i].UpdatedAt > constraints[j].UpdatedAt
	})

	var sb strings.Builder
	sb.WriteString("<active_constraints_heartbeat>\n")
	sb.WriteString("Hard constraints (NEVER VIOLATE):\n")
	const maxRunes = 600
	closing := "</active_constraints_heartbeat>"
	for _, c := range constraints {
		prefix := "- "
		if c.Locked {
			prefix = "- [LOCKED] "
		}
		line := prefix + truncateRunes(strings.TrimSpace(c.Content), 110) + "\n"
		if utf8.RuneCountInString(sb.String())+utf8.RuneCountInString(line)+utf8.RuneCountInString(closing) > maxRunes {
			break
		}
		sb.WriteString(line)
	}
	sb.WriteString(closing)

	cfg.LastHeartbeatMsgCount = msgCount
	_ = o.store.SaveThreadMemoryConfig(cfg)
	return sb.String()
}

// BuildAntiAmnesiaContext assembles the Golden Handoff Bootstrap context:
// Identity Guard + Capability Primer & L0 Docs + Hard Constraints + User Verbatim Timeline
// + 6-Slot Working Memory Ledger + L2 Hot Window + L3 Live Git + Lazy Hydration Rule.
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

	var items []storage.MemoryItem
	var epochs []storage.SessionEpoch
	var wsRow *storage.WorkspaceRow
	if o.store != nil {
		items, _ = o.store.ListEffectiveMemoryItems(threadID, wsScope, true)
		epochs, _ = o.store.ListSessionEpochs(threadID, 1)
		if wsScope != "" && !storage.IsGeneralWorkspaceID(wsScope) && !strings.HasPrefix(wsScope, "path:") {
			wsRow, _ = o.store.GetWorkspace(wsScope)
		}
		if wsRow == nil && wsPath != "" {
			wsRow, _ = o.store.GetWorkspaceByPath(wsPath)
		}
	}

	var sb strings.Builder

	// 1. Agent Identity Guard
	if idHeader := o.buildAgentIdentityHeader(threadID, agentID); idHeader != "" {
		sb.WriteString(idHeader)
		sb.WriteString("\n\n")
	}

	// 1b. Workspace Isolation & Git Identity Policy Guard (Gate 4)
	if wsRow != nil && (len(wsRow.AllowedRoots) > 0 || strings.TrimSpace(wsRow.GitAuthorEmail) != "" || strings.TrimSpace(wsRow.DefaultEngine) != "") {
		sb.WriteString("<workspace_policy>\n")
		sb.WriteString(fmt.Sprintf("Workspace: %s (%s)\n", wsRow.Name, wsRow.ID))
		if len(wsRow.AllowedRoots) > 0 {
			sb.WriteString("Allowed Roots: " + strings.Join(wsRow.AllowedRoots, ", ") + "\n")
		}
		if strings.TrimSpace(wsRow.GitAuthorEmail) != "" {
			authorName := strings.TrimSpace(wsRow.GitAuthorName)
			if authorName == "" {
				authorName = wsRow.Name
			}
			sb.WriteString(fmt.Sprintf("Required Git Commit Author: %s <%s> (NEVER commit with another workspace's Git account)\n", authorName, strings.TrimSpace(wsRow.GitAuthorEmail)))
		}
		sb.WriteString("</workspace_policy>\n\n")
	}

	// 2. Capability Primer + L0 Shared Project Docs (strictly scoped to current workspace; no ws_shared bleed)
	if primer := o.buildCapabilityPrimer(agentID); primer != "" {
		sb.WriteString(primer)
		sb.WriteString("\n\n")
	}
	if o.store != nil {
		docs, _ := o.store.ListSharedDocs(wsScope, "")
		if len(docs) > 0 {
			sb.WriteString("## L0 Shared Project Documents (readable directly from disk)\n")
			unpinnedCount := 0
			for _, d := range docs {
				docPath := d.MirrorPath
				if docPath == "" {
					docPath = d.SourcePath
				}
				if d.Pinned {
					sb.WriteString(fmt.Sprintf("- [PINNED] %s (source: %s, path: %s)\n", d.Title, d.SourceEngine, docPath))
					if o.harvester != nil {
						if body, err := o.harvester.ReadDocContent(&d); err == nil && strings.TrimSpace(body) != "" {
							sb.WriteString("  ```markdown\n  ")
							sb.WriteString(strings.ReplaceAll(truncateRunes(strings.TrimSpace(body), 1400), "\n", "\n  "))
							sb.WriteString("\n  ```\n")
						}
					}
				} else if unpinnedCount < 6 {
					sb.WriteString(fmt.Sprintf("- %s (source: %s, path: %s) — %s\n", d.Title, d.SourceEngine, docPath, d.Summary))
					unpinnedCount++
				}
			}
			sb.WriteString("\n")
		}
	}

	// Partition items by slot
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

	// 3. Hard Constraints (NEVER VIOLATE)
	if constraints := bySlot["constraint"]; len(constraints) > 0 {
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
			sb.WriteString(fmt.Sprintf("- %s%s\n", tagPrefix, c.Content))
		}
		sb.WriteString("\n")
	}

	// 4. User Verbatim Timeline (Original Requirements & Corrections)
	if timeline := buildUserVerbatimTimeline(msgs, 2800); timeline != "" {
		sb.WriteString("## User Verbatim Timeline (Original Requirements & Corrections)\n")
		sb.WriteString(timeline)
		sb.WriteString("\n\n")
	}

	// 5. Structured Working Memory Ledger (6 Slots — remaining 5 non-constraint slots)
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
	if hasLedger {
		sb.WriteString("## Structured Working Memory Ledger (6 Slots)\n")
		for _, s := range ledgerSlots {
			list := bySlot[s.key]
			if len(list) == 0 {
				continue
			}
			sb.WriteString(fmt.Sprintf("### %s\n", s.title))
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
				sb.WriteString(fmt.Sprintf("- %s%s\n", it.Content, suffix))
			}
		}
		sb.WriteString("\n")
	}

	// 6. L2 Recent Hot Window (last 6 full turns after handoff, or hotWindowTurns=12 before handoff)
	windowSize := hotWindowTurns
	if len(epochs) > 0 {
		windowSize = 6
	}
	if len(msgs) > 0 {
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
			sb.WriteString(fmt.Sprintf("- [%s] [seq %d]: %s\n", who, seq, body))
		}
		sb.WriteString("\n")
	}

	// 7. L3 Live Workspace Git State
	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		gctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		diff, err := workspace.InspectDiff(gctx, wsPath)
		cancel()
		if err == nil && diff != nil && (diff.Branch != "" || len(diff.ChangedFiles) > 0) {
			sb.WriteString("## L3 Live Workspace Git State\n")
			sb.WriteString(fmt.Sprintf("- Workspace: %s (branch: %s)\n", wsPath, diff.Branch))
			if len(diff.ChangedFiles) > 0 {
				limit := len(diff.ChangedFiles)
				if limit > 15 {
					limit = 15
				}
				sb.WriteString("- Modified files: " + strings.Join(diff.ChangedFiles[:limit], ", ") + "\n")
			}
			sb.WriteString("\n")
		}
	}

	// 8. Virtual Memory Lazy Hydration Rule
	sb.WriteString("## Virtual Memory Lazy Hydration Rule\n")
	sb.WriteString(fmt.Sprintf(
		"Working memory holds verified conclusions and `[ref: seq N]` anchors. Never guess missing historical errors or discussions; call `musedesk_read_turn(threadId=%q, seq=N)` or `musedesk_get_working_memory(threadId=%q)` on demand.",
		threadID, threadID,
	))

	return strings.TrimSpace(sb.String())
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

func (o *Orchestrator) hasActiveTurn(threadID, agentID string) bool {
	o.mu.Lock()
	if o.turnCancels != nil && o.turnCancels[threadID] != nil {
		o.mu.Unlock()
		return true
	}
	if o.liveTurns != nil {
		if o.liveTurns[threadID] != nil {
			o.mu.Unlock()
			return true
		}
		if agentID != "" {
			for _, snap := range o.liveTurns {
				if snap != nil && snap.AgentID == agentID {
					o.mu.Unlock()
					return true
				}
			}
		}
	}
	o.mu.Unlock()

	o.queueMu.Lock()
	if o.queues != nil {
		if q := o.queues[threadID]; q != nil && q.running {
			o.queueMu.Unlock()
			return true
		}
	}
	o.queueMu.Unlock()
	return false
}

// PerformContextHandoff (Defense 2) performs a lossless proactive context rotation from
// an external trigger (e.g. manual button / WS RPC). It rejects rotation while an active
// turn is still running so live tool calls are never killed mid-flight, and serializes on
// threadTurnMu so NativeRefs cannot race with a finishing turn.
func (o *Orchestrator) PerformContextHandoff(ctx context.Context, threadID, agentID, reason string) error {
	threadID = strings.TrimSpace(threadID)
	agentID = strings.TrimSpace(agentID)
	if threadID == "" {
		return fmt.Errorf("threadId is required")
	}
	if o.hasActiveTurn(threadID, agentID) {
		return fmt.Errorf("%s", errHandoffActiveTurn)
	}

	turnMu := o.getThreadTurnMutex(threadID)
	turnMu.Lock()
	defer turnMu.Unlock()

	if o.hasActiveTurn(threadID, agentID) {
		return fmt.Errorf("%s", errHandoffActiveTurn)
	}

	return o.performContextHandoffLocked(ctx, threadID, agentID, reason)
}

// performContextHandoffLocked executes lossless context rotation assuming the caller
// already holds threadTurnMu (used by PerformContextHandoff and maybeAutoHandoffAtSafePoint).
func (o *Orchestrator) performContextHandoffLocked(ctx context.Context, threadID, agentID, reason string) error {
	_ = ctx
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return fmt.Errorf("threadId is required")
	}
	if strings.TrimSpace(reason) == "" {
		reason = "manual"
	}

	requestedAgentID := strings.TrimSpace(agentID)
	defAgent, defEngine, wsPath, _ := o.resolveDefaultThreadAgent(threadID)
	if agentID == "" {
		agentID = defAgent
	}

	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil {
		o.mu.Unlock()
		return fmt.Errorf("thread %s not found", threadID)
	}
	threadType := th.Type
	rotateAllGroupMembers := threadType == "group" && requestedAgentID == ""
	engine := defEngine
	if a, exists := o.agents[agentID]; exists && a != nil && a.Engine != "" {
		engine = a.Engine
	}
	if engine == "" {
		engine = protocol.EngineClaude
	}
	o.mu.Unlock()

	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		o.refreshMemoryStaleness(threadID, wsPath)
	}

	var curHealth protocol.ContextHealth
	if !rotateAllGroupMembers && requestedAgentID != "" {
		if ah, ok := o.getAgentHealth(threadID, requestedAgentID); ok {
			curHealth = ah
		} else {
			curHealth = o.buildThreadHealth(threadID)
		}
	} else {
		curHealth = o.buildThreadHealth(threadID)
	}
	beforePercent := curHealth.UsedPercent
	window := curHealth.ContextWindow
	if window <= 0 {
		window = defaultContextWindowTokens
	}

	totalItems, _, counts, items := o.countMemoryStats(threadID)
	fromEpoch := o.currentEpochNum(threadID)
	toEpoch := fromEpoch + 1
	summaryText := summarizeCarriedMemory(items)

	activeAcct := defaultProfileFor(engine)
	if o.accounts != nil {
		activeAcct = o.accounts.activeProfile(engine)
	}
	syncKey := threadSyncKey(threadType, agentID, engine, activeAcct.ID)

	// Evict live session(s) and clear NativeRefs + SyncedCounts so the next turn starts a brand-new native session.
	var prevNativeID string
	o.mu.Lock()
	if curTh, exists := o.threads[threadID]; exists && curTh != nil {
		if rotateAllGroupMembers {
			if curTh.NativeRefs != nil {
				prevNativeID = curTh.NativeRefs[syncKey]
				for k, v := range curTh.NativeRefs {
					if prevNativeID == "" && v != "" {
						prevNativeID = v
					}
					delete(curTh.NativeRefs, k)
				}
			}
			if curTh.SyncedCounts != nil {
				for k := range curTh.SyncedCounts {
					delete(curTh.SyncedCounts, k)
				}
			}
			// Evict every live session and per-member health belonging to this group thread (all members).
			memberSet := map[string]bool{}
			for _, mid := range curTh.Members {
				if mid != "" {
					memberSet[mid] = true
				}
			}
			if curTh.LeadAgentID != "" {
				memberSet[curTh.LeadAgentID] = true
			}
			if agentID != "" {
				memberSet[agentID] = true
			}
			for mid := range memberSet {
				sk := threadID + ":" + mid
				if curSess, ok := o.sessions[sk]; ok {
					if prevNativeID == "" {
						prevNativeID = curSess.sess.NativeID()
					}
					_ = curSess.sess.Close()
					delete(o.sessions, sk)
				}
				if o.needsRescue != nil {
					delete(o.needsRescue, sk)
				}
				if o.agentHealth != nil {
					delete(o.agentHealth, sk)
				}
			}
			prefix := threadID + ":"
			for k, curSess := range o.sessions {
				if strings.HasPrefix(k, prefix) {
					if prevNativeID == "" {
						prevNativeID = curSess.sess.NativeID()
					}
					_ = curSess.sess.Close()
					delete(o.sessions, k)
				}
			}
			for k := range o.needsRescue {
				if strings.HasPrefix(k, prefix) {
					delete(o.needsRescue, k)
				}
			}
			for k := range o.agentHealth {
				if strings.HasPrefix(k, prefix) {
					delete(o.agentHealth, k)
				}
			}
			delete(o.threadHealth, threadID)
		} else {
			if curTh.NativeRefs != nil {
				prevNativeID = curTh.NativeRefs[syncKey]
				if prevNativeID == "" && curTh.Type == "dm" {
					prevNativeID = curTh.NativeRefs[string(engine)]
				}
				delete(curTh.NativeRefs, syncKey)
				if curTh.Type == "dm" && (activeAcct.ID == "" || activeAcct.ID == DefaultAccountID) {
					delete(curTh.NativeRefs, string(engine))
				}
				if curTh.Type == "group" && agentID != "" {
					for k := range curTh.NativeRefs {
						if k == agentID || strings.HasPrefix(k, agentID+":") {
							if prevNativeID == "" {
								prevNativeID = curTh.NativeRefs[k]
							}
							delete(curTh.NativeRefs, k)
						}
					}
				}
			}
			if curTh.SyncedCounts != nil {
				delete(curTh.SyncedCounts, syncKey)
				if curTh.Type == "dm" && (activeAcct.ID == "" || activeAcct.ID == DefaultAccountID) {
					delete(curTh.SyncedCounts, string(engine))
				}
				if curTh.Type == "group" && agentID != "" {
					for k := range curTh.SyncedCounts {
						if k == agentID || strings.HasPrefix(k, agentID+":") {
							delete(curTh.SyncedCounts, k)
						}
					}
				}
			}
			sessKey := threadID + ":" + agentID
			if curSess, ok := o.sessions[sessKey]; ok {
				if prevNativeID == "" {
					prevNativeID = curSess.sess.NativeID()
				}
				_ = curSess.sess.Close()
				delete(o.sessions, sessKey)
			}
			if o.needsRescue != nil {
				delete(o.needsRescue, sessKey)
			}
			if o.agentHealth != nil {
				delete(o.agentHealth, sessKey)
			}
		}
		o.persistThreadLocked(curTh)
	}
	o.mu.Unlock()

	// Estimate post-handoff baseline occupancy from the Golden Handoff Bootstrap payload.
	bootstrap := o.BuildAntiAmnesiaContext(threadID, agentID)
	rawAfterPct := (float64(len(bootstrap)) / 4.0) / float64(window) * 100.0
	afterPercent := round1(clampFloat(rawAfterPct, 5, 15))
	afterTokens := int(float64(window) * afterPercent / 100.0)

	if o.store != nil {
		_, _ = o.store.AppendSessionEpoch(storage.SessionEpoch{
			ThreadID:        threadID,
			AgentID:         agentID,
			Engine:          string(engine),
			EpochNum:        toEpoch,
			NativeSessionID: prevNativeID,
			Reason:          reason,
			ContextPercent:  beforePercent,
			CarriedCount:    totalItems,
			SummaryText:     summaryText,
		})
	}

	// Emit structured HandoffDividerCard message into the thread timeline.
	cardPayload := map[string]any{
		"fromEpoch":     fromEpoch,
		"toEpoch":       toEpoch,
		"beforePercent": math.Round(beforePercent),
		"afterPercent":  math.Round(afterPercent),
		"engine":        string(engine),
		"reason":        reason,
		"carriedCount":  totalItems,
		"counts": map[string]int{
			"constraint":  counts["constraint"],
			"decision":    counts["decision"],
			"dead_end":    counts["dead_end"],
			"working_set": counts["working_set"],
			"fact":        counts["fact"],
			"cursor":      counts["cursor"],
		},
		"summaryText": summaryText,
	}
	cardJSON, _ := json.Marshal(cardPayload)
	dividerText := handoffMarkerPrefix + string(cardJSON)

	o.appendMessage(threadID, MessageRecord{
		From:   "system",
		Engine: engine,
		Text:   dividerText,
		TS:     time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", threadID, agentID, map[string]any{
		"kind":    "system.notice",
		"message": dividerText,
	})

	// Record post-handoff message watermark so subsequent estimation & auto-handoff hysteresis start cleanly.
	if o.store != nil {
		cfg, _ := o.store.GetThreadMemoryConfig(threadID)
		cfg.LastHandoffMsgCount = o.threadMessageCount(threadID)
		_ = o.store.SaveThreadMemoryConfig(cfg)
	}

	o.recordContextUsage(threadID, agentID, engine, afterTokens, window, true)
	o.broadcastMemoryState(threadID)
	return nil
}

func (o *Orchestrator) maybeAutoHandoffAtSafePoint(ctx context.Context, threadID, agentID string) {
	if o.store == nil || threadID == "" {
		return
	}
	cfg, err := o.store.GetThreadMemoryConfig(threadID)
	if err != nil || !cfg.AutoHandoff {
		return
	}
	health, ok := o.getAgentHealth(threadID, agentID)
	if !ok {
		health = o.buildThreadHealth(threadID)
	}
	msgCount := o.threadMessageCount(threadID)
	if health.UsedPercent >= float64(cfg.HardThreshold) && (msgCount-cfg.LastHandoffMsgCount) >= 3 {
		_ = o.performContextHandoffLocked(ctx, threadID, agentID, "auto_safepoint")
	}
}

// handleNativeCompaction (Defense 3) reacts to an engine's native context compaction event:
// arms the next-turn emergency memory rescue injection, increments CompactionRescues,
// and posts a structured [[MUSEDESK_RESCUE]] divider card into the thread.
func (o *Orchestrator) handleNativeCompaction(threadID, agentID string, engine protocol.EngineID) {
	if threadID == "" {
		return
	}
	key := threadID + ":" + agentID
	o.mu.Lock()
	if o.needsRescue == nil {
		o.needsRescue = map[string]bool{}
	}
	o.needsRescue[key] = true
	o.mu.Unlock()

	if o.store != nil {
		cfg, _ := o.store.GetThreadMemoryConfig(threadID)
		cfg.CompactionRescues++
		_ = o.store.SaveThreadMemoryConfig(cfg)
	}

	totalItems, _, counts, items := o.countMemoryStats(threadID)
	epochNum := o.currentEpochNum(threadID)
	summaryText := summarizeCarriedMemory(items)

	payload := map[string]any{
		"toEpoch":      epochNum,
		"engine":       string(engine),
		"reason":       "native_compaction_rescue",
		"carriedCount": totalItems,
		"counts": map[string]int{
			"constraint":  counts["constraint"],
			"decision":    counts["decision"],
			"dead_end":    counts["dead_end"],
			"working_set": counts["working_set"],
			"fact":        counts["fact"],
			"cursor":      counts["cursor"],
		},
		"summaryText": summaryText,
	}
	raw, _ := json.Marshal(payload)
	rescueText := rescueMarkerPrefix + string(raw)

	o.appendMessage(threadID, MessageRecord{
		From:   "system",
		Engine: engine,
		Text:   rescueText,
		TS:     time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", threadID, agentID, map[string]any{
		"kind":    "system.notice",
		"message": rescueText,
	})
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) clearCompactionRescue(threadID, agentID string) {
	o.mu.Lock()
	if o.needsRescue != nil {
		delete(o.needsRescue, threadID+":"+agentID)
	}
	o.mu.Unlock()
}

// consumeCompactionRescuePrefix checks whether native compaction occurred on the previous turn
// and returns a high-priority `<post_compaction_memory_rescue>` prefix containing all locked/explicit
// constraints and the structured 6-slot working memory ledger.
func (o *Orchestrator) consumeCompactionRescuePrefix(threadID, agentID string) string {
	key := threadID + ":" + agentID
	o.mu.Lock()
	armed := o.needsRescue != nil && o.needsRescue[key]
	if armed {
		delete(o.needsRescue, key)
	}
	o.mu.Unlock()
	if !armed {
		return ""
	}

	_, _, wsPath, _ := o.resolveDefaultThreadAgent(threadID)
	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		o.refreshMemoryStaleness(threadID, wsPath)
	}
	var items []storage.MemoryItem
	if o.store != nil {
		items = o.listThreadMemoryItems(threadID, true)
	}

	var sb strings.Builder
	sb.WriteString("<post_compaction_memory_rescue>\n")
	sb.WriteString("Native context compaction was just detected. Re-anchor immediately on these verified working-memory items (NEVER VIOLATE constraints):\n")

	slotOrder := []struct {
		key   string
		label string
	}{
		{"constraint", "Hard Constraints"},
		{"decision", "Decisions"},
		{"dead_end", "Dead Ends"},
		{"working_set", "Working Set"},
		{"fact", "Verified Facts"},
		{"cursor", "Progress Cursor"},
	}
	grouped := map[string][]storage.MemoryItem{}
	for _, it := range items {
		grouped[it.Slot] = append(grouped[it.Slot], it)
	}
	for _, s := range slotOrder {
		list := grouped[s.key]
		if len(list) == 0 {
			continue
		}
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].Locked != list[j].Locked {
				return list[i].Locked
			}
			return list[i].UpdatedAt > list[j].UpdatedAt
		})
		sb.WriteString(fmt.Sprintf("## %s\n", s.label))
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
			sb.WriteString(fmt.Sprintf("- %s%s\n", it.Content, suffix))
		}
	}
	sb.WriteString(fmt.Sprintf("Use `musedesk_read_turn(threadId=%q, seq=N)` or `musedesk_get_working_memory(threadId=%q)` if any earlier detail was compacted away.\n", threadID, threadID))
	sb.WriteString("</post_compaction_memory_rescue>")
	return sb.String()
}

// --- WebSocket RPC handlers for Working Memory ---

func (o *Orchestrator) handleMemoryGet(threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemoryUpsert(threadID, id, slot, content, agentID, filePath string, hasLocked, locked bool) {
	threadID = strings.TrimSpace(threadID)
	slot = strings.TrimSpace(slot)
	content = strings.TrimSpace(content)
	if o.store == nil || threadID == "" || slot == "" || content == "" {
		return
	}
	_, _, wsPath, wsID := o.resolveDefaultThreadAgent(threadID)
	wsID = o.resolveEffectiveScope(wsID, wsPath)

	source := "user_explicit"
	if locked {
		source = "user_locked"
	}

	fileHash := ""
	if strings.TrimSpace(filePath) != "" {
		fullPath := strings.TrimSpace(filePath)
		if !filepath.IsAbs(fullPath) && wsPath != "" {
			fullPath = filepath.Join(wsPath, fullPath)
		}
		fileHash = computeFileHash12(fullPath)
	}

	targetThreadID := threadID
	// Preserve existing lock state and verify thread/workspace ownership when updating an existing item.
	if id != "" {
		authTID, existing, ok := o.resolveAuthorizedMemoryTarget(threadID, id)
		if existing != nil && !ok {
			return
		}
		if ok && authTID != "" {
			targetThreadID = authTID
		}
		if existing != nil && !hasLocked {
			locked = existing.Locked
			if locked {
				source = "user_locked"
			}
		}
	}

	_, _ = o.store.UpsertMemoryItem(storage.MemoryItem{
		ID:          id,
		ThreadID:    targetThreadID,
		WorkspaceID: wsID,
		AgentID:     strings.TrimSpace(agentID),
		Slot:        slot,
		Content:     content,
		Source:      source,
		Locked:      locked,
		FilePath:    strings.TrimSpace(filePath),
		FileHash:    fileHash,
	})
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemoryDelete(threadID, id string) {
	threadID = strings.TrimSpace(threadID)
	id = strings.TrimSpace(id)
	if o.store == nil || threadID == "" || id == "" {
		return
	}
	if targetTID, _, ok := o.resolveAuthorizedMemoryTarget(threadID, id); ok {
		_ = o.store.DeleteMemoryItem(targetTID, id)
	}
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemorySetStatus(threadID, id, status string) {
	threadID = strings.TrimSpace(threadID)
	id = strings.TrimSpace(id)
	if o.store == nil || threadID == "" || id == "" {
		return
	}
	if targetTID, _, ok := o.resolveAuthorizedMemoryTarget(threadID, id); ok {
		_ = o.store.SetMemoryItemStatus(targetTID, id, status)
	}
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemoryToggleLock(threadID, id string, locked bool) {
	threadID = strings.TrimSpace(threadID)
	id = strings.TrimSpace(id)
	if o.store == nil || threadID == "" || id == "" {
		return
	}
	// Update both locked bit and source label (`user_locked` when locked; `user_explicit` when unlocked from `user_locked`).
	_, target, ok := o.resolveAuthorizedMemoryTarget(threadID, id)
	if !ok || target == nil {
		return
	}
	target.Locked = locked
	if locked {
		target.Source = "user_locked"
	} else if target.Source == "user_locked" {
		target.Source = "user_explicit"
	}
	_, _ = o.store.UpsertMemoryItem(*target)
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemoryHandoff(ctx context.Context, threadID, agentID, reason string) {
	threadID = strings.TrimSpace(threadID)
	err := o.PerformContextHandoff(ctx, threadID, strings.TrimSpace(agentID), strings.TrimSpace(reason))
	var items []storage.MemoryItem
	var epochs []storage.SessionEpoch
	if o.store != nil && threadID != "" {
		items = o.listThreadMemoryItems(threadID, false)
		epochs, _ = o.store.ListSessionEpochs(threadID, 50)
	}
	if items == nil {
		items = []storage.MemoryItem{}
	}
	if epochs == nil {
		epochs = []storage.SessionEpoch{}
	}
	health := o.buildThreadHealth(threadID)
	o.sendEnv("memory.handoff.result", threadID, health.AgentID, map[string]any{
		"ok":       err == nil,
		"threadId": threadID,
		"error":    errString(err),
		"state": map[string]any{
			"threadId": threadID,
			"items":    items,
			"epochs":   epochs,
			"health":   health,
		},
	})
}

func (o *Orchestrator) handleMemorySetAutoHandoff(threadID string, enabled bool) {
	threadID = strings.TrimSpace(threadID)
	if o.store == nil || threadID == "" {
		return
	}
	cfg, _ := o.store.GetThreadMemoryConfig(threadID)
	cfg.AutoHandoff = enabled
	_ = o.store.SaveThreadMemoryConfig(cfg)
	o.broadcastMemoryState(threadID)
}
