package channel

import (
	"fmt"
	"strings"
	"time"
)

func (b *Bridge) recordLastTarget(msg InboundMessage) {
	if msg.ChatID == "" {
		return
	}
	b.mu.Lock()
	if b.cfg.LastTargets == nil {
		b.cfg.LastTargets = map[string]OutboundTarget{}
	}
	b.cfg.LastTargets[string(msg.Channel)] = OutboundTarget{
		Channel:      msg.Channel,
		ChatID:       msg.ChatID,
		ContextToken: msg.ContextToken,
	}
	_ = b.store.Save(b.cfg)
	b.mu.Unlock()
}

func (b *Bridge) tryHandlePendingApproval(target OutboundTarget, key string, msg InboundMessage, text string) bool {
	if text == "" {
		return false
	}
	b.mu.Lock()
	pa := b.approvals[key]
	b.mu.Unlock()
	if pa == nil {
		return false
	}
	// Hard voice safety red line: NEVER allow voice input to approve a pending permission.
	if msg.IsVoice && isVoiceApprovalAttempt(text) {
		b.sendReply(target, "MuseDesk 安全红线", VoiceApprovalRefusedNotice)
		return true
	}
	lower := strings.ToLower(text)
	isAllow := !msg.IsVoice && (lower == "y" || lower == "yes" || lower == "1" || text == "允许" || text == "同意" || text == "批准")
	isDeny := lower == "n" || lower == "no" || lower == "2" || text == "拒绝" || text == "取消"
	if !isAllow && !isDeny {
		return false
	}
	b.mu.Lock()
	delete(b.approvals, key)
	b.mu.Unlock()
	b.dispatchToOrchestrator("permission.answer", pa.threadID, "", map[string]any{
		"requestId": pa.requestID,
		"allow":     isAllow,
	})
	if isAllow {
		b.sendReply(target, "MuseDesk 审批", "✅ 已允许执行：`"+pa.command+"`")
	} else {
		b.sendReply(target, "MuseDesk 审批", "🛑 已拒绝执行：`"+pa.command+"`")
	}
	return true
}

func (b *Bridge) handleInbound(msg InboundMessage) {
	target := OutboundTarget{
		Channel:      msg.Channel,
		ChatID:       msg.ChatID,
		ContextToken: msg.ContextToken,
		ReplyToID:    msg.MessageID,
	}
	b.recordLastTarget(msg)
	if msg.Notice != "" {
		b.sendReply(target, "MuseDesk", msg.Notice)
		return
	}
	text := strings.TrimSpace(msg.Text)
	if text == "" && len(msg.Attachments) == 0 {
		return
	}
	key := chatKey(msg.Channel, msg.ChatID)

	// 1. Check if there is a pending permission approval for this chat
	if b.tryHandlePendingApproval(target, key, msg, text) {
		return
	}

	// 2. Built-in slash commands & exact short Chinese detail-expansion commands
	if len(msg.Attachments) == 0 {
		if strings.HasPrefix(text, "/") {
			b.handleSlashCommand(target, key, text)
			return
		}
		if isExpandDetailsCommand(text) {
			b.handleMoreCommand(target, key)
			return
		}
		if b.handleVoiceReplyCommand(target, key, text) || b.handleMediaPageCommand(target, key, text) {
			return
		}
	}

	// 3. Normal prompt (with optional inbound images/files) -> dispatch to bound MuseDesk thread
	cur, _ := b.resolveThreadForChat(msg.Channel, msg.ChatID)
	if cur == nil {
		b.sendReply(target, "MuseDesk", "当前主机还没有 Agent，请先在工作台创建一个 Agent 后再发消息。")
		return
	}
	if text == "" && len(msg.Attachments) > 0 {
		text = "请查看并分析我发来的图片/文件。"
	}

	now := time.Now()
	b.mu.Lock()
	b.pending[cur.ID] = &pendingReply{
		target:       target,
		threadID:     cur.ID,
		agentName:    cur.Name,
		engine:       cur.Engine,
		isGroup:      cur.Type == "group",
		voiceOrigin:  msg.IsVoice,
		startedAt:    now,
		lastActiveAt: now,
	}
	b.mu.Unlock()

	sendBody := map[string]any{
		"text":        text,
		"clientMsgId": fmt.Sprintf("ch_%d_%d", time.Now().UnixMilli(), channelClientMsgSeq.Add(1)),
	}
	if msg.IsVoice {
		sendBody["voiceOrigin"] = true
	}
	if len(msg.Attachments) > 0 {
		sendBody["attachments"] = msg.Attachments
	}
	b.dispatchToOrchestrator("thread.send", cur.ID, "", sendBody)
}
