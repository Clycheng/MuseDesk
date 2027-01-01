package orchestrator

import (
	"context"
	"log"
	"strings"
	"sync"
	"time"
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
