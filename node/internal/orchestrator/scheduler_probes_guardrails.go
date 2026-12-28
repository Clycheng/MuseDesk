package orchestrator

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	// Guardrail #2: Pending draft proposal ceiling & daily autonomous wake ceiling per workspace (UTC day).
	MaxPendingDraftsForAutoWake   = 5
	MaxDailyAutoWakesPerWorkspace = 6

	// Guardrail #3: Maximum group relay hops/turns allowed on a single probe-triggered wake.
	MaxProbeRelayHops = 2

	// Guardrail #4: TTL and capacity bounds for AI self-write fingerprint immunity.
	SelfWriteTTL            = 15 * time.Minute
	maxSelfWriteEntries     = 1024
	maxSelfWriteHashBytes   = 4 << 20 // 4 MiB
	maxGuardrailRegistryLen = 64
)

type selfWriteEntry struct {
	sig        string
	sha256Hex  string
	recordedAt time.Time
}

// selfWriteTracker tracks recent AI/agent-written file fingerprints so probe scans
// never self-trigger an infinite autonomous loop.
type selfWriteTracker struct {
	mu      sync.Mutex
	ttl     time.Duration
	nowFn   func() time.Time
	entries map[string]selfWriteEntry
}

func newSelfWriteTracker(ttl time.Duration, nowFn func() time.Time) *selfWriteTracker {
	if ttl <= 0 {
		ttl = SelfWriteTTL
	}
	if nowFn == nil {
		nowFn = time.Now
	}
	return &selfWriteTracker{ttl: ttl, nowFn: nowFn, entries: make(map[string]selfWriteEntry)}
}

func (t *selfWriteTracker) setNowFn(fn func() time.Time) {
	if t == nil {
		return
	}
	t.mu.Lock()
	if fn == nil {
		t.nowFn = time.Now
	} else {
		t.nowFn = fn
	}
	t.mu.Unlock()
}

func (t *selfWriteTracker) now() time.Time {
	if t == nil || t.nowFn == nil {
		return time.Now()
	}
	return t.nowFn()
}

// RecordSelfWrite captures the current file stat signature and bounded SHA-256 for path.
func (t *selfWriteTracker) RecordSelfWrite(path string) {
	if t == nil || strings.TrimSpace(path) == "" {
		return
	}
	canon := canonicalProbePath(path)
	if canon == "" {
		return
	}
	info, err := os.Stat(canon)
	if err != nil || info.IsDir() {
		return
	}
	sig := fileStatSignature(info)
	hashHex := computeBoundedFileSHA256(canon, info.Size())

	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	t.pruneLocked(now)
	if len(t.entries) >= maxSelfWriteEntries {
		t.evictOldestLocked()
	}
	t.entries[canon] = selfWriteEntry{sig: sig, sha256Hex: hashHex, recordedAt: now}
}

// IsSelfWrite reports whether path (and signature, if provided) matches a non-expired AI self-write.
func (t *selfWriteTracker) IsSelfWrite(path string, sig string) bool {
	if t == nil || strings.TrimSpace(path) == "" {
		return false
	}
	canon := canonicalProbePath(path)
	if canon == "" {
		return false
	}
	t.mu.Lock()
	entry, ok := t.entries[canon]
	if !ok {
		t.mu.Unlock()
		return false
	}
	if t.now().Sub(entry.recordedAt) > t.ttl {
		delete(t.entries, canon)
		t.mu.Unlock()
		return false
	}
	t.mu.Unlock()

	if sig != "" {
		return entry.sig == sig || (entry.sha256Hex != "" && entry.sha256Hex == sig)
	}
	info, err := os.Stat(canon)
	if err != nil || info.IsDir() {
		return false
	}
	if entry.sig == fileStatSignature(info) {
		return true
	}
	return entry.sha256Hex != "" && computeBoundedFileSHA256(canon, info.Size()) == entry.sha256Hex
}

func (t *selfWriteTracker) pruneLocked(now time.Time) {
	for k, v := range t.entries {
		if now.Sub(v.recordedAt) > t.ttl {
			delete(t.entries, k)
		}
	}
}

func (t *selfWriteTracker) evictOldestLocked() {
	var oldestKey string
	var oldestTime time.Time
	for k, v := range t.entries {
		if oldestKey == "" || v.recordedAt.Before(oldestTime) {
			oldestKey = k
			oldestTime = v.recordedAt
		}
	}
	if oldestKey != "" {
		delete(t.entries, oldestKey)
	}
}

type probeGuardrailState struct {
	mu         sync.Mutex
	selfWrites *selfWriteTracker
	nowFn      func() time.Time
	lastUsedAt time.Time
}

var (
	probeGuardrailRegMu sync.Mutex
	probeGuardrailReg   = make(map[string]*probeGuardrailState)
)

func (o *Orchestrator) probeGuardrailKey() string {
	if o == nil {
		return ""
	}
	if d := strings.TrimSpace(o.dataDir); d != "" {
		return canonicalProbePath(d)
	}
	return "host:" + strings.TrimSpace(o.hostID)
}

func (o *Orchestrator) probeGuardrails() *probeGuardrailState {
	key := o.probeGuardrailKey()
	probeGuardrailRegMu.Lock()
	defer probeGuardrailRegMu.Unlock()
	if st, ok := probeGuardrailReg[key]; ok && st != nil {
		st.lastUsedAt = time.Now()
		return st
	}
	if len(probeGuardrailReg) >= maxGuardrailRegistryLen {
		var oldestKey string
		var oldestAt time.Time
		for k, v := range probeGuardrailReg {
			if oldestKey == "" || v.lastUsedAt.Before(oldestAt) {
				oldestKey = k
				oldestAt = v.lastUsedAt
			}
		}
		if oldestKey != "" {
			delete(probeGuardrailReg, oldestKey)
		}
	}
	st := &probeGuardrailState{
		selfWrites: newSelfWriteTracker(SelfWriteTTL, time.Now),
		nowFn:      time.Now,
		lastUsedAt: time.Now(),
	}
	probeGuardrailReg[key] = st
	return st
}

func (o *Orchestrator) probeNow() time.Time {
	st := o.probeGuardrails()
	st.mu.Lock()
	fn := st.nowFn
	st.mu.Unlock()
	if fn == nil {
		return time.Now()
	}
	return fn()
}

func (o *Orchestrator) setProbeNowFn(fn func() time.Time) {
	st := o.probeGuardrails()
	if fn == nil {
		fn = time.Now
	}
	st.mu.Lock()
	st.nowFn = fn
	st.mu.Unlock()
	st.selfWrites.setNowFn(fn)
}

// RecordSelfWrite marks a file path written by an AI agent so workspace_file_changed probes ignore it.
func (o *Orchestrator) RecordSelfWrite(path string) {
	o.probeGuardrails().selfWrites.RecordSelfWrite(path)
}

// IsSelfWrite reports whether path (and optional stat/hash signature) matches a recent AI self-write.
func (o *Orchestrator) IsSelfWrite(path, sig string) bool {
	return o.probeGuardrails().selfWrites.IsSelfWrite(path, sig)
}

// resolveSafeProbeSubDir enforces both lexical and symlink-resolved containment inside rootDir (fail-closed).
func resolveSafeProbeSubDir(rootDir, subPath string) (string, bool) {
	canonRoot := canonicalProbePath(rootDir)
	if canonRoot == "" {
		return "", false
	}
	sub := strings.TrimSpace(subPath)
	if sub == "" {
		return canonRoot, true
	}
	if filepath.IsAbs(sub) {
		return "", false
	}
	cand := filepath.Clean(filepath.Join(canonRoot, sub))
	if !config.IsWithinRootCrossPlatform(cand, canonRoot) {
		return "", false
	}
	canonTarget := canonicalProbePath(cand)
	if canonTarget == "" || !config.IsWithinRootCrossPlatform(canonTarget, canonRoot) {
		return "", false
	}
	return canonTarget, true
}

// recordSelfWriteFromToolEvent extracts workspace-bounded material file paths from side-effect tool summaries.
func (o *Orchestrator) recordSelfWriteFromToolEvent(wsPath, toolName, summary string) {
	canonRoot := canonicalProbePath(wsPath)
	if canonRoot == "" {
		return
	}
	combined := strings.TrimSpace(summary) + " " + strings.TrimSpace(toolName)
	for _, rawTok := range strings.Fields(combined) {
		tok := strings.Trim(rawTok, "\"'`()[]{}<>,;:!?，。：；！？")
		if idx := strings.Index(tok, "="); idx > 0 && idx < len(tok)-1 {
			tok = strings.Trim(tok[idx+1:], "\"'`")
		}
		ext := strings.ToLower(filepath.Ext(tok))
		if !defaultWorkspaceMaterialExts[ext] {
			continue
		}
		cand := tok
		if !filepath.IsAbs(cand) {
			cand = filepath.Join(canonRoot, cand)
		}
		canonPath := canonicalProbePath(cand)
		if canonPath == "" || !config.IsWithinRootCrossPlatform(canonPath, canonRoot) {
			continue
		}
		if info, err := os.Stat(canonPath); err == nil && !info.IsDir() {
			o.RecordSelfWrite(canonPath)
		}
	}
}

func canonicalProbePath(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	abs, err := filepath.Abs(trimmed)
	if err != nil {
		abs = filepath.Clean(trimmed)
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil && resolved != "" {
		return resolved
	}
	if resolvedDir, err := filepath.EvalSymlinks(filepath.Dir(abs)); err == nil && resolvedDir != "" {
		return filepath.Join(resolvedDir, filepath.Base(abs))
	}
	return filepath.Clean(abs)
}

func fileStatSignature(info fs.FileInfo) string {
	return fmt.Sprintf("%d:%d", info.Size(), info.ModTime().UnixNano())
}

func computeBoundedFileSHA256(path string, size int64) string {
	if size < 0 || size > maxSelfWriteHashBytes {
		return ""
	}
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer func() { _ = f.Close() }()
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(f, maxSelfWriteHashBytes+1)); err != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

// checkAndConsumeProbeWakeGuardrails enforces Guardrail #2 (pending drafts cap + daily UTC wake cap + user_stopped latch).
func (o *Orchestrator) checkAndConsumeProbeWakeGuardrails(job storage.ScheduleRow, wsScope string, now time.Time) (bool, string) {
	if o.isTargetThreadUserStopped(job.ThreadID) {
		return false, "user_stopped"
	}
	if o.store == nil {
		return true, ""
	}
	pending, err := o.store.CountPendingDraftPlans(wsScope)
	if err != nil {
		slog.Warn("probe guardrail: count pending drafts failed (fail-closed)", "scheduleId", job.ID, "workspaceId", wsScope, "err", err)
		return false, "guardrail_store_error"
	} else if pending >= MaxPendingDraftsForAutoWake {
		return false, "pending_drafts_cap"
	}
	utcDay := now.UTC().Format("2006-01-02")
	allowed, _, err := o.store.TryConsumeProbeDailyWake(wsScope, utcDay, MaxDailyAutoWakesPerWorkspace, now.UnixMilli())
	if err != nil {
		slog.Warn("probe guardrail: daily wake cap check failed (fail-closed)", "scheduleId", job.ID, "workspaceId", wsScope, "err", err)
		return false, "guardrail_store_error"
	}
	if !allowed {
		return false, "daily_wake_cap"
	}
	return true, ""
}

// dispatchProbeChain executes a probe-triggered turn chain strictly under ReadOnlyOverride=true
// and caps group relay hops/turns to <= MaxProbeRelayHops (2) across all thread modes.
func (o *Orchestrator) dispatchProbeChain(ctx context.Context, threadID, prompt string, recipients []string, meta a2aTurnMeta) {
	queue := make([]relayStep, 0, len(recipients))
	for _, aid := range recipients {
		queue = append(queue, relayStep{
			prompt:       prompt,
			agentID:      aid,
			hop:          0,
			chainMinPerm: protocol.PermissionReadOnly,
		})
	}
	executedTurns := 0
	for len(queue) > 0 {
		if ctx.Err() != nil || o.isTargetThreadUserStopped(threadID) {
			return
		}
		if executedTurns >= MaxProbeRelayHops {
			slog.Info("probe relay hop cap reached; halting further relays",
				"threadId", threadID, "maxHops", MaxProbeRelayHops, "droppedSteps", len(queue))
			return
		}
		step := queue[0]
		queue = queue[1:]
		if step.hop >= MaxProbeRelayHops {
			continue
		}
		if st, cooling := o.checkAgentQuotaCooldown(step.agentID); cooling {
			o.emitQuotaBlockedNotice(threadID, step.agentID, st.Engine, st)
			return
		}
		stepMeta := meta
		stepMeta.GroupRelayHop = step.hop
		stepMeta.ReadOnlyOverride = true
		stepMeta.ChainMinPerm = protocol.PermissionReadOnly
		stepMeta.SkipRunRecord = true

		replyText := o.runAgentTurnWithMeta(ctx, threadID, step.agentID, step.prompt, nil, nil, stepMeta)
		if replyText == "" || ctx.Err() != nil {
			continue
		}
		executedTurns++
		if hasCompletionMarker(replyText) {
			return
		}
		if endSig := parseTurnEndSignal(replyText); endSig == "done" || endSig == "await_user" {
			return
		}
		if executedTurns >= MaxProbeRelayHops {
			return
		}
		nextMembers, senderName := o.resolveProbeNextGroupMembers(threadID, step.agentID, replyText)
		for _, mid := range nextMembers {
			queue = enqueueOrMergeRelayStepWithPerm(queue, mid, senderName, replyText, step.hop+1, protocol.PermissionReadOnly)
		}
	}
}

func (o *Orchestrator) resolveProbeNextGroupMembers(threadID, senderID, replyText string) ([]string, string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	senderName := senderID
	if a, ok := o.agents[senderID]; ok && a != nil && strings.TrimSpace(a.Name) != "" {
		senderName = strings.TrimSpace(a.Name)
	}
	curTh := o.threads[threadID]
	if curTh == nil || curTh.Type != "group" {
		return nil, senderName
	}
	return extractMentionedGroupMembers(replyText, senderID, curTh.Members, o.agents), senderName
}
