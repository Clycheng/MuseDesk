package channel

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

var (
	fileLinkRe          = regexp.MustCompile(`file://([^\s)"'<>]+)`)
	channelClientMsgSeq atomic.Uint64
)

type outboundMediaItem struct {
	Path     string
	Name     string
	MimeType string
}

// ThreadInfo is a lightweight view of an orchestrator thread exposed to IM channels.
type ThreadInfo struct {
	ID      string
	Type    string // "dm" | "group"
	Name    string
	AgentID string
	Engine  string
}

// HostBackend decouples Channel Bridge from Orchestrator internals so both remain cleanly testable.
type HostBackend interface {
	ListChannelThreads() []ThreadInfo
	FormatQuotasSummary() string
	HandleIncoming(ctx context.Context, raw []byte)
}

type pendingReply struct {
	target    OutboundTarget
	threadID  string
	agentName string
	engine    string
	buf       strings.Builder
	media     []outboundMediaItem
	startedAt time.Time
}

type pendingApproval struct {
	threadID  string
	requestID string
	command   string
	target    OutboundTarget
}

// Bridge routes inbound IM messages (WeChat ClawBot, Feishu, etc.) into the local
// MuseDesk Orchestrator and streams completed replies & approval prompts back to mobile IM.
type Bridge struct {
	mu            sync.Mutex
	baseDir       string
	store         *ConfigStore
	cfg           *ChannelsConfig
	backend       HostBackend
	adapters      map[ChannelKind]Adapter
	ctx           context.Context
	cancel        context.CancelFunc
	pending       map[string]*pendingReply     // threadID -> active IM reply collector
	approvals     map[string]*pendingApproval  // chatKey -> pending approval prompt
	webURL        string                       // normalized web console URL for summary footers
	cachedDetails map[string]detailsCacheEntry // chatKey -> latest collapsed details (in-memory, bounded)
	onStatusPush  func(snapshot map[string]any)
}

func NewBridge(baseDir string, backend HostBackend, onStatusPush func(map[string]any)) *Bridge {
	store := NewConfigStore(baseDir)
	cfg, err := store.Load()
	if err != nil {
		cfg = &ChannelsConfig{ChatBindings: map[string]string{}}
	}
	return &Bridge{
		baseDir:       baseDir,
		store:         store,
		cfg:           cfg,
		backend:       backend,
		adapters:      map[ChannelKind]Adapter{},
		pending:       map[string]*pendingReply{},
		approvals:     map[string]*pendingApproval{},
		cachedDetails: map[string]detailsCacheEntry{},
		onStatusPush:  onStatusPush,
	}
}

func (b *Bridge) Start(ctx context.Context) {
	b.mu.Lock()
	b.ctx, b.cancel = context.WithCancel(ctx)
	b.mu.Unlock()
	b.rebuildAdaptersLocked(true)
}

func (b *Bridge) Stop() {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, a := range b.adapters {
		a.Stop()
	}
	if b.cancel != nil {
		b.cancel()
	}
}

func (b *Bridge) rebuildAdaptersLocked(startNow bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, a := range b.adapters {
		a.Stop()
	}
	b.adapters = map[ChannelKind]Adapter{}

	wx := NewWeixinAdapter(b.cfg.Weixin, func(cursor string) {
		b.mu.Lock()
		b.cfg.Weixin.UpdatesCursor = cursor
		_ = b.store.Save(b.cfg)
		b.mu.Unlock()
	})
	fs := NewFeishuAdapter(b.cfg.Feishu)

	b.adapters[KindWeixin] = wx
	b.adapters[KindFeishu] = fs

	if startNow && b.ctx != nil {
		for _, a := range b.adapters {
			_ = a.Start(b.ctx, b.handleInbound)
		}
	}
}

func (b *Bridge) Snapshot() map[string]any {
	b.mu.Lock()
	defer b.mu.Unlock()
	statuses := make([]ChannelStatus, 0, 2)
	for _, k := range []ChannelKind{KindWeixin, KindFeishu} {
		if a, ok := b.adapters[k]; ok {
			st := a.Status()
			st.BoundThreadID = b.cfg.DefaultThreadID
			statuses = append(statuses, st)
		}
	}
	return map[string]any{
		"defaultThreadId": b.cfg.DefaultThreadID,
		"channels":        statuses,
		"feishu": map[string]any{
			"enabled":      b.cfg.Feishu.Enabled,
			"appId":        b.cfg.Feishu.AppID,
			"hasAppSecret": b.cfg.Feishu.AppSecret != "",
			"domain":       b.cfg.Feishu.Domain,
		},
		"weixin": map[string]any{
			"enabled":  b.cfg.Weixin.Enabled,
			"loggedIn": b.cfg.Weixin.BotToken != "",
			"botId":    b.cfg.Weixin.BotID,
			"userId":   b.cfg.Weixin.UserID,
			"baseUrl":  normalizedBaseURL(b.cfg.Weixin.BaseURL),
		},
	}
}

func (b *Bridge) pushStatus() {
	if b.onStatusPush != nil {
		b.onStatusPush(b.Snapshot())
	}
}

func (b *Bridge) ConfigureFeishu(enabled bool, appID, appSecret, domain string) error {
	b.mu.Lock()
	b.cfg.Feishu.Enabled = enabled
	if strings.TrimSpace(appID) != "" {
		b.cfg.Feishu.AppID = strings.TrimSpace(appID)
	}
	if strings.TrimSpace(appSecret) != "" {
		b.cfg.Feishu.AppSecret = strings.TrimSpace(appSecret)
	}
	if strings.TrimSpace(domain) != "" {
		b.cfg.Feishu.Domain = strings.TrimSpace(domain)
	}
	err := b.store.Save(b.cfg)
	b.mu.Unlock()
	if err != nil {
		return err
	}
	b.rebuildAdaptersLocked(true)
	b.pushStatus()
	return nil
}

func (b *Bridge) ApplyWeixinLogin(res *WeixinQRStatus) error {
	if res == nil || res.BotToken == "" {
		return fmt.Errorf("missing weixin bot token")
	}
	b.mu.Lock()
	b.cfg.Weixin.Enabled = true
	b.cfg.Weixin.BotToken = res.BotToken
	b.cfg.Weixin.BotID = res.ILinkBotID
	b.cfg.Weixin.UserID = res.ILinkUserID
	if res.BaseURL != "" {
		b.cfg.Weixin.BaseURL = res.BaseURL
	}
	err := b.store.Save(b.cfg)
	b.mu.Unlock()
	if err != nil {
		return err
	}
	b.rebuildAdaptersLocked(true)
	b.pushStatus()
	return nil
}

func (b *Bridge) SetWeixinEnabled(enabled bool, logout bool) error {
	b.mu.Lock()
	b.cfg.Weixin.Enabled = enabled
	if logout {
		b.cfg.Weixin.BotToken = ""
		b.cfg.Weixin.BotID = ""
		b.cfg.Weixin.UserID = ""
		b.cfg.Weixin.UpdatesCursor = ""
	}
	err := b.store.Save(b.cfg)
	b.mu.Unlock()
	if err != nil {
		return err
	}
	b.rebuildAdaptersLocked(true)
	b.pushStatus()
	return nil
}

func (b *Bridge) SetDefaultThread(threadID string) error {
	b.mu.Lock()
	b.cfg.DefaultThreadID = strings.TrimSpace(threadID)
	err := b.store.Save(b.cfg)
	b.mu.Unlock()
	if err != nil {
		return err
	}
	b.pushStatus()
	return nil
}

func chatKey(kind ChannelKind, chatID string) string {
	return string(kind) + ":" + chatID
}

func (b *Bridge) resolveThreadForChat(kind ChannelKind, chatID string) (*ThreadInfo, []ThreadInfo) {
	threads := b.backend.ListChannelThreads()
	if len(threads) == 0 {
		return nil, nil
	}
	b.mu.Lock()
	boundID := b.cfg.ChatBindings[chatKey(kind, chatID)]
	if boundID == "" {
		boundID = b.cfg.DefaultThreadID
	}
	b.mu.Unlock()

	for i := range threads {
		if threads[i].ID == boundID {
			return &threads[i], threads
		}
	}
	return &threads[0], threads
}

func (b *Bridge) sendReply(target OutboundTarget, title, text string) {
	b.mu.Lock()
	adapter := b.adapters[target.Channel]
	b.mu.Unlock()
	if adapter == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := adapter.SendText(ctx, target, title, text); err != nil {
		slog.Warn("channel send reply failed", "channel", target.Channel, "err", err)
	}
}

func (b *Bridge) sendMediaItems(target OutboundTarget, items []outboundMediaItem) {
	b.mu.Lock()
	adapter := b.adapters[target.Channel]
	b.mu.Unlock()
	if adapter == nil || len(items) == 0 {
		return
	}
	seen := map[string]bool{}
	sent := 0
	for _, it := range items {
		p := strings.TrimSpace(it.Path)
		if p == "" || seen[p] || sent >= 4 {
			continue
		}
		seen[p] = true
		if isBlockedChannelFilePath(p) {
			continue
		}
		st, err := os.Stat(p)
		if err != nil || st.IsDir() || st.Size() <= 0 || st.Size() > maxChannelMediaBytes {
			continue
		}
		// If this is a local HTML file, render a visual PNG preview first (best-effort)
		// so mobile IM users (WeChat / Feishu) immediately see the rendered page in chat.
		if isHTMLFilePath(p) {
			if pngPath, cleanup, rerr := renderHTMLPreviewPNG(context.Background(), p); rerr == nil && pngPath != "" {
				previewName := strings.TrimSuffix(filepath.Base(p), filepath.Ext(p)) + "-preview.png"
				pctx, pcancel := context.WithTimeout(context.Background(), 30*time.Second)
				if perr := adapter.SendMedia(pctx, target, pngPath, previewName, "image/png"); perr != nil {
					slog.Warn("channel send html preview failed", "channel", target.Channel, "path", p, "err", perr)
				}
				pcancel()
				if cleanup != nil {
					cleanup()
				}
			}
		}

		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		err = adapter.SendMedia(ctx, target, p, it.Name, it.MimeType)
		cancel()
		if err != nil {
			slog.Warn("channel send media failed", "channel", target.Channel, "path", p, "err", err)
		} else {
			sent++
		}
	}
}

func isBlockedChannelFilePath(cleanPath string) bool {
	low := strings.ToLower(filepath.ToSlash(cleanPath))
	base := strings.ToLower(filepath.Base(cleanPath))
	if base == ".env" || strings.HasPrefix(base, ".env.") || base == "node.json" || base == "channels.json" ||
		base == "id_rsa" || base == "id_ed25519" {
		return true
	}
	ext := strings.ToLower(filepath.Ext(base))
	if ext == ".pem" || ext == ".key" || ext == ".p12" || ext == ".pfx" {
		return true
	}
	for _, seg := range []string{"/.ssh/", "/.aws/", "/.gnupg/", "/.kube/"} {
		if strings.Contains(low, seg) {
			return true
		}
	}
	return false
}

func extractFileLinksFromText(text string) []outboundMediaItem {
	matches := fileLinkRe.FindAllStringSubmatch(text, 8)
	if len(matches) == 0 {
		return nil
	}
	out := make([]outboundMediaItem, 0, len(matches))
	for _, m := range matches {
		if len(m) < 2 {
			continue
		}
		p := strings.SplitN(strings.TrimSpace(m[1]), "#", 2)[0]
		if !filepath.IsAbs(p) {
			continue
		}
		// Only auto-echo images, rendered HTML previews, and common deliverable documents
		// (avoid echoing every .go/.ts source link in prose!)
		ext := strings.ToLower(filepath.Ext(p))
		switch ext {
		case ".png", ".jpg", ".jpeg", ".webp", ".gif", ".html", ".htm", ".pdf", ".zip", ".csv", ".xlsx", ".docx", ".pptx":
			out = append(out, outboundMediaItem{Path: p, Name: filepath.Base(p)})
		}
	}
	return out
}

func (b *Bridge) dispatchToOrchestrator(envType, threadID, agentID string, body map[string]any) {
	raw, _ := json.Marshal(map[string]any{
		"v":        1,
		"type":     envType,
		"threadId": threadID,
		"agentId":  agentID,
		"ts":       time.Now().UnixMilli(),
		"body":     body,
	})
	ctx := b.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	b.backend.HandleIncoming(ctx, raw)
}

func (b *Bridge) handleInbound(msg InboundMessage) {
	target := OutboundTarget{
		Channel:      msg.Channel,
		ChatID:       msg.ChatID,
		ContextToken: msg.ContextToken,
		ReplyToID:    msg.MessageID,
	}
	if msg.ChatID != "" {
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
	text := strings.TrimSpace(msg.Text)
	if text == "" && len(msg.Attachments) == 0 {
		return
	}
	key := chatKey(msg.Channel, msg.ChatID)

	// 1. Check if there is a pending permission approval for this chat
	lower := strings.ToLower(text)
	b.mu.Lock()
	pa := b.approvals[key]
	b.mu.Unlock()
	if pa != nil && text != "" {
		isAllow := lower == "y" || lower == "yes" || lower == "1" || text == "允许" || text == "同意"
		isDeny := lower == "n" || lower == "no" || lower == "2" || text == "拒绝" || text == "取消"
		if isAllow || isDeny {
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
			return
		}
	}

	// 2. Built-in slash commands
	if strings.HasPrefix(text, "/") && len(msg.Attachments) == 0 {
		b.handleSlashCommand(target, key, text)
		return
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

	b.mu.Lock()
	b.pending[cur.ID] = &pendingReply{
		target:    target,
		threadID:  cur.ID,
		agentName: cur.Name,
		engine:    cur.Engine,
		startedAt: time.Now(),
	}
	b.mu.Unlock()

	sendBody := map[string]any{
		"text":        text,
		"clientMsgId": fmt.Sprintf("ch_%d_%d", time.Now().UnixMilli(), channelClientMsgSeq.Add(1)),
	}
	if len(msg.Attachments) > 0 {
		sendBody["attachments"] = msg.Attachments
	}
	b.dispatchToOrchestrator("thread.send", cur.ID, "", sendBody)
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
			"- `/more` 展开最近一条回复的完整详情",
			"- `/stop` 立即中断当前生成",
			"- 遇到审批卡片时，回复 `允许`（或 `y`）/ `拒绝`（或 `n`）",
		}, "\n"))

	case "/agents", "/list":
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

	case "/switch":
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
		_ = b.store.Save(b.cfg)
		b.mu.Unlock()
		b.sendReply(target, "已切换会话", fmt.Sprintf("当前已绑定 **%s**（%s），直接发消息即可继续。", matched.Name, matched.Engine))

	case "/use":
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

	case "/quota":
		summary := b.backend.FormatQuotasSummary()
		b.sendReply(target, "实时引擎额度", summary)

	case "/more":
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
	case "text.delta":
		if delta, _ := env.Body["delta"].(string); delta != "" {
			p.buf.WriteString(delta)
		}
		b.mu.Unlock()

	case "attachments.added":
		if rawList, ok := env.Body["attachments"]; ok {
			if rawBytes, err := json.Marshal(rawList); err == nil {
				var atts []struct {
					LocalPath string `json:"localPath"`
					Name      string `json:"name"`
					MimeType  string `json:"mimeType"`
				}
				if json.Unmarshal(rawBytes, &atts) == nil {
					for _, a := range atts {
						if a.LocalPath != "" {
							p.media = append(p.media, outboundMediaItem{
								Path:     a.LocalPath,
								Name:     a.Name,
								MimeType: a.MimeType,
							})
						}
					}
				}
			}
		}
		b.mu.Unlock()

	case "permission.requested":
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

	case "error":
		msg, _ := env.Body["message"].(string)
		target := p.target
		title := p.agentName
		delete(b.pending, env.ThreadID)
		b.mu.Unlock()
		if msg != "" {
			go b.sendReply(target, title, "⚠️ "+msg)
		}

	case "turn.completed":
		replyText := strings.TrimSpace(p.buf.String())
		target := p.target
		title := p.agentName
		if p.engine != "" {
			title = fmt.Sprintf("%s · %s", p.agentName, p.engine)
		}
		mediaItems := append([]outboundMediaItem(nil), p.media...)
		mediaItems = append(mediaItems, extractFileLinksFromText(replyText)...)
		delete(b.pending, env.ThreadID)
		b.mu.Unlock()
		go func() {
			if replyText != "" {
				b.sendReply(target, title, b.prepareOutboundText(chatKey(target.Channel, target.ChatID), replyText))
			}
			if len(mediaItems) > 0 {
				b.sendMediaItems(target, mediaItems)
			}
		}()

	default:
		b.mu.Unlock()
	}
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
