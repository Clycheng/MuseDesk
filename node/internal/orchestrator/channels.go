package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type weixinQRPollFlight struct {
	done chan struct{}
	st   *channel.WeixinQRStatus
	err  error
}

var (
	weixinQRPollTimeout  = 40 * time.Second
	pollWeixinQRStatusFn = channel.PollWeixinQRStatus
	weixinQRPollMu       sync.Mutex
	weixinQRPollFlights  = map[string]*weixinQRPollFlight{}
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
	type rawThread struct {
		info          channel.ThreadInfo
		workspaceID   string
		workspacePath string
	}
	o.mu.Lock()
	raw := make([]rawThread, 0, len(o.threads))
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
		raw = append(raw, rawThread{
			info: channel.ThreadInfo{
				ID:      th.ID,
				Type:    th.Type,
				Name:    name,
				AgentID: th.AgentID,
				Engine:  eng,
			},
			workspaceID:   strings.TrimSpace(th.WorkspaceID),
			workspacePath: strings.TrimSpace(th.WorkspacePath),
		})
	}
	o.mu.Unlock()

	sort.Slice(raw, func(i, j int) bool {
		return raw[i].info.ID < raw[j].info.ID
	})

	out := make([]channel.ThreadInfo, 0, len(raw))
	for _, item := range raw {
		wsName := ""
		if storage.IsGeneralWorkspaceID(item.workspaceID) {
			wsName = "通用空间"
		} else if row := o.resolveWorkspaceRowForThread(item.info.ID, item.workspacePath); row != nil && strings.TrimSpace(row.Name) != "" {
			wsName = strings.TrimSpace(row.Name)
		} else if item.workspacePath != "" {
			base := filepath.Base(item.workspacePath)
			if base != "" && base != "." && base != "/" {
				wsName = base
			}
		}
		item.info.WorkspaceName = wsName
		out = append(out, item.info)
	}
	return out
}

// GetLatestAssistantMessage implements channel.HostBackend.
// Strictly scoped to the exact threadID (zero cross-thread or cross-workspace lookup).
func (o *Orchestrator) GetLatestAssistantMessage(threadID string) (string, bool) {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return "", false
	}
	o.mu.Lock()
	if th, ok := o.threads[tid]; ok && th != nil {
		for i := len(th.Messages) - 1; i >= 0; i-- {
			m := th.Messages[i]
			if m.From != "" && m.From != "user" && m.From != "system" && strings.TrimSpace(m.Text) != "" {
				o.mu.Unlock()
				return m.Text, true
			}
		}
	}
	store := o.store
	o.mu.Unlock()
	if store != nil {
		return store.GetLatestAssistantMessage(tid)
	}
	return "", false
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

func (o *Orchestrator) pollWeixinQRSingleFlight(baseURL, qrcode string) (*channel.WeixinQRStatus, error) {
	key := fmt.Sprintf("%p|%s", o, qrcode)
	weixinQRPollMu.Lock()
	if existing, ok := weixinQRPollFlights[key]; ok {
		weixinQRPollMu.Unlock()
		<-existing.done
		return existing.st, existing.err
	}
	flight := &weixinQRPollFlight{done: make(chan struct{})}
	weixinQRPollFlights[key] = flight
	weixinQRPollMu.Unlock()

	defer func() {
		weixinQRPollMu.Lock()
		delete(weixinQRPollFlights, key)
		weixinQRPollMu.Unlock()
		close(flight.done)
	}()

	ctx, cancel := context.WithTimeout(context.Background(), weixinQRPollTimeout)
	defer cancel()
	st, err := pollWeixinQRStatusFn(ctx, baseURL, qrcode)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			st = &channel.WeixinQRStatus{Status: "wait", BaseURL: baseURL}
			err = nil
		}
	}
	if err == nil && st != nil && st.Status == "confirmed" {
		if strings.TrimSpace(st.BotToken) == "" {
			err = fmt.Errorf("微信确认登录成功但未返回有效 bot_token，请刷新二维码重试")
		} else {
			o.mu.Lock()
			b := o.channelBridge
			o.mu.Unlock()
			if b != nil {
				if applyErr := b.ApplyWeixinLogin(st); applyErr != nil {
					err = applyErr
				}
			}
		}
	}
	flight.st = st
	flight.err = err
	return st, err
}

func (o *Orchestrator) handleChannelsWeixinPoll(baseURL, qrcode string) {
	cleanQR := strings.TrimSpace(qrcode)
	if cleanQR == "" {
		o.sendEnv("channels.weixin.poll.result", "", "", map[string]any{
			"ok":     false,
			"qrcode": "",
			"error":  "缺少微信二维码标识，请重新生成二维码",
		})
		return
	}
	st, err := o.pollWeixinQRSingleFlight(baseURL, cleanQR)
	if err != nil {
		resp := map[string]any{
			"ok":     false,
			"qrcode": cleanQR,
			"error":  err.Error(),
		}
		if st != nil && st.Status != "" {
			resp["status"] = st.Status
		}
		o.sendEnv("channels.weixin.poll.result", "", "", resp)
		return
	}
	if st == nil {
		st = &channel.WeixinQRStatus{Status: "wait"}
	}
	extra := map[string]any{
		"qrcode":      cleanQR,
		"status":      st.Status,
		"ilinkBotId":  st.ILinkBotID,
		"ilinkUserId": st.ILinkUserID,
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
