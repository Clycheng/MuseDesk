package orchestrator

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	DefaultQuotaCooldown = 10 * time.Minute
	minQuotaCooldown     = 1 * time.Minute
	maxQuotaCooldown     = 2 * time.Hour
)

var (
	quotaResetHMSRe = regexp.MustCompile(`(?i)(?:resets?\s+in|try\s+again\s+in|retry\s+after)\s*(?:(\d+)\s*h(?:ours?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?\s*(?:(\d+)\s*s(?:ec(?:ond)?s?)?)?`)
	quota429Re      = regexp.MustCompile(`(?i)(?:status|http|code|error|rpc)\s*[:=]?\s*429\b|\b429\s+too\s+many\s+requests\b`)
)

// QuotaCooldownState captures an active engine-pool cooldown triggered by quota/429 errors.
type QuotaCooldownState struct {
	Engine    protocol.EngineID `json:"engine"`
	AccountID string            `json:"accountId"`
	Status    string            `json:"status"` // "cooling_down"
	Reason    string            `json:"reason"`
	TrippedAt time.Time         `json:"trippedAt"`
	Until     time.Time         `json:"until"`
}

// QuotaCircuitBreaker coordinates engine-pool quota cooldowns across all orchestrator threads
// so sibling agents stop hammering an exhausted engine account.
type QuotaCircuitBreaker struct {
	mu      sync.Mutex
	entries map[string]QuotaCooldownState
	nowFunc func() time.Time
}

func NewQuotaCircuitBreaker() *QuotaCircuitBreaker {
	return &QuotaCircuitBreaker{
		entries: map[string]QuotaCooldownState{},
		nowFunc: time.Now,
	}
}

func quotaPoolKey(engineID protocol.EngineID, accountID string) string {
	acct := strings.TrimSpace(accountID)
	if acct == "" {
		acct = DefaultAccountID
	}
	return string(engineID) + ":" + acct
}

func (b *QuotaCircuitBreaker) now() time.Time {
	if b != nil && b.nowFunc != nil {
		return b.nowFunc()
	}
	return time.Now()
}

// DetectQuotaError inspects an error or assistant text for upstream quota / 429 exhaustion signals
// and returns (true, suggestedCooldown).
func DetectQuotaError(text string) (bool, time.Duration) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return false, 0
	}
	low := strings.ToLower(trimmed)
	matched := strings.Contains(low, "individual quota reached") ||
		strings.Contains(low, "quota exceeded") ||
		strings.Contains(low, "quota_exceeded") ||
		strings.Contains(low, "insufficient_quota") ||
		strings.Contains(low, "usage limit reached") ||
		strings.Contains(low, "rate limit exceeded") ||
		strings.Contains(low, "resource_exhausted") ||
		strings.Contains(low, "too many requests") ||
		quota429Re.MatchString(low)
	if !matched {
		return false, 0
	}
	return true, parseQuotaResetDuration(trimmed)
}

var replyQuotaErrorPrefixes = []string{
	"⚠",
	"⚠️",
	"error:",
	"error ",
	"[error]",
	"api error",
	"rpc ",
	"http ",
	"status 429",
	"status: 429",
	"429 ",
	"individual quota reached",
	"quota exceeded",
	"quota_exceeded",
	"insufficient_quota",
	"usage limit reached",
	"rate limit exceeded",
	"resource_exhausted",
	"too many requests",
}

// DetectQuotaErrorFromReply guards against false-positive circuit trips when an agent discusses
// HTTP 429 or quota handling in a normal completed reply. When failedTurn is true, full error
// detection applies. When failedTurn is false, only short standalone provider error responses
// without tool progress or markdown prose framing are treated as quota exhaustion.
func DetectQuotaErrorFromReply(reply string, failedTurn, sawToolProgress bool) (bool, time.Duration) {
	trimmed := strings.TrimSpace(reply)
	if trimmed == "" {
		return false, 0
	}
	if failedTurn {
		return DetectQuotaError(trimmed)
	}
	if sawToolProgress {
		return false, 0
	}
	if utf8.RuneCountInString(trimmed) > 320 || strings.Count(trimmed, "\n") > 4 {
		return false, 0
	}
	for _, proseMarker := range []string{"```", "`", "## ", "### ", "【"} {
		if strings.Contains(trimmed, proseMarker) {
			return false, 0
		}
	}
	low := strings.ToLower(trimmed)
	hasErrorPrefix := false
	for _, p := range replyQuotaErrorPrefixes {
		if strings.HasPrefix(low, p) {
			hasErrorPrefix = true
			break
		}
	}
	if !hasErrorPrefix {
		return false, 0
	}
	return DetectQuotaError(trimmed)
}

func parseQuotaResetDuration(text string) time.Duration {
	m := quotaResetHMSRe.FindStringSubmatch(text)
	if len(m) == 4 && (m[1] != "" || m[2] != "" || m[3] != "") {
		var d time.Duration
		if m[1] != "" {
			if h, err := strconv.Atoi(m[1]); err == nil && h > 0 {
				d += time.Duration(h) * time.Hour
			}
		}
		if m[2] != "" {
			if mins, err := strconv.Atoi(m[2]); err == nil && mins > 0 {
				d += time.Duration(mins) * time.Minute
			}
		}
		if m[3] != "" {
			if secs, err := strconv.Atoi(m[3]); err == nil && secs > 0 {
				d += time.Duration(secs) * time.Second
			}
		}
		if d > 0 {
			if d < minQuotaCooldown {
				return minQuotaCooldown
			}
			if d > maxQuotaCooldown {
				return maxQuotaCooldown
			}
			return d
		}
	}
	return DefaultQuotaCooldown
}

// Trip places (engineID, accountID) into cooling_down until now + cooldown.
func (b *QuotaCircuitBreaker) Trip(engineID protocol.EngineID, accountID, reason string, cooldown time.Duration) QuotaCooldownState {
	if b == nil {
		return QuotaCooldownState{}
	}
	if cooldown <= 0 {
		cooldown = DefaultQuotaCooldown
	}
	now := b.now()
	st := QuotaCooldownState{
		Engine:    engineID,
		AccountID: strings.TrimSpace(accountID),
		Status:    "cooling_down",
		Reason:    truncateRunes(strings.TrimSpace(reason), 180),
		TrippedAt: now,
		Until:     now.Add(cooldown),
	}
	if st.AccountID == "" {
		st.AccountID = DefaultAccountID
	}
	key := quotaPoolKey(engineID, st.AccountID)
	b.mu.Lock()
	if b.entries == nil {
		b.entries = map[string]QuotaCooldownState{}
	}
	if prev, ok := b.entries[key]; ok && prev.Until.After(st.Until) {
		st.Until = prev.Until
	}
	b.entries[key] = st
	b.mu.Unlock()
	return st
}

// Check returns (state, true) when the given engine/account pool is currently cooling down.
func (b *QuotaCircuitBreaker) Check(engineID protocol.EngineID, accountID string) (QuotaCooldownState, bool) {
	if b == nil {
		return QuotaCooldownState{}, false
	}
	key := quotaPoolKey(engineID, accountID)
	now := b.now()
	b.mu.Lock()
	defer b.mu.Unlock()
	st, ok := b.entries[key]
	if !ok {
		return QuotaCooldownState{}, false
	}
	if !now.Before(st.Until) {
		delete(b.entries, key)
		return QuotaCooldownState{}, false
	}
	return st, true
}

// Reset clears any active cooldown for (engineID, accountID).
func (b *QuotaCircuitBreaker) Reset(engineID protocol.EngineID, accountID string) {
	if b == nil {
		return
	}
	b.mu.Lock()
	delete(b.entries, quotaPoolKey(engineID, accountID))
	b.mu.Unlock()
}

// Snapshot returns all currently active cooldown states.
func (b *QuotaCircuitBreaker) Snapshot() []QuotaCooldownState {
	if b == nil {
		return nil
	}
	now := b.now()
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []QuotaCooldownState
	for k, st := range b.entries {
		if !now.Before(st.Until) {
			delete(b.entries, k)
			continue
		}
		out = append(out, st)
	}
	return out
}

func (o *Orchestrator) getQuotaBreaker() *QuotaCircuitBreaker {
	o.auto.runtimeMu.Lock()
	defer o.auto.runtimeMu.Unlock()
	if o.auto.quotaBreaker == nil {
		o.auto.quotaBreaker = NewQuotaCircuitBreaker()
	}
	return o.auto.quotaBreaker
}

func formatCooldownRemainingCN(rem time.Duration) string {
	if rem < time.Second {
		return "片刻"
	}
	mins := int(rem / time.Minute)
	secs := int((rem % time.Minute) / time.Second)
	if mins >= 60 {
		hrs := mins / 60
		mins = mins % 60
		if mins > 0 {
			return fmt.Sprintf("约 %d 小时 %d 分钟", hrs, mins)
		}
		return fmt.Sprintf("约 %d 小时", hrs)
	}
	if mins > 0 {
		return fmt.Sprintf("约 %d 分 %d 秒", mins, secs)
	}
	return fmt.Sprintf("约 %d 秒", secs)
}

func formatQuotaCooldownNotice(st QuotaCooldownState, now time.Time) string {
	rem := st.Until.Sub(now)
	return fmt.Sprintf(
		"⚠️ %s 当前已触达额度上限，已自动进入冷却熔断（预计 %s 后恢复，预计时间 %s），已暂停同引擎其余任务排队撞墙。可切换其他可用引擎或待额度恢复后继续。",
		engineDisplayCN(string(st.Engine)),
		formatCooldownRemainingCN(rem),
		st.Until.Format("15:04"),
	)
}

func (o *Orchestrator) tripEngineQuotaBreaker(threadID, agentID string, engineID protocol.EngineID, accountID, rawMsg string) (QuotaCooldownState, bool) {
	matched, cooldown := DetectQuotaError(rawMsg)
	if !matched {
		return QuotaCooldownState{}, false
	}
	qb := o.getQuotaBreaker()
	st := qb.Trip(engineID, accountID, rawMsg, cooldown)
	now := qb.now()
	notice := formatQuotaCooldownNotice(st, now)
	o.sendEnv("engine.quota.cooldown", threadID, agentID, map[string]any{
		"engine":       string(st.Engine),
		"accountId":    st.AccountID,
		"status":       st.Status,
		"reason":       st.Reason,
		"resetsAt":     st.Until.UnixMilli(),
		"remainingSec": int(st.Until.Sub(now).Seconds()),
		"message":      notice,
	})
	return st, true
}

func (o *Orchestrator) checkEngineQuotaCooldown(engineID protocol.EngineID, accountID string) (QuotaCooldownState, bool) {
	return o.getQuotaBreaker().Check(engineID, accountID)
}

func (o *Orchestrator) checkAgentQuotaCooldown(agentID string) (QuotaCooldownState, bool) {
	o.mu.Lock()
	ag := o.agents[agentID]
	var engineID protocol.EngineID
	if ag != nil {
		engineID = ag.Engine
	}
	o.mu.Unlock()
	if engineID == "" {
		return QuotaCooldownState{}, false
	}
	acctID := DefaultAccountID
	if o.accounts != nil && protocol.IsBuiltinEngineID(engineID) {
		acctID = o.accounts.activeProfile(engineID).ID
	}
	return o.checkEngineQuotaCooldown(engineID, acctID)
}

func (o *Orchestrator) emitQuotaBlockedNotice(threadID, agentID string, engineID protocol.EngineID, st QuotaCooldownState) {
	now := o.getQuotaBreaker().now()
	notice := formatQuotaCooldownNotice(st, now)
	o.recordWorkflowTurnError(threadID, notice)
	o.appendMessage(threadID, MessageRecord{
		From:   "system",
		Engine: engineID,
		Text:   notice,
		TS:     now.UnixMilli(),
	})
	o.sendEnv("agent.event", threadID, agentID, map[string]any{
		"kind":    "error",
		"code":    "quota_circuit_open",
		"message": notice,
	})
	o.sendEnv("agent.event", threadID, agentID, map[string]any{
		"kind":   "turn.completed",
		"status": "failed",
	})
}
