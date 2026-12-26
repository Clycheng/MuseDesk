package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

// AttachChannelBridge binds the local mobile IM Channel Bridge (WeChat ClawBot & Feishu)
// to this Orchestrator so IM chats share the exact same unified local session ledger.
func (o *Orchestrator) AttachChannelBridge(b *channel.Bridge) {
	o.mu.Lock()
	o.channelBridge = b
	o.mu.Unlock()
}

// ListChannelThreads implements channel.HostBackend.
func (o *Orchestrator) ListChannelThreads() []channel.ThreadInfo {
	o.mu.Lock()
	defer o.mu.Unlock()
	out := make([]channel.ThreadInfo, 0, len(o.threads))
	for _, th := range o.threads {
		name := th.Name
		eng := ""
		if th.Type == "dm" && th.AgentID != "" {
			if ag, ok := o.agents[th.AgentID]; ok {
				name = ag.Name
				eng = o.engineDisplayNameLocked(ag.Engine)
			}
		}
		if name == "" {
			name = th.ID
		}
		out = append(out, channel.ThreadInfo{
			ID:      th.ID,
			Type:    th.Type,
			Name:    name,
			AgentID: th.AgentID,
			Engine:  eng,
		})
	}
	return out
}

// FormatQuotasSummary implements channel.HostBackend.
func (o *Orchestrator) FormatQuotasSummary() string {
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.lastQuotas) == 0 {
		return "暂无实时额度缓存，请在工作台点击顶部灵动岛刷新一次。"
	}
	var sb strings.Builder
	for _, id := range o.driverOrderLocked() {
		q, ok := o.lastQuotas[id]
		if !ok || q == nil {
			continue
		}
		if len(q.Buckets) > 0 {
			b := q.Buckets[0]
			left := 100 - b.UsedPercent
			if left < 0 {
				left = 0
			}
			fmt.Fprintf(&sb, "- **%s**：剩余 %.0f%%（%s）\n", o.engineDisplayNameLocked(id), left, b.Window)
		} else if !protocol.IsBuiltinEngineID(id) {
			state := "就绪"
			if !q.LoggedIn {
				state = "未就绪"
			}
			fmt.Fprintf(&sb, "- **%s**（API）：%s · 今日 %d 条\n", o.engineDisplayNameLocked(id), state, q.TodayMessages)
		}
	}
	if sb.Len() == 0 {
		return "当前暂无可展示的额度数据。"
	}
	return strings.TrimSpace(sb.String())
}

func (o *Orchestrator) sendChannelsSnapshot(replyType string, extra map[string]any) {
	o.mu.Lock()
	b := o.channelBridge
	o.mu.Unlock()
	if b == nil {
		o.sendEnv(replyType, "", "", map[string]any{"ok": false, "error": "通道模块未初始化"})
		return
	}
	body := b.Snapshot()
	body["ok"] = true
	for k, v := range extra {
		body[k] = v
	}
	o.sendEnv(replyType, "", "", body)
}

func (o *Orchestrator) handleChannelsStatus() {
	o.sendChannelsSnapshot("channels.status.result", nil)
}

func (o *Orchestrator) handleChannelsFeishuSave(enabled bool, appID, appSecret, domain string) {
	o.mu.Lock()
	b := o.channelBridge
	o.mu.Unlock()
	if b == nil {
		o.sendEnv("channels.feishu.result", "", "", map[string]any{"ok": false, "error": "通道模块未初始化"})
		return
	}
	if err := b.ConfigureFeishu(enabled, appID, appSecret, domain); err != nil {
		o.sendEnv("channels.feishu.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.sendChannelsSnapshot("channels.feishu.result", nil)
}

func (o *Orchestrator) handleChannelsWeixinQR(baseURL string) {
	ctx, cancel := context.WithTimeout(context.Background(), 18*time.Second)
	defer cancel()
	qr, err := channel.FetchWeixinQRCode(ctx, baseURL)
	if err != nil {
		o.sendEnv("channels.weixin.qr.result", "", "", map[string]any{
			"ok":    false,
			"error": err.Error(),
		})
		return
	}
	o.sendEnv("channels.weixin.qr.result", "", "", map[string]any{
		"ok":           true,
		"qrcode":       qr.QRCode,
		"qrcodeImgUrl": qr.QRImageURL,
		"baseUrl":      qr.BaseURL,
	})
}

func (o *Orchestrator) handleChannelsWeixinPoll(baseURL, qrcode string) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	st, err := channel.PollWeixinQRStatus(ctx, baseURL, qrcode)
	if err != nil {
		o.sendEnv("channels.weixin.poll.result", "", "", map[string]any{
			"ok":    false,
			"error": err.Error(),
		})
		return
	}
	extra := map[string]any{
		"status":      st.Status,
		"ilinkBotId":  st.ILinkBotID,
		"ilinkUserId": st.ILinkUserID,
	}
	if st.Status == "confirmed" && st.BotToken != "" {
		o.mu.Lock()
		b := o.channelBridge
		o.mu.Unlock()
		if b != nil {
			if err := b.ApplyWeixinLogin(st); err != nil {
				o.sendEnv("channels.weixin.poll.result", "", "", map[string]any{"ok": false, "error": err.Error()})
				return
			}
		}
	}
	o.sendChannelsSnapshot("channels.weixin.poll.result", extra)
}

func (o *Orchestrator) handleChannelsWeixinToggle(enabled, logout bool) {
	o.mu.Lock()
	b := o.channelBridge
	o.mu.Unlock()
	if b == nil {
		o.sendEnv("channels.status.result", "", "", map[string]any{"ok": false, "error": "通道模块未初始化"})
		return
	}
	if err := b.SetWeixinEnabled(enabled, logout); err != nil {
		o.sendEnv("channels.status.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.sendChannelsSnapshot("channels.status.result", nil)
}

func (o *Orchestrator) handleChannelsSetDefaultThread(threadID string) {
	o.mu.Lock()
	b := o.channelBridge
	o.mu.Unlock()
	if b == nil {
		return
	}
	_ = b.SetDefaultThread(threadID)
	o.sendChannelsSnapshot("channels.status.result", nil)
}
