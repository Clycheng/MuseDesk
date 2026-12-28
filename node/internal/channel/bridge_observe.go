package channel

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// ObserveEnvelope listens to Orchestrator outbound envelopes to deliver AI replies
// and permission approval prompts back to the originating IM channel.
func (b *Bridge) ObserveEnvelope(env protocol.Envelope) {
	if env.Type != "agent.event" || env.ThreadID == "" {
		return
	}
	kind, _ := env.Body["kind"].(string)
	b.mu.Lock()
	p := b.pending[env.ThreadID]
	if p == nil {
		b.mu.Unlock()
		return
	}

	switch kind {
	case "message.delta", "text.delta":
		if delta, _ := env.Body["delta"].(string); delta != "" {
			p.buf.WriteString(delta)
			p.lastActiveAt = time.Now()
		}
		b.mu.Unlock()

	case "attachment.added", "attachments.added":
		p.media = appendOutboundAttachments(p.media, env.Body["attachments"])
		b.mu.Unlock()

	case "permission.requested":
		b.handlePermissionRequestedLocked(env, p)

	case "error":
		msg, _ := env.Body["message"].(string)
		target, title := p.target, p.agentName
		delete(b.pending, env.ThreadID)
		b.mu.Unlock()
		if msg != "" {
			go b.sendReply(target, title, "⚠️ "+msg)
		}

	case "turn.completed":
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
	mediaItems := append([]outboundMediaItem(nil), p.media...)
	mediaItems = append(mediaItems, extractFileLinksFromText(replyText)...)
	if isGroup && time.Since(p.lastActiveAt) < 5*time.Minute {
		p.buf.Reset()
		p.media = nil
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
			b.sendReply(target, title, b.prepareOutboundText(chatKey(target.Channel, target.ChatID), replyText))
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

// NotifyScheduledResult pushes a completed scheduled task report (and any linked
// images or auto-rendered HTML previews) to active mobile IM chats (WeChat / Feishu).
func (b *Bridge) NotifyScheduledResult(title, text string) {
	if strings.TrimSpace(text) == "" {
		return
	}
	b.mu.Lock()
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
