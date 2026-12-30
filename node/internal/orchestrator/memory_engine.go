package orchestrator

import (
	"crypto/sha256"
	"encoding/hex"
	"math"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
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
