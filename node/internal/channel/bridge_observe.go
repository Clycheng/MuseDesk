package channel

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	autoPauseNotifyCooldown = 2 * time.Minute
	maxPauseNotifyEntries   = 200
)

// ObserveEnvelope listens to Orchestrator outbound envelopes to deliver AI replies,
// permission approval prompts, proactive auto-pause alerts, and group terminal
// conclusion / awaiting-approval summaries back to IM channels.
func (b *Bridge) ObserveEnvelope(env protocol.Envelope) {
	if env.ThreadID == "" {
		return
	}
	if env.Type == protocol.EnvelopeTypeRuntimeStateUpdated {
		b.observeRuntimeStateUpdated(env)
		return
	}
	if env.Type != protocol.EnvelopeTypeAgentEvent {
		return
	}
	kind, _ := env.Body["kind"].(string)
	b.mu.Lock()
	p := b.pending[env.ThreadID]
	if p == nil {
		switch kind {
		case protocol.EventKindError:
			code, _ := env.Body["code"].(string)
			if protocol.IsAutoPauseEventCode(code) {
				b.handleAutoPausePushLocked(env, code, nil)
				return
			}
		case protocol.EventKindGroupConcluded:
			summary, _ := env.Body["summary"].(string)
			b.handleGroupTerminalPushLocked(env.ThreadID, protocol.CodeGroupConcluded, summary)
			return
		case protocol.EventKindTurnCompleted:
			if needsUser, _ := env.Body["needsUserAction"].(bool); needsUser {
				b.scheduleUnreadFallbackLocked(env.ThreadID, env.TS, env.AgentID, false, "")
			} else {
				b.cancelUnreadPermissionFallbackLocked(env.ThreadID)
			}
			b.mu.Unlock()
			return
		case protocol.EventKindPermissionReq:
			cmd, _ := env.Body["command"].(string)
			if cmd == "" {
				cmd, _ = env.Body["action"].(string)
			}
			b.scheduleUnreadFallbackLocked(env.ThreadID, env.TS, env.AgentID, true, cmd)
			b.mu.Unlock()
			return
		case protocol.EventKindPermissionRes:
			b.cancelUnreadPermissionFallbackLocked(env.ThreadID)
			b.mu.Unlock()
			return
		}
		b.mu.Unlock()
		return
	}

	switch kind {
	case protocol.EventKindMessageDelta, protocol.EventKindTextDelta:
		if delta, _ := env.Body["delta"].(string); delta != "" {
			p.buf.WriteString(delta)
			p.lastActiveAt = time.Now()
		}
		b.mu.Unlock()

	case protocol.EventKindAttachmentAdd, protocol.EventKindAttachmentsAdd:
		p.media = appendOutboundAttachments(p.media, env.Body["attachments"])
		b.mu.Unlock()

	case protocol.EventKindPermissionReq:
		b.handlePermissionRequestedLocked(env, p)

	case protocol.EventKindError:
		code, _ := env.Body["code"].(string)
		if protocol.IsAutoPauseEventCode(code) {
			b.handleAutoPausePushLocked(env, code, p)
			return
		}
		msg, _ := env.Body["message"].(string)
		target, title := p.target, p.agentName
		delete(b.pending, env.ThreadID)
		b.mu.Unlock()
		if msg != "" {
			go b.sendReply(target, title, "⚠️ "+msg)
		}

	case protocol.EventKindTurnCompleted:
		b.handleTurnCompletedLocked(env, p)

	default:
		b.mu.Unlock()
	}
}

func appendOutboundAttachments(existing []outboundMediaItem, rawList any) []outboundMediaItem {
	if rawList == nil {
		return existing
	}
	rawBytes, err := json.Marshal(rawList)
	if err != nil {
		return existing
	}
	var atts []struct {
		Path      string `json:"path"`
		LocalPath string `json:"localPath"`
		Name      string `json:"name"`
		MimeType  string `json:"mimeType"`
	}
	if json.Unmarshal(rawBytes, &atts) != nil {
		return existing
	}
	for _, a := range atts {
		fp := a.Path
		if fp == "" {
			fp = a.LocalPath
		}
		if fp != "" {
			existing = append(existing, outboundMediaItem{Path: fp, Name: a.Name, MimeType: a.MimeType})
		}
	}
	return existing
}

func (b *Bridge) handlePermissionRequestedLocked(env protocol.Envelope, p *pendingReply) {
	reqID, _ := env.Body["requestId"].(string)
	cmd, _ := env.Body["command"].(string)
	if cmd == "" {
		cmd, _ = env.Body["action"].(string)
	}
	target := p.target
	b.approvals[chatKey(target.Channel, target.ChatID)] = &pendingApproval{
		threadID:  env.ThreadID,
		requestID: reqID,
		command:   cmd,
		target:    target,
	}
	b.mu.Unlock()
	go b.sendReply(target, "🛡️ 需要你的审批授权", fmt.Sprintf("Agent 请求执行：\n```\n%s\n```\n请回复 **`允许`**（或 `y`）放行，回复 **`拒绝`**（或 `n`）拦截。", cmd))
}

func (b *Bridge) handleTurnCompletedLocked(env protocol.Envelope, p *pendingReply) {
	replyText := strings.TrimSpace(p.buf.String())
	target := p.target
	title := p.agentName
	if p.engine != "" {
		title = fmt.Sprintf("%s · %s", p.agentName, p.engine)
	}
	isGroup := p.isGroup
	voiceOrigin := p.voiceOrigin
	mediaItems := append([]outboundMediaItem(nil), p.media...)
	mediaItems = append(mediaItems, extractFileLinksFromText(replyText)...)
	if isGroup && time.Since(p.lastActiveAt) < 5*time.Minute {
		p.buf.Reset()
		p.media = nil
		p.voiceOrigin = false
		p.lastActiveAt = time.Now()
	} else {
		delete(b.pending, env.ThreadID)
	}
	b.mu.Unlock()

	if isGroup && env.AgentID != "" {
		title = b.resolveAgentName(env.AgentID, title)
	}
	go func() {
		if replyText != "" {
			b.sendReply(target, title, b.prepareOutboundTextForThread(chatKey(target.Channel, target.ChatID), env.ThreadID, replyText))
			if b.shouldSendVoiceReply(target, voiceOrigin) {
				go b.sendVoiceSummaryReply(target, replyText)
			}
		}
		if len(mediaItems) > 0 {
			b.sendMediaItems(target, mediaItems)
		}
	}()
}

func (b *Bridge) resolveAgentName(agentID, fallback string) string {
	for _, th := range b.backend.ListChannelThreads() {
		if th.Type == "dm" && th.AgentID == agentID && th.Name != "" {
			return th.Name
		}
	}
	return fallback
}

func (b *Bridge) collectActiveLastTargetsLocked() []OutboundTarget {
	var targets []OutboundTarget
	for _, k := range []ChannelKind{KindWeixin, KindFeishu} {
		a := b.adapters[k]
		if a == nil {
			continue
		}
		st := a.Status()
		if !st.Enabled || !st.Configured {
			continue
		}
		if t, ok := b.cfg.LastTargets[string(k)]; ok && t.ChatID != "" {
			targets = append(targets, t)
		}
	}
	return targets
}

func (b *Bridge) handleAutoPausePushLocked(env protocol.Envelope, code string, p *pendingReply) {
	now := time.Now()
	if b.nowFn != nil {
		now = b.nowFn()
	}
	debounceKey := env.ThreadID + ":" + code
	inCooldown := false
	if b.lastPauseNotify != nil {
		if prev, ok := b.lastPauseNotify[debounceKey]; ok && now.Sub(prev) < autoPauseNotifyCooldown {
			inCooldown = true
		}
	}

	seen := map[string]bool{}
	var targets []OutboundTarget
	fallbackName := ""
	if p != nil {
		fallbackName = p.agentName
		delete(b.pending, env.ThreadID)
		pk := chatKey(p.target.Channel, p.target.ChatID)
		seen[pk] = true
		targets = append(targets, p.target)
		if !inCooldown {
			for _, t := range b.collectActiveLastTargetsLocked() {
				tk := chatKey(t.Channel, t.ChatID)
				if !seen[tk] {
					seen[tk] = true
					targets = append(targets, t)
				}
			}
		}
	} else {
		if inCooldown {
			b.mu.Unlock()
			return
		}
		for _, t := range b.collectActiveLastTargetsLocked() {
			tk := chatKey(t.Channel, t.ChatID)
			if !seen[tk] {
				seen[tk] = true
				targets = append(targets, t)
			}
		}
	}

	if len(targets) == 0 {
		b.mu.Unlock()
		return
	}
	if b.lastPauseNotify == nil {
		b.lastPauseNotify = map[string]time.Time{}
	}
	if len(b.lastPauseNotify) >= maxPauseNotifyEntries {
		for k, ts := range b.lastPauseNotify {
			if now.Sub(ts) >= autoPauseNotifyCooldown {
				delete(b.lastPauseNotify, k)
			}
		}
	}
	b.lastPauseNotify[debounceKey] = now
	b.recordProactivePushLocked(env.ThreadID, now)
	b.mu.Unlock()

	msg, _ := env.Body["message"].(string)
	go func() {
		title, body := b.formatAutoPauseMessage(env.ThreadID, code, msg, fallbackName)
		for _, tg := range targets {
			go b.sendReply(tg, title, body)
		}
	}()
}

func (b *Bridge) formatAutoPauseMessage(threadID, code, rawReason, fallbackName string) (string, string) {
	threadName := strings.TrimSpace(fallbackName)
	workspaceName := ""
	threadIdx := 0
	if b.backend != nil {
		for i, th := range b.backend.ListChannelThreads() {
			if th.ID == threadID {
				threadIdx = i + 1
				if strings.TrimSpace(th.Name) != "" {
					threadName = strings.TrimSpace(th.Name)
				}
				workspaceName = strings.TrimSpace(th.WorkspaceName)
				break
			}
		}
	}
	if threadName == "" {
		threadName = threadID
	}

	reason := strings.TrimSpace(rawReason)
	if reason == "" {
		switch code {
		case protocol.CodeRelayLimitReached:
			reason = "群聊自动接力已达到轮次上限并暂停，等待确认是否继续。"
		case protocol.CodeRuntimeStalled:
			reason = "任务连续无实质推进，已自动暂停等待介入。"
		case protocol.CodeRuntimeSafetyValve, protocol.CodeSafetyValve:
			reason = "单任务连续执行已达安全阀上限，已自动暂停。"
		default:
			reason = "任务已自动暂停，等待人工介入。"
		}
	}

	header := fmt.Sprintf("会话：**%s**", threadName)
	if workspaceName != "" {
		header = fmt.Sprintf("会话：**%s**（空间：%s）", threadName, workspaceName)
	}
	tip := "回复 /agents 查看会话或前往网页端点击「继续」恢复"
	if threadIdx > 0 {
		tip = fmt.Sprintf("回复 /switch %d 切入该群或前往网页端点击「继续」恢复", threadIdx)
	}
	return "⏸ 任务已自动暂停", fmt.Sprintf("%s\n原因：%s\n%s", header, reason, tip)
}

func (b *Bridge) observeRuntimeStateUpdated(env protocol.Envelope) {
	status, _ := env.Body["status"].(string)
	if status == "" {
		status, _ = env.Body["runStatus"].(string)
	}
	if status != protocol.CodeAwaitingApproval && status != protocol.CodeGroupCompleted {
		return
	}
	// Avoid double-pushing on relay_limit_reached checkpoints (which emit an explicit error event right after).
	pausedReason, _ := env.Body["pausedReason"].(string)
	if status == protocol.CodeAwaitingApproval && strings.Contains(pausedReason, "轮并暂停等待确认") {
		return
	}
	b.mu.Lock()
	if b.pending[env.ThreadID] != nil {
		b.mu.Unlock()
		return
	}
	b.handleGroupTerminalPushLocked(env.ThreadID, status, pausedReason)
}

func (b *Bridge) handleGroupTerminalPushLocked(threadID, code, rawHint string) {
	now := time.Now()
	if b.nowFn != nil {
		now = b.nowFn()
	}
	debounceKey := threadID + ":" + code
	if b.lastPauseNotify != nil {
		if prev, ok := b.lastPauseNotify[debounceKey]; ok && now.Sub(prev) < autoPauseNotifyCooldown {
			b.mu.Unlock()
			return
		}
	}
	targets := b.collectActiveLastTargetsLocked()
	if len(targets) == 0 {
		b.mu.Unlock()
		return
	}
	if b.lastPauseNotify == nil {
		b.lastPauseNotify = map[string]time.Time{}
	}
	if len(b.lastPauseNotify) >= maxPauseNotifyEntries {
		for k, ts := range b.lastPauseNotify {
			if now.Sub(ts) >= autoPauseNotifyCooldown {
				delete(b.lastPauseNotify, k)
			}
		}
	}
	b.lastPauseNotify[debounceKey] = now
	b.recordProactivePushLocked(threadID, now)
	b.mu.Unlock()

	go b.dispatchGroupTerminalPush(threadID, code, rawHint, targets)
}

func (b *Bridge) dispatchGroupTerminalPush(threadID, code, rawHint string, targets []OutboundTarget) {
	if b.backend == nil {
		return
	}
	var matched *ThreadInfo
	threadIdx := 0
	for i, th := range b.backend.ListChannelThreads() {
		if th.ID == threadID {
			cp := th
			matched = &cp
			threadIdx = i + 1
			break
		}
	}
	// Only proactively notify on group threads so routine 1:1 DM turns never spam IM.
	if matched == nil || matched.Type != "group" {
		return
	}
	threadName := strings.TrimSpace(matched.Name)
	if threadName == "" {
		threadName = threadID
	}
	wsName := strings.TrimSpace(matched.WorkspaceName)
	header := fmt.Sprintf("群聊：**%s**", threadName)
	if wsName != "" {
		header = fmt.Sprintf("群聊：**%s**（空间：%s）", threadName, wsName)
	}

	title := "🔔 群聊等待你拍板"
	switch code {
	case protocol.CodeGroupCompleted:
		title = "✅ 群聊已收口出结论"
	case protocol.CodeGroupConcluded:
		title = "🔔 群聊讨论已收口"
	}

	rawSummary := strings.TrimSpace(rawHint)
	if latest, ok := b.backend.GetLatestAssistantMessage(threadID); ok && strings.TrimSpace(latest) != "" {
		rawSummary = strings.TrimSpace(latest)
	}

	tip := "回复 /agents 查看会话或前往网页端查看详情"
	if threadIdx > 0 {
		tip = fmt.Sprintf("回复 `展开` 查看全文，或 `/switch %d` 直接切入该群拍板", threadIdx)
	}
	for _, tg := range targets {
		go func(target OutboundTarget) {
			ck := chatKey(target.Channel, target.ChatID)
			summaryBlock := ""
			if rawSummary != "" {
				summaryBlock = "\n\n" + b.prepareOutboundTextForThread(ck, threadID, rawSummary)
			}
			b.sendReply(target, title, fmt.Sprintf("%s%s\n\n%s", header, summaryBlock, tip))
		}(tg)
	}
}

// NotifyScheduledResult pushes a completed scheduled task report (and any linked
// images or auto-rendered HTML previews) to active mobile IM chats (WeChat / Feishu).
func (b *Bridge) NotifyScheduledResult(title, text string) {
	if strings.TrimSpace(text) == "" {
		return
	}
	b.mu.Lock()
	targets := b.collectActiveLastTargetsLocked()
	b.mu.Unlock()

	if len(targets) == 0 {
		return
	}
	mediaItems := extractFileLinksFromText(text)
	for _, target := range targets {
		go func(tg OutboundTarget) {
			b.sendReply(tg, title, b.prepareOutboundText(chatKey(tg.Channel, tg.ChatID), text))
			if len(mediaItems) > 0 {
				b.sendMediaItems(tg, mediaItems)
			}
		}(target)
	}
}
