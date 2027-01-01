package orchestrator

import (
	"fmt"
	"log/slog"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/procguard"
)

const (
	defaultMaxActiveSessions = 16
	nprocAlertCooldown       = 60 * time.Second
)

func effectiveMaxActiveSessions() int {
	raw := strings.TrimSpace(os.Getenv("MUSEDESK_MAX_ACTIVE_SESSIONS"))
	if raw == "" {
		return defaultMaxActiveSessions
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		return defaultMaxActiveSessions
	}
	return n
}

// closeAllSessions deterministically terminates and reaps every active driver session
// when the Orchestrator shuts down (node exit, upgrade restart, or tenant teardown).
func (o *Orchestrator) closeAllSessions() {
	o.mu.Lock()
	toClose := make([]driver.EngineSession, 0, len(o.sessions))
	for k, as := range o.sessions {
		if as != nil && as.sess != nil {
			toClose = append(toClose, as.sess)
		}
		delete(o.sessions, k)
	}
	o.mu.Unlock()

	if len(toClose) == 0 {
		return
	}
	var wg sync.WaitGroup
	for _, sess := range toClose {
		wg.Add(1)
		go func(s driver.EngineSession) {
			defer wg.Done()
			_ = s.Close()
		}(sess)
	}
	wg.Wait()
}

// evictAllIdleSessions immediately evicts all non-busy, non-pending-permission sessions
// regardless of idle TTL (used for emergency RLIMIT_NPROC watermark relief).
func (o *Orchestrator) evictAllIdleSessions() int {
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
		if as.sess.Alive() {
			evictedAlive++
		}
		delete(o.sessions, k)
		toClose = append(toClose, as.sess)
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

func (o *Orchestrator) sampleProcessWatermark() procguard.NProcSnapshot {
	o.mu.Lock()
	fn := o.sampleNProc
	o.mu.Unlock()
	if fn != nil {
		return fn()
	}
	return procguard.SampleNProc()
}

func (o *Orchestrator) emitNProcWatermarkAlert(snap procguard.NProcSnapshot, warnRatio float64, evicted int, blocked bool) {
	now := time.Now()
	o.mu.Lock()
	if !o.lastNProcAlertAt.IsZero() && now.Sub(o.lastNProcAlertAt) < nprocAlertCooldown {
		o.mu.Unlock()
		return
	}
	o.lastNProcAlertAt = now
	o.mu.Unlock()

	msg := fmt.Sprintf(
		"宿主机进程水位告警（%d/%d，%.0f%% > %.0f%%），已自动回收 %d 个空闲会话",
		snap.Current, snap.Limit, snap.Ratio*100, warnRatio*100, evicted,
	)
	if blocked {
		msg += "，并触发新会话熔断保护"
	}
	slog.Warn("RLIMIT_NPROC high watermark exceeded",
		"current", snap.Current,
		"limit", snap.Limit,
		"ratio", snap.Ratio,
		"threshold", warnRatio,
		"evicted_idle_sessions", evicted,
		"circuit_broken", blocked,
	)
	if o.recentErrors != nil {
		o.recentErrors.Record("procguard", "nproc_watermark_exceeded", msg)
	}
	o.sendEnv("agent.event", "", "", map[string]any{
		"kind":    "system.notice",
		"code":    "nproc_watermark_exceeded",
		"message": msg,
		"current": snap.Current,
		"limit":   snap.Limit,
		"ratio":   snap.Ratio,
		"evicted": evicted,
		"blocked": blocked,
	})
}

// checkProcessWatermarkAndReclaim checks host RLIMIT_NPROC utilization (>80% default).
// On high watermark it immediately evicts idle sessions and emits a rate-limited alert;
// when forNewSession is true and watermark remains exceeded, it circuit-breaks spawning.
func (o *Orchestrator) checkProcessWatermarkAndReclaim(forNewSession bool) error {
	warnRatio := procguard.EffectiveNProcWarnRatio()
	snap := o.sampleProcessWatermark()
	if !snap.Exceeds(warnRatio) {
		return nil
	}
	evicted := o.evictAllIdleSessions()
	after := o.sampleProcessWatermark()
	stillHigh := after.Exceeds(warnRatio)
	o.emitNProcWatermarkAlert(after, warnRatio, evicted, forNewSession && stillHigh)
	if forNewSession && stillHigh {
		return fmt.Errorf(
			"本机进程水位熔断（%d/%d，%.0f%% > %.0f%%），已紧急回收 %d 个空闲会话但仍超阈值，请稍后重试",
			after.Current, after.Limit, after.Ratio*100, warnRatio*100, evicted,
		)
	}
	return nil
}

type idleEvictCandidate struct {
	key        string
	lastUsedAt time.Time
	sess       driver.EngineSession
}

// enforceActiveSessionCap keeps total cached sessions strictly below effectiveMaxActiveSessions
// by evicting dead and least-recently-used idle sessions first, rejecting only if all slots are busy.
func (o *Orchestrator) enforceActiveSessionCap() error {
	maxSessions := effectiveMaxActiveSessions()
	var toClose []driver.EngineSession
	evictedAlive := 0

	o.mu.Lock()
	if len(o.sessions) < maxSessions {
		o.mu.Unlock()
		return nil
	}
	var idle []idleEvictCandidate
	for k, as := range o.sessions {
		if as == nil || as.sess == nil {
			delete(o.sessions, k)
			continue
		}
		if as.inFlight > 0 || o.hasPendingPermissionForSessionLocked(as) {
			continue
		}
		if !as.sess.Alive() {
			delete(o.sessions, k)
			toClose = append(toClose, as.sess)
			continue
		}
		idle = append(idle, idleEvictCandidate{key: k, lastUsedAt: as.lastUsedAt, sess: as.sess})
	}
	if len(o.sessions) >= maxSessions && len(idle) > 0 {
		sort.Slice(idle, func(i, j int) bool {
			return idle[i].lastUsedAt.Before(idle[j].lastUsedAt)
		})
		for _, cand := range idle {
			if len(o.sessions) < maxSessions {
				break
			}
			delete(o.sessions, cand.key)
			toClose = append(toClose, cand.sess)
			evictedAlive++
		}
	}
	remaining := len(o.sessions)
	o.mu.Unlock()

	if evictedAlive > 0 {
		o.evictedIdleSessions.Add(int64(evictedAlive))
	}
	for _, sess := range toClose {
		_ = sess.Close()
	}
	if remaining >= maxSessions {
		return fmt.Errorf("活跃会话已达上限（%d/%d），请等待当前对话完成后重试", remaining, maxSessions)
	}
	return nil
}
