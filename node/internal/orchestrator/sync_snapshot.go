package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	// hostStateSoftBudgetBytes keeps thread snapshots well below the 16 MiB
	// WebSocket frame limit enforced by the relay hub (leaving headroom for
	// agents, skills, workspaces, docs, activeTurns, and envelope overhead).
	hostStateSoftBudgetBytes        = 8 << 20  // 8 MiB soft budget for threads
	hostStateHardBudgetBytes        = 10 << 20 // 10 MiB hard budget for entire host.state body
	defaultSyncMaxMessagesPerThread = 200
	minSyncMessagesPerThread        = 20
	recentFullStepsMessages         = 20
	maxSingleStepBytes              = 64 << 10 // 64 KiB
	maxSyncMessageTextBytes         = 64 << 10 // 64 KiB fallback cap
	minSyncMessageTextBytes         = 4 << 10  // 4 KiB extreme fallback cap
	maxSyncDocsOnTightBudget        = 50
	maxActiveTurnTextOnTightBudget  = 4 << 10 // 4 KiB
	defaultHostSyncMinInterval      = 500 * time.Millisecond
	defaultEmergencyLightSyncTTL    = 2 * time.Minute
	syncTruncatedSuffix             = "\n…[truncated for sync]"
)

type hostSyncState struct {
	mu               sync.Mutex
	minInterval      time.Duration
	minIntervalSet   bool
	lastSentAt       time.Time
	pendingTimer     *time.Timer
	pendingPagedHist bool
	lastClientPaged  bool
	emergencyUntil   time.Time
	emergencyReason  string
	emergencyTTL     time.Duration
}

type hostStateCompactStats struct {
	TrimmedThreads  int
	DroppedMessages int
	StrippedSteps   int
	TruncatedTexts  int
	FinalBytes      int
}

type hostStateBodyBudgetStats struct {
	InitialBytes         int
	FinalBytes           int
	TrimmedDocs          bool
	TrimmedActiveTurns   bool
	ForcedThreadCap      int // -1 if unchanged, else 5, 1, or 0
	ForcedEmergencyLight bool
}

// SetSyncMinInterval overrides the host.sync coalesce interval (used in tests).
func (o *Orchestrator) SetSyncMinInterval(d time.Duration) {
	o.hostSync.mu.Lock()
	o.hostSync.minInterval = d
	o.hostSync.minIntervalSet = true
	o.hostSync.mu.Unlock()
}

// ResetSyncThrottle clears the debounce timestamp so the next host.sync fires
// immediately (e.g., right after a fresh relay connection).
func (o *Orchestrator) ResetSyncThrottle() {
	o.hostSync.mu.Lock()
	o.hostSync.lastSentAt = time.Time{}
	if o.hostSync.pendingTimer != nil {
		o.hostSync.pendingTimer.Stop()
		o.hostSync.pendingTimer = nil
	}
	o.hostSync.pendingPagedHist = false
	o.hostSync.mu.Unlock()
}

func (o *Orchestrator) stopHostSyncTimer() {
	o.hostSync.mu.Lock()
	if o.hostSync.pendingTimer != nil {
		o.hostSync.pendingTimer.Stop()
		o.hostSync.pendingTimer = nil
	}
	o.hostSync.pendingPagedHist = false
	o.hostSync.mu.Unlock()
}

// EnableEmergencyLightSync activates metadata-only thread syncing for a bounded
// TTL (default 2m) after WS 1009 or rapid disconnect kicks so the node stays online.
func (o *Orchestrator) EnableEmergencyLightSync(reason string) {
	o.hostSync.mu.Lock()
	ttl := o.hostSync.emergencyTTL
	if ttl <= 0 {
		ttl = defaultEmergencyLightSyncTTL
	}
	o.hostSync.emergencyUntil = time.Now().Add(ttl)
	o.hostSync.emergencyReason = strings.TrimSpace(reason)
	o.hostSync.mu.Unlock()
	log.Printf("orchestrator enabled emergency light sync for %s (reason=%s)", ttl, strings.TrimSpace(reason))
}

// ClearEmergencyLightSync disables emergency light sync immediately.
func (o *Orchestrator) ClearEmergencyLightSync() {
	o.hostSync.mu.Lock()
	o.hostSync.emergencyUntil = time.Time{}
	o.hostSync.emergencyReason = ""
	o.hostSync.mu.Unlock()
}

// IsEmergencyLightSyncActive reports whether metadata-only sync mode is active.
func (o *Orchestrator) IsEmergencyLightSyncActive() (bool, string) {
	o.hostSync.mu.Lock()
	defer o.hostSync.mu.Unlock()
	if o.hostSync.emergencyUntil.IsZero() || !time.Now().Before(o.hostSync.emergencyUntil) {
		return false, ""
	}
	return true, o.hostSync.emergencyReason
}

func (o *Orchestrator) effectiveSyncMinInterval() time.Duration {
	if o.hostSync.minIntervalSet {
		return o.hostSync.minInterval
	}
	return defaultHostSyncMinInterval
}

// handleSync emits a host.state snapshot with a lightweight coalesce window:
// internal callers reuse the most recently negotiated client pagination capability
// (paged_history_v1) so modern clients never receive legacy multi-megabyte snapshots.
func (o *Orchestrator) handleSync(ctx context.Context) {
	o.hostSync.mu.Lock()
	usePaged := o.hostSync.lastClientPaged
	o.hostSync.mu.Unlock()
	if usePaged {
		o.handleSyncWithCapabilities(ctx, []string{capPagedHistoryV1})
		return
	}
	o.handleSyncWithCapabilities(ctx, nil)
}

func (o *Orchestrator) handleSyncWithCapabilities(ctx context.Context, caps []string) {
	o.handleSyncWithCapabilitiesForClient(ctx, caps, "")
}

func (o *Orchestrator) handleSyncWithCapabilitiesForClient(ctx context.Context, caps []string, targetClientID string) {
	paged := hasCapability(caps, capPagedHistoryV1)
	if targetClientID != "" {
		o.hostSync.mu.Lock()
		if caps != nil {
			o.hostSync.lastClientPaged = paged
		}
		o.hostSync.mu.Unlock()
		o.handleSyncNowWithModeForClient(ctx, paged, targetClientID)
		return
	}
	now := time.Now()
	o.hostSync.mu.Lock()
	if caps != nil {
		o.hostSync.lastClientPaged = paged
	}
	minInterval := o.effectiveSyncMinInterval()
	if minInterval <= 0 || o.hostSync.lastSentAt.IsZero() || now.Sub(o.hostSync.lastSentAt) >= minInterval {
		if o.hostSync.pendingTimer != nil {
			o.hostSync.pendingTimer.Stop()
			o.hostSync.pendingTimer = nil
		}
		if o.hostSync.pendingPagedHist {
			paged = true
			o.hostSync.pendingPagedHist = false
		}
		o.hostSync.lastSentAt = now
		o.hostSync.mu.Unlock()
		o.handleSyncNowWithMode(ctx, paged)
		return
	}
	if paged {
		o.hostSync.pendingPagedHist = true
	}
	if o.hostSync.pendingTimer == nil {
		wait := minInterval - now.Sub(o.hostSync.lastSentAt)
		if wait < time.Millisecond {
			wait = time.Millisecond
		}
		o.hostSync.pendingTimer = time.AfterFunc(wait, func() {
			o.hostSync.mu.Lock()
			o.hostSync.pendingTimer = nil
			o.hostSync.lastSentAt = time.Now()
			usePaged := o.hostSync.pendingPagedHist
			o.hostSync.pendingPagedHist = false
			o.hostSync.mu.Unlock()
			o.spawnBG(func() {
				runCtx, cancel := o.withBaseContext(context.Background())
				defer cancel()
				o.handleSyncNowWithMode(runCtx, usePaged)
			})
		})
	}
	o.hostSync.mu.Unlock()
}

func (o *Orchestrator) snapshotSyncCoreLocked() (string, []*AgentRecord, []*ThreadRecord, []liveTurnSnapshot, []ActiveAdminPermissionSnapshot) {
	defaultWS := o.defaultWorkspace
	agents := make([]*AgentRecord, 0, len(o.agents))
	for _, a := range o.agents {
		cp := *a
		cp.Profile = protocol.CloneAgentProfile(a.Profile)
		agents = append(agents, &cp)
	}
	threads := make([]*ThreadRecord, 0, len(o.threads))
	for _, t := range o.threads {
		cp := *t
		cp.Workflow = protocol.CloneWorkflowState(t.Workflow)
		cp.RelayCheckpoint = t.RelayCheckpoint.PublicView()
		if t.Messages != nil {
			cp.Messages = append([]MessageRecord(nil), t.Messages...)
		}
		threads = append(threads, &cp)
	}
	activeTurns := make([]liveTurnSnapshot, 0, len(o.liveTurns))
	for _, lt := range o.liveTurns {
		if lt == nil {
			continue
		}
		cp := *lt
		if len(lt.Citations) > 0 {
			cp.Citations = append([]protocol.MemoryCitation(nil), lt.Citations...)
		}
		if len(lt.RelayReceipts) > 0 {
			cp.RelayReceipts = append([]protocol.RelayReceipt(nil), lt.RelayReceipts...)
		}
		if len(lt.AdminReceipts) > 0 {
			cp.AdminReceipts = append([]protocol.AdminReceipt(nil), lt.AdminReceipts...)
		}
		activeTurns = append(activeTurns, cp)
	}
	return defaultWS, agents, threads, activeTurns, o.snapshotActiveAdminPermissionsLocked()
}

func resolveThreadsGitRepo(threads []*ThreadRecord, defaultWS string) {
	gitRepoCache := make(map[string]bool, len(threads))
	for _, cp := range threads {
		ws := cp.WorkspacePath
		if ws == "" {
			ws = defaultWS
		}
		isGit, ok := gitRepoCache[ws]
		if !ok {
			isGit = isGitRepoDir(ws)
			gitRepoCache[ws] = isGit
		}
		v := isGit
		cp.IsGitRepo = &v
	}
}

func (o *Orchestrator) handleSyncNow(ctx context.Context) {
	o.handleSyncNowWithMode(ctx, false)
}

func (o *Orchestrator) handleSyncNowWithMode(ctx context.Context, pagedHistory bool) {
	o.handleSyncNowWithModeForClient(ctx, pagedHistory, "")
}

func (o *Orchestrator) handleSyncNowWithModeForClient(ctx context.Context, pagedHistory bool, targetClientID string) {
	o.mu.Lock()
	defaultWS, agents, threads, activeTurns, activeAdminPerms := o.snapshotSyncCoreLocked()
	o.mu.Unlock()

	// Resolve isGitRepo outside o.mu, deduplicated per unique workspace path.
	resolveThreadsGitRepo(threads, defaultWS)

	emergencyActive, emergencyReason := o.IsEmergencyLightSyncActive()
	if pagedHistory {
		applyPagedHistoryMetadata(threads)
	} else if emergencyActive {
		stripAllThreadMessagesForEmergency(threads)
	} else {
		compactStats := compactHostStateThreads(threads, hostStateSoftBudgetBytes)
		logHostStateCompaction(compactStats)
	}

	var skills []skillhub.Skill
	if o.skills != nil {
		skills = o.skills.List()
	}
	workspaces, _ := o.store.ListRealWorkspaces()
	stats, _ := o.store.ArchiveSummary()
	docs, _ := o.store.ListSharedDocs("all", "")
	if pagedHistory {
		docs = trimSharedDocSummaries(docs, maxPagedDocSummaryRunes)
	}
	pendingDrafts, _ := o.store.ListAllPendingDraftPlans(50)

	body := map[string]any{
		"workspace":      defaultWS,
		"agents":         agents,
		"threads":        threads,
		"activeTurns":    activeTurns,
		"queuedMessages": o.snapshotAllQueues(),
		"contextHealth":  o.snapshotAllContextHealth(),
		"skills":         skills,
		"workspaces":     workspaces,
		"archiveStats":   stats,
		"docs":           docs,
		"pendingDrafts":  pendingDrafts,
	}
	if len(activeAdminPerms) > 0 {
		body["activeAdminPermissions"] = activeAdminPerms
	}
	if readCursors := o.snapshotReadCursors(); len(readCursors) > 0 {
		body["readCursors"] = readCursors
	}
	if pagedHistory {
		body["historyPaged"] = true
		body["protocolCapabilities"] = []string{capPagedHistoryV1}
	}
	if emergencyActive {
		body["syncMode"] = "emergency_light"
		body["syncNotice"] = formatEmergencySyncNotice(emergencyReason)
	}

	if pagedHistory {
		enforcePagedHostStateBodyBudget(body, hostStatePagedHardBudgetBytes-1024)
	} else {
		budgetStats := enforceHostStateBodyBudget(body, hostStateHardBudgetBytes)
		if budgetStats.ForcedEmergencyLight {
			body["syncMode"] = "emergency_light"
			if _, exists := body["syncNotice"]; !exists {
				body["syncNotice"] = formatEmergencySyncNotice("body_budget_exceeded")
			}
		}
		if budgetStats.TrimmedDocs || budgetStats.TrimmedActiveTurns || budgetStats.ForcedThreadCap >= 0 {
			log.Printf("host.state hard budget enforced: initialBytes=%d finalBytes=%d trimmedDocs=%v trimmedActiveTurns=%v threadCap=%d emergency=%v",
				budgetStats.InitialBytes, budgetStats.FinalBytes, budgetStats.TrimmedDocs, budgetStats.TrimmedActiveTurns, budgetStats.ForcedThreadCap, budgetStats.ForcedEmergencyLight)
		}
	}

	o.sendTargetedEnv(targetClientID, "host.state", "", "", body)
	o.emitCachedQuotas()
	o.broadcastAccountsState()
	o.mu.Lock()
	lastAt := o.lastQuotaAt
	o.mu.Unlock()
	if lastAt.IsZero() {
		go o.RefreshQuotas(ctx, true)
	} else if time.Since(lastAt) > 2*time.Minute {
		go o.RefreshQuotas(ctx, false)
	}
}

func formatEmergencySyncNotice(reason string) string {
	if reason == "" {
		return "已进入轻量保活同步模式以防止断连"
	}
	return fmt.Sprintf("已进入轻量保活同步模式以防止断连（%s）", reason)
}

func stripAllThreadMessagesForEmergency(threads []*ThreadRecord) {
	for _, t := range threads {
		if t == nil {
			continue
		}
		if len(t.Messages) > 0 {
			if t.TotalMessages < len(t.Messages) {
				t.TotalMessages = len(t.Messages)
			}
			t.HistoryTruncated = true
		}
		t.Messages = []MessageRecord{}
	}
}

// enforceHostStateBodyBudget guarantees that the full serialized host.state body
// stays strictly under budgetBytes (default 10 MiB) by progressively trimming
// docs, activeTurns, and threads down to metadata-only fallback if required.
func enforceHostStateBodyBudget(body map[string]any, budgetBytes int) hostStateBodyBudgetStats {
	if budgetBytes <= 0 {
		budgetBytes = hostStateHardBudgetBytes
	}
	initial := marshalSize(body)
	stats := hostStateBodyBudgetStats{
		InitialBytes:    initial,
		FinalBytes:      initial,
		ForcedThreadCap: -1,
	}
	if initial <= budgetBytes {
		return stats
	}

	// Step 1: Strip docs summaries and cap the docs list.
	if docs, ok := body["docs"].([]storage.SharedDocRow); ok && len(docs) > 0 {
		limit := len(docs)
		if limit > maxSyncDocsOnTightBudget {
			limit = maxSyncDocsOnTightBudget
		}
		trimmed := make([]storage.SharedDocRow, limit)
		for i := 0; i < limit; i++ {
			trimmed[i] = docs[i]
			trimmed[i].Summary = ""
		}
		body["docs"] = trimmed
		stats.TrimmedDocs = true
		if stats.FinalBytes = marshalSize(body); stats.FinalBytes <= budgetBytes {
			return stats
		}
	}

	// Step 2: Trim activeTurns text/steps previews.
	if turns, ok := body["activeTurns"].([]liveTurnSnapshot); ok && len(turns) > 0 {
		trimmed := make([]liveTurnSnapshot, len(turns))
		for i, lt := range turns {
			cp := lt
			cp.Steps = ""
			cp.Citations = nil
			if len(cp.Text) > maxActiveTurnTextOnTightBudget {
				cp.Text = truncateUTF8Bytes(cp.Text, maxActiveTurnTextOnTightBudget) + syncTruncatedSuffix
			}
			trimmed[i] = cp
		}
		body["activeTurns"] = trimmed
		stats.TrimmedActiveTurns = true
		if stats.FinalBytes = marshalSize(body); stats.FinalBytes <= budgetBytes {
			return stats
		}
	}

	// Step 3: Aggressively re-compact threads: cap 5 -> cap 1 -> cap 0 (metadata-only).
	if threads, ok := body["threads"].([]*ThreadRecord); ok && len(threads) > 0 {
		steps := []struct {
			maxMsgs int
			maxText int
		}{
			{maxMsgs: 5, maxText: minSyncMessageTextBytes},
			{maxMsgs: 1, maxText: 1 << 10},
			{maxMsgs: 0, maxText: 0},
		}
		for _, step := range steps {
			capThreadsMessages(threads, step.maxMsgs, step.maxText)
			stats.ForcedThreadCap = step.maxMsgs
			if step.maxMsgs == 0 {
				stats.ForcedEmergencyLight = true
			}
			if stats.FinalBytes = marshalSize(body); stats.FinalBytes <= budgetBytes {
				return stats
			}
		}
	}

	// Step 4: Last-resort drop of auxiliary lists so envelope never blows budget.
	if _, ok := body["docs"]; ok {
		body["docs"] = []storage.SharedDocRow{}
		stats.TrimmedDocs = true
	}
	if _, ok := body["pendingDrafts"]; ok {
		body["pendingDrafts"] = []storage.DraftPlanRow{}
	}
	stats.FinalBytes = marshalSize(body)
	return stats
}

func capThreadsMessages(threads []*ThreadRecord, maxMsgs int, maxTextBytes int) {
	if maxMsgs <= 0 {
		stripAllThreadMessagesForEmergency(threads)
		return
	}
	for _, t := range threads {
		if t == nil {
			continue
		}
		if len(t.Messages) > maxMsgs {
			if t.TotalMessages < len(t.Messages) {
				t.TotalMessages = len(t.Messages)
			}
			drop := len(t.Messages) - maxMsgs
			t.Messages = append([]MessageRecord(nil), t.Messages[drop:]...)
			t.HistoryTruncated = true
		}
		for i := range t.Messages {
			t.Messages[i].Steps = ""
			if maxTextBytes > 0 && len(t.Messages[i].Text) > maxTextBytes {
				t.Messages[i].Text = truncateUTF8Bytes(t.Messages[i].Text, maxTextBytes) + syncTruncatedSuffix
			}
		}
	}
}

// compactHostStateThreads bounds the serialized size of thread snapshots emitted
// in host.state so large local SQLite histories never exceed the relay WebSocket
// frame limit. It operates exclusively on cloned ThreadRecord/MessageRecord
// structs and never mutates in-memory orchestrator state or SQLite storage.
func compactHostStateThreads(threads []*ThreadRecord, budgetBytes int) hostStateCompactStats {
	var stats hostStateCompactStats
	if budgetBytes <= 0 {
		budgetBytes = hostStateSoftBudgetBytes
	}

	// Stage 1: Per-thread windowing and historical steps stripping.
	for _, t := range threads {
		if t == nil || len(t.Messages) == 0 {
			continue
		}
		total := len(t.Messages)
		if total > defaultSyncMaxMessagesPerThread {
			drop := total - defaultSyncMaxMessagesPerThread
			t.Messages = append([]MessageRecord(nil), t.Messages[drop:]...)
			t.HistoryTruncated = true
			t.TotalMessages = total
			stats.TrimmedThreads++
			stats.DroppedMessages += drop
		}
		keepStepsFrom := len(t.Messages) - recentFullStepsMessages
		if keepStepsFrom < 0 {
			keepStepsFrom = 0
		}
		for i := range t.Messages {
			if t.Messages[i].Steps == "" {
				continue
			}
			if i < keepStepsFrom || len(t.Messages[i].Steps) > maxSingleStepBytes {
				t.Messages[i].Steps = ""
				stats.StrippedSteps++
			}
		}
	}

	size := marshalSize(threads)
	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}

	// Stage 2: Strip all remaining steps to preserve conversation text first.
	for _, t := range threads {
		if t == nil {
			continue
		}
		for i := range t.Messages {
			if t.Messages[i].Steps != "" {
				t.Messages[i].Steps = ""
				stats.StrippedSteps++
			}
		}
	}

	size = marshalSize(threads)
	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}

	// Stage 3: Progressively trim the longest threads down to minSyncMessagesPerThread.
	for size > budgetBytes {
		longestIdx := -1
		longestLen := minSyncMessagesPerThread
		for i, t := range threads {
			if t != nil && len(t.Messages) > longestLen {
				longestLen = len(t.Messages)
				longestIdx = i
			}
		}
		if longestIdx < 0 {
			break
		}
		t := threads[longestIdx]
		if !t.HistoryTruncated {
			t.TotalMessages = len(t.Messages)
			stats.TrimmedThreads++
		}
		nextLen := len(t.Messages) / 2
		if nextLen < minSyncMessagesPerThread {
			nextLen = minSyncMessagesPerThread
		}
		drop := len(t.Messages) - nextLen
		t.Messages = append([]MessageRecord(nil), t.Messages[drop:]...)
		t.HistoryTruncated = true
		stats.DroppedMessages += drop
		size = marshalSize(threads)
	}

	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}

	// Stage 4: Extreme fallback — truncate oversized individual message texts
	// (e.g., multi-megabyte pasted logs) so the frame can never exceed the limit.
	for _, textCap := range []int{maxSyncMessageTextBytes, 16 << 10, minSyncMessageTextBytes} {
		for _, t := range threads {
			if t == nil {
				continue
			}
			for i := range t.Messages {
				if len(t.Messages[i].Text) > textCap {
					t.Messages[i].Text = truncateUTF8Bytes(t.Messages[i].Text, textCap) + syncTruncatedSuffix
					stats.TruncatedTexts++
				}
			}
		}
		size = marshalSize(threads)
		if size <= budgetBytes {
			break
		}
	}

	stats.FinalBytes = size
	return stats
}

func marshalSize(v any) int {
	b, err := json.Marshal(v)
	if err != nil {
		return 0
	}
	return len(b)
}

func truncateUTF8Bytes(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	if maxBytes <= 0 {
		return ""
	}
	cut := maxBytes
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut]
}

func logHostStateCompaction(stats hostStateCompactStats) {
	if stats.TrimmedThreads == 0 && stats.StrippedSteps == 0 && stats.TruncatedTexts == 0 {
		return
	}
	log.Printf("host.state snapshot compacted: threadsBytes=%d trimmedThreads=%d droppedMessages=%d strippedSteps=%d truncatedTexts=%d",
		stats.FinalBytes, stats.TrimmedThreads, stats.DroppedMessages, stats.StrippedSteps, stats.TruncatedTexts)
}
