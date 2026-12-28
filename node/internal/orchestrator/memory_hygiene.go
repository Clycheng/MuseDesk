package orchestrator

import (
	"context"
	"crypto/sha256"
	"math"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	maxL0PinnedDocs              = 3
	maxL0PinnedDocRunes          = 800
	maxInjectedConstraints       = 8
	autoHandoffMinUsedPercent    = 85.0
	autoHandoffMinCompletedTurns = 8
	autoHandoffMinCooldown       = 20 * time.Minute
)

func isBlockedMemoryPromptText(trimmed string) bool {
	if trimmed == "" {
		return true
	}
	for _, p := range []string{handoffMarkerPrefix, rescueMarkerPrefix, "[定时任务：", "[定时任务:", "<musedesk_relayed_message>", "【身份声明", "来自「"} {
		if strings.HasPrefix(trimmed, p) {
			return true
		}
	}
	return false
}

func dedupeAndFilterConstraints(raw []storage.MemoryItem, maxItems int) []storage.MemoryItem {
	seen := make(map[[32]byte]bool, len(raw))
	out := make([]storage.MemoryItem, 0, maxItems)
	for _, c := range raw {
		src := strings.ToLower(strings.TrimSpace(c.Source))
		if src == "system" || src == "relay" || src == "schedule" || isBlockedMemoryPromptText(strings.TrimSpace(c.Content)) {
			continue
		}
		norm := strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(c.Content)), " "))
		if norm == "" {
			continue
		}
		h := sha256.Sum256([]byte(norm))
		if seen[h] {
			continue
		}
		seen[h] = true
		out = append(out, c)
		if maxItems > 0 && len(out) >= maxItems {
			break
		}
	}
	return out
}

func (o *Orchestrator) completedTurnsSince(threadID string, sinceMsgCount int) int {
	o.mu.Lock()
	defer o.mu.Unlock()
	th := o.threads[threadID]
	if th == nil {
		return 0
	}
	start := sinceMsgCount
	if start < 0 {
		start = 0
	}
	// Skip the synthetic initial DM welcome greeting at index 0 (same watermark convention as ClearThread).
	if start == 0 && th.Type == "dm" && len(th.Messages) > 0 && th.Messages[0].From == th.AgentID {
		start = 1
	}
	if start >= len(th.Messages) {
		return 0
	}
	turns := 0
	for _, m := range th.Messages[start:] {
		if m.From != "" && m.From != "user" && m.From != "system" && m.From != "relay" && m.Engine != "" && strings.TrimSpace(m.Text) != "" {
			turns++
		}
	}
	return turns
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
	if health.Estimated {
		return
	}
	threshold := math.Max(float64(cfg.HardThreshold), autoHandoffMinUsedPercent)
	if health.UsedPercent < threshold {
		return
	}
	if o.completedTurnsSince(threadID, cfg.LastHandoffMsgCount) < autoHandoffMinCompletedTurns {
		return
	}
	lastAt := cfg.LastHandoffAt
	if lastAt == 0 {
		if epochs, eerr := o.store.ListSessionEpochs(threadID, 1); eerr == nil && len(epochs) > 0 {
			lastAt = epochs[0].CreatedAt
		}
	}
	if lastAt > 0 && time.Since(time.UnixMilli(lastAt)) < autoHandoffMinCooldown {
		return
	}
	_ = o.performContextHandoffLocked(ctx, threadID, agentID, "auto_safepoint")
}
