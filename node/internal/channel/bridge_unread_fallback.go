package channel

import (
	"fmt"
	"strings"
	"time"
)

const (
	unreadFallbackCooldown   = 10 * time.Minute
	maxUnreadFallbackEntries = 200
)

type unreadFallbackEntry struct {
	seq          uint64
	sinceTs      int64
	agentID      string
	isPermission bool
	permHint     string
	timer        *time.Timer
}

func (b *Bridge) currentTimeLocked() time.Time {
	if b.nowFn != nil {
		return b.nowFn()
	}
	return time.Now()
}

func (b *Bridge) inUnreadCooldownLocked(threadID string, now time.Time) bool {
	prevTS, ok := b.unreadLastNotify[threadID]
	return ok && now.Sub(prevTS) < unreadFallbackCooldown
}

// cancelUnreadPermissionFallbackLocked cancels an armed permission fallback timer without
// recording a push or consuming the 10-minute anti-spam cooldown window.
func (b *Bridge) cancelUnreadPermissionFallbackLocked(threadID string) {
	if prev, ok := b.unreadTimers[threadID]; ok && prev != nil && prev.isPermission {
		if prev.timer != nil {
			prev.timer.Stop()
		}
		delete(b.unreadTimers, threadID)
	}
}

// recordProactivePushLocked cancels any pending unread fallback timer for threadID
// and records the push timestamp so the 10-minute anti-spam cooldown applies.
func (b *Bridge) recordProactivePushLocked(threadID string, now time.Time) {
	if threadID == "" {
		return
	}
	if prev, ok := b.unreadTimers[threadID]; ok && prev != nil {
		if prev.timer != nil {
			prev.timer.Stop()
		}
		delete(b.unreadTimers, threadID)
	}
	if b.unreadLastNotify == nil {
		b.unreadLastNotify = map[string]time.Time{}
	}
	b.pruneUnreadLastNotifyLocked(now)
	b.unreadLastNotify[threadID] = now
}

func (b *Bridge) stopAllUnreadFallbackTimersLocked() {
	for tid, entry := range b.unreadTimers {
		if entry != nil && entry.timer != nil {
			entry.timer.Stop()
		}
		delete(b.unreadTimers, tid)
	}
}

func (b *Bridge) pruneUnreadLastNotifyLocked(now time.Time) {
	if len(b.unreadLastNotify) < maxUnreadFallbackEntries {
		return
	}
	for k, ts := range b.unreadLastNotify {
		if now.Sub(ts) >= unreadFallbackCooldown {
			delete(b.unreadLastNotify, k)
		}
	}
	for len(b.unreadLastNotify) >= maxUnreadFallbackEntries {
		oldestKey := ""
		var oldestTS time.Time
		for k, ts := range b.unreadLastNotify {
			if oldestKey == "" || ts.Before(oldestTS) {
				oldestKey, oldestTS = k, ts
			}
		}
		if oldestKey == "" {
			break
		}
		delete(b.unreadLastNotify, oldestKey)
	}
}

func (b *Bridge) effectiveUnreadDelayLocked() time.Duration {
	if b.unreadDelayOverride > 0 {
		return b.unreadDelayOverride
	}
	if sec := b.cfg.EffectiveUnreadFallbackSec(); sec > 0 {
		return time.Duration(sec) * time.Second
	}
	return 0
}

// scheduleUnreadFallbackLocked arms (or resets) a single bounded unread-fallback timer
// for a non-IM-initiated thread requiring user action. Caller must hold b.mu.
func (b *Bridge) scheduleUnreadFallbackLocked(threadID string, eventTs int64, agentID string, isPermission bool, permHint string) {
	if b.stopped || threadID == "" || b.pending[threadID] != nil {
		return
	}
	delay := b.effectiveUnreadDelayLocked()
	if delay <= 0 || len(b.collectActiveLastTargetsLocked()) == 0 {
		return
	}
	now := b.currentTimeLocked()
	if b.inUnreadCooldownLocked(threadID, now) {
		return
	}
	if b.unreadTimers == nil {
		b.unreadTimers = map[string]*unreadFallbackEntry{}
	}
	var nextSeq uint64 = 1
	if existing, ok := b.unreadTimers[threadID]; ok && existing != nil {
		nextSeq = existing.seq + 1
		if existing.timer != nil {
			existing.timer.Stop()
		}
	} else if len(b.unreadTimers) >= maxUnreadFallbackEntries {
		return
	}
	if eventTs <= 0 {
		eventTs = now.UnixMilli()
	}
	entry := &unreadFallbackEntry{
		seq: nextSeq, sinceTs: eventTs, agentID: agentID,
		isPermission: isPermission, permHint: strings.TrimSpace(permHint),
	}
	entry.timer = time.AfterFunc(delay, func() { b.fireUnreadFallback(threadID, nextSeq) })
	b.unreadTimers[threadID] = entry
}

func (b *Bridge) fireUnreadFallback(threadID string, seq uint64) {
	b.mu.Lock()
	entry, ok := b.unreadTimers[threadID]
	if b.stopped || !ok || entry == nil || entry.seq != seq {
		b.mu.Unlock()
		return
	}
	delete(b.unreadTimers, threadID)
	if b.pending[threadID] != nil || b.inUnreadCooldownLocked(threadID, b.currentTimeLocked()) {
		b.mu.Unlock()
		return
	}
	targets, backend := b.collectActiveLastTargetsLocked(), b.backend
	b.mu.Unlock()

	if len(targets) == 0 || backend == nil ||
		(entry.isPermission && !backend.HasPendingApproval(threadID)) ||
		!backend.IsThreadUnreadSince(threadID, entry.sinceTs) {
		return
	}

	b.mu.Lock()
	now := b.currentTimeLocked()
	if b.stopped || b.pending[threadID] != nil || b.inUnreadCooldownLocked(threadID, now) {
		b.mu.Unlock()
		return
	}
	if b.unreadLastNotify == nil {
		b.unreadLastNotify = map[string]time.Time{}
	}
	b.pruneUnreadLastNotifyLocked(now)
	b.unreadLastNotify[threadID] = now
	b.mu.Unlock()

	b.dispatchUnreadFallbackPush(threadID, entry, targets)
}

func (b *Bridge) dispatchUnreadFallbackPush(threadID string, entry *unreadFallbackEntry, targets []OutboundTarget) {
	threadName, wsName, threadIdx := threadID, "", 0
	if b.backend != nil {
		for i, th := range b.backend.ListChannelThreads() {
			if th.ID == threadID {
				threadIdx, wsName = i+1, strings.TrimSpace(th.WorkspaceName)
				if n := strings.TrimSpace(th.Name); n != "" {
					threadName = n
				}
				break
			}
		}
	}
	header := fmt.Sprintf("会话：**%s**", threadName)
	if wsName != "" {
		header = fmt.Sprintf("会话：**%s**（空间：%s）", threadName, wsName)
	}
	title, rawBody := "⏰ 有待处理回复（网页端暂未阅读）", entry.permHint
	if entry.isPermission {
		title = "🛡️ 有待审批操作（网页端暂未处理）"
	} else if b.backend != nil {
		if latest, ok := b.backend.GetLatestAssistantMessage(threadID); ok && strings.TrimSpace(latest) != "" {
			rawBody = strings.TrimSpace(latest)
		}
	}
	tip := "请前往网页端查看处理，或回复 `/agents` 切换会话"
	if threadIdx > 0 {
		tip = fmt.Sprintf("回复 `/switch %d` 切入该会话直接处理，或前往网页端查看", threadIdx)
	}
	for _, tg := range targets {
		ck := chatKey(tg.Channel, tg.ChatID)
		var firstBatch []outboundMediaItem
		var mediaHint string
		if !entry.isPermission && rawBody != "" {
			firstBatch, mediaHint = b.preparePagedMediaForChat(ck, threadID, rawBody, nil)
		}
		summaryBlock := ""
		if rawBody != "" {
			summaryBlock = "\n\n" + b.prepareOutboundTextForThread(ck, threadID, rawBody)
		}
		msg := fmt.Sprintf("%s%s\n\n%s", header, summaryBlock, tip)
		if mediaHint != "" {
			msg += "\n\n" + mediaHint
		}
		b.sendReply(tg, title, msg)
		if len(firstBatch) > 0 {
			b.sendMediaItems(tg, firstBatch)
		}
	}
}
