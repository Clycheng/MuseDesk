package channel

import (
	"fmt"
	"strconv"
	"strings"
)

func (b *Bridge) handleSlashAgents(target OutboundTarget) {
	cur, threads := b.resolveThreadForChat(target.Channel, target.ChatID)
	if len(threads) == 0 {
		b.sendReply(target, "MuseDesk", "暂无 Agent，请先在工作台创建。")
		return
	}
	var sb strings.Builder
	for i, th := range threads {
		mark := "  "
		if cur != nil && th.ID == cur.ID {
			mark = "👉 "
		}
		tag := th.Engine
		if th.Type == "group" {
			tag = "群聊"
		}
		fmt.Fprintf(&sb, "%s%d. %s [%s]\n", mark, i+1, th.Name, tag)
	}
	sb.WriteString("\n回复 `/switch 序号` 即可切换。")
	b.sendReply(target, "当前主机 Agent 列表", sb.String())
}

func (b *Bridge) handleSlashSwitch(target OutboundTarget, key, arg string) {
	_, threads := b.resolveThreadForChat(target.Channel, target.ChatID)
	if len(threads) == 0 || arg == "" {
		b.sendReply(target, "MuseDesk", "用法：`/switch 1` 或 `/switch Agent名称`")
		return
	}
	var matched *ThreadInfo
	if n, err := strconv.Atoi(arg); err == nil && n >= 1 && n <= len(threads) {
		matched = &threads[n-1]
	} else {
		q := strings.ToLower(arg)
		for i := range threads {
			if strings.Contains(strings.ToLower(threads[i].Name), q) {
				matched = &threads[i]
				break
			}
		}
	}
	if matched == nil {
		b.sendReply(target, "MuseDesk", "未找到匹配的 Agent："+arg)
		return
	}
	b.mu.Lock()
	b.cfg.ChatBindings[key] = matched.ID
	delete(b.cachedDetails, key)
	delete(b.cachedMedia, key)
	delete(b.lastDetailThreadID, key)
	_ = b.store.Save(b.cfg)
	b.mu.Unlock()
	b.sendReply(target, "已切换会话", fmt.Sprintf("当前已绑定 **%s**（%s），直接发消息即可继续。", matched.Name, matched.Engine))
}

func (b *Bridge) handleSlashUse(target OutboundTarget, arg string) {
	eng := strings.ToLower(strings.TrimSpace(arg))
	if eng != "claude" && eng != "codex" && eng != "antigravity" {
		b.sendReply(target, "MuseDesk", "用法：`/use claude`、`/use codex` 或 `/use antigravity`")
		return
	}
	cur, _ := b.resolveThreadForChat(target.Channel, target.ChatID)
	if cur == nil || cur.AgentID == "" {
		b.sendReply(target, "MuseDesk", "当前会话不是单聊 Agent，无法直接切换引擎。")
		return
	}
	b.dispatchToOrchestrator("agent.switchEngine", cur.ID, cur.AgentID, map[string]any{
		"engine": eng,
	})
	b.sendReply(target, "引擎已热切换", fmt.Sprintf("**%s** 已切换至 `%s`，原有上下文完整保留。", cur.Name, eng))
}

func (b *Bridge) handleSlashCommand(target OutboundTarget, key, text string) {
	fields := strings.Fields(text)
	cmd := strings.ToLower(fields[0])
	arg := strings.TrimSpace(strings.TrimPrefix(text, fields[0]))

	switch cmd {
	case "/help", "/start":
		b.sendReply(target, "MuseDesk 快捷指令", strings.Join([]string{
			"直接发消息即可指挥你电脑上的 AI Agent（会话与网页端实时同步）：",
			"- `/agents` 查看全部 Agent / 群聊",
			"- `/switch <序号或名称>` 切换当前对话",
			"- `/use claude | codex | antigravity` 热切换 AI 引擎",
			"- `/quota` 查看各引擎实时剩余额度",
			"- `/more` 或回复 `展开`/`详情` 展开最近一条回复的完整详情",
			"- 回复 `语音回复开`/`语音回复关`/`语音回复自动` 切换微信本地语音摘要卡片",
			"- `/stop` 立即中断当前生成",
			"- 遇到审批卡片时，回复 `允许`（或 `y`）/ `拒绝`（或 `n`）",
		}, "\n"))
	case "/agents", "/list":
		b.handleSlashAgents(target)
	case "/switch":
		b.handleSlashSwitch(target, key, arg)
	case "/use":
		b.handleSlashUse(target, arg)
	case "/quota":
		b.sendReply(target, "实时引擎额度", b.backend.FormatQuotasSummary())
	case "/more", "/detail":
		b.handleMoreCommand(target, key)
	case "/stop":
		cur, _ := b.resolveThreadForChat(target.Channel, target.ChatID)
		if cur == nil {
			return
		}
		b.dispatchToOrchestrator("turn.interrupt", cur.ID, "", map[string]any{"threadId": cur.ID})
		b.mu.Lock()
		delete(b.pending, cur.ID)
		b.mu.Unlock()
		b.sendReply(target, "MuseDesk", "⏹ 已中断当前执行。")
	default:
		b.sendReply(target, "MuseDesk", "未知指令，发送 `/help` 查看支持的快捷指令。")
	}
}
