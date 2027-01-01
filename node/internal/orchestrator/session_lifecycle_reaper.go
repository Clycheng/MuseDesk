package orchestrator

import (
	"context"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
)

const (
	defaultSessionIdleTTL   = 30 * time.Minute
	minSessionSweepInterval = 50 * time.Millisecond
	maxSessionSweepInterval = 1 * time.Minute
)

func (o *Orchestrator) workflowCmdLock(threadID string) *sync.Mutex {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.workflowCmdMu == nil {
		o.workflowCmdMu = map[string]*sync.Mutex{}
	}
	m, ok := o.workflowCmdMu[threadID]
	if !ok {
		m = &sync.Mutex{}
		o.workflowCmdMu[threadID] = m
	}
	return m
}

func (o *Orchestrator) setTurnCancel(threadID string, cancel context.CancelFunc) uint64 {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.turnCancels == nil {
		o.turnCancels = map[string]context.CancelFunc{}
	}
	if o.turnCancelGen == nil {
		o.turnCancelGen = map[string]uint64{}
	}
	o.turnCancelGen[threadID]++
	gen := o.turnCancelGen[threadID]
	o.turnCancels[threadID] = cancel
	return gen
}

func (o *Orchestrator) clearTurnCancelIfMatch(threadID string, gen uint64) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.turnCancelGen != nil && o.turnCancelGen[threadID] == gen {
		delete(o.turnCancels, threadID)
	}
}

func (o *Orchestrator) beginAgentTurnLocked(agentID, threadID string) {
	a, ok := o.agents[agentID]
	if !ok || a == nil {
		return
	}
	a.activeTurnCount++
	if a.activeByThread == nil {
		a.activeByThread = map[string]int{}
	}
	a.activeByThread[threadID]++
	o.recomputeAgentStatusLocked(agentID)
}

func (o *Orchestrator) endAgentTurnLocked(agentID, threadID string) {
	a, ok := o.agents[agentID]
	if !ok || a == nil {
		return
	}
	if a.activeTurnCount > 0 {
		a.activeTurnCount--
	}
	if a.activeByThread != nil {
		if c := a.activeByThread[threadID]; c > 1 {
			a.activeByThread[threadID] = c - 1
		} else {
			delete(a.activeByThread, threadID)
		}
	}
	o.recomputeAgentStatusLocked(agentID)
}

func (o *Orchestrator) hasPendingPermForAgentLocked(agentID, excludeThreadID string) bool {
	if agentID == "" {
		return false
	}
	for reqID, aid := range o.permAgentIndex {
		if aid != agentID {
			continue
		}
		if excludeThreadID == "" {
			return true
		}
		sess := o.permIndex[reqID]
		if sess == nil {
			continue
		}
		if as := o.sessions[excludeThreadID+":"+agentID]; as == nil || as.sess != sess {
			return true
		}
	}
	for _, p := range o.relayPendingPerms {
		if p != nil && p.CallerAgentID == agentID && (excludeThreadID == "" || p.CallerThreadID != excludeThreadID) {
			return true
		}
	}
	for _, p := range o.adminPendingPerms {
		if p != nil && p.CallerAgentID == agentID && (excludeThreadID == "" || p.CallerThreadID != excludeThreadID) {
			return true
		}
	}
	return false
}

func (o *Orchestrator) recomputeAgentStatusLocked(agentID string) {
	a, ok := o.agents[agentID]
	if !ok || a == nil {
		return
	}
	if o.hasPendingPermForAgentLocked(agentID, "") {
		a.Status = "waiting"
		return
	}
	if a.activeTurnCount > 0 {
		a.Status = "working"
		return
	}
	a.Status = "idle"
}

func effectiveSessionIdleTTL() time.Duration {
	raw := strings.TrimSpace(os.Getenv("MUSEDESK_SESSION_IDLE_TTL"))
	if raw == "" {
		return defaultSessionIdleTTL
	}
	if raw == "0" {
		return 0
	}
	if d, err := time.ParseDuration(raw); err == nil && d >= 0 {
		return d
	}
	return defaultSessionIdleTTL
}

func computeSessionSweepInterval(idleTTL time.Duration) time.Duration {
	if idleTTL <= 0 {
		return maxSessionSweepInterval
	}
	interval := idleTTL / 3
	if interval < minSessionSweepInterval {
		return minSessionSweepInterval
	}
	if interval > maxSessionSweepInterval {
		return maxSessionSweepInterval
	}
	return interval
}

func (o *Orchestrator) hasPendingPermissionForSessionLocked(as *activeSession) bool {
	if as == nil {
		return false
	}
	for _, sess := range o.permIndex {
		if sess == as.sess {
			return true
		}
	}
	for _, p := range o.relayPendingPerms {
		if p != nil && p.CallerThreadID == as.threadID {
			return true
		}
	}
	for _, p := range o.adminPendingPerms {
		if p != nil && p.CallerThreadID == as.threadID {
			return true
		}
	}
	return false
}

func (o *Orchestrator) sweepIdleSessions(idleTTL time.Duration) int {
	now := time.Now()
	var toClose []driver.EngineSession
	evictedAlive := 0

	o.mu.Lock()
	for k, as := range o.sessions {
		if as == nil || as.sess == nil {
			delete(o.sessions, k)
			continue
		}
		if as.inFlight > 0 || o.hasPendingPermissionForSessionLocked(as) {
			continue
		}
		alive := as.sess.Alive()
		if !alive || (idleTTL > 0 && now.Sub(as.lastUsedAt) >= idleTTL) {
			delete(o.sessions, k)
			toClose = append(toClose, as.sess)
			if alive {
				evictedAlive++
			}
		}
	}
	o.mu.Unlock()

	if evictedAlive > 0 {
		o.evictedIdleSessions.Add(int64(evictedAlive))
	}
	for _, sess := range toClose {
		_ = sess.Close()
	}
	return len(toClose)
}

func (o *Orchestrator) runSessionIdleReaper(idleTTL, sweepInterval time.Duration) {
	defer close(o.reaperDone)
	ticker := time.NewTicker(sweepInterval)
	defer ticker.Stop()
	for {
		select {
		case <-o.baseCtx.Done():
			return
		case <-ticker.C:
			o.sweepIdleSessions(idleTTL)
			_ = o.checkProcessWatermarkAndReclaim(false)
		}
	}
}
