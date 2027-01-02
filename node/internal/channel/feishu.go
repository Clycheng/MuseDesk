package channel

import (
	"context"
	"log/slog"
	"regexp"
	"strings"
	"sync"
	"time"

	lark "github.com/larksuite/oapi-sdk-go/v3"
	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	"github.com/larksuite/oapi-sdk-go/v3/event/dispatcher"
	larkim "github.com/larksuite/oapi-sdk-go/v3/service/im/v1"
	larkws "github.com/larksuite/oapi-sdk-go/v3/ws"
)

var feishuMentionPlaceholderRe = regexp.MustCompile(`@_user_\d+\s*`)

// FeishuAdapter connects musedesk-node to Feishu/Lark via official outbound WebSocket
// long-connection (zero public IP, zero webhook URL, native interactive Markdown cards).
type FeishuAdapter struct {
	mu        sync.RWMutex
	cfg       FeishuConfig
	state     ChannelState
	lastError string
	lastMsgAt int64
	client    *lark.Client
	cancel    context.CancelFunc
	seenMsgID map[string]time.Time
}

func NewFeishuAdapter(cfg FeishuConfig) *FeishuAdapter {
	st := StateDisabled
	if cfg.Enabled && cfg.AppID != "" && cfg.AppSecret != "" {
		st = StateDisconnected
	}
	return &FeishuAdapter{
		cfg:       cfg,
		state:     st,
		seenMsgID: map[string]time.Time{},
	}
}

func (f *FeishuAdapter) Kind() ChannelKind { return KindFeishu }

func (f *FeishuAdapter) Status() ChannelStatus {
	f.mu.RLock()
	defer f.mu.RUnlock()
	label := f.cfg.AppID
	if len(label) > 12 {
		label = label[:6] + "…" + label[len(label)-4:]
	}
	detail := "飞书 WebSocket 长连接 · 免公网 IP"
	if strings.EqualFold(f.cfg.Domain, "lark") {
		detail = "Lark Global WebSocket · Zero Public IP"
	}
	return ChannelStatus{
		Kind:          KindFeishu,
		Enabled:       f.cfg.Enabled,
		Configured:    f.cfg.AppID != "" && f.cfg.AppSecret != "",
		State:         f.state,
		AccountLabel:  label,
		Detail:        detail,
		LastError:     f.lastError,
		LastMessageAt: f.lastMsgAt,
	}
}

func (f *FeishuAdapter) baseDomain() string {
	if strings.EqualFold(strings.TrimSpace(f.cfg.Domain), "lark") {
		return lark.LarkBaseUrl
	}
	return lark.FeishuBaseUrl
}

func (f *FeishuAdapter) isDuplicate(msgID string) bool {
	if msgID == "" {
		return false
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	now := time.Now()
	if _, ok := f.seenMsgID[msgID]; ok {
		return true
	}
	f.seenMsgID[msgID] = now
	if len(f.seenMsgID) > 500 {
		for k, ts := range f.seenMsgID {
			if now.Sub(ts) > 10*time.Minute {
				delete(f.seenMsgID, k)
			}
		}
	}
	return false
}

func (f *FeishuAdapter) Start(ctx context.Context, onInbound func(InboundMessage)) error {
	f.mu.Lock()
	if !f.cfg.Enabled || f.cfg.AppID == "" || f.cfg.AppSecret == "" {
		f.state = StateDisabled
		f.mu.Unlock()
		return nil
	}
	if f.cancel != nil {
		f.cancel()
	}
	runCtx, cancel := context.WithCancel(ctx)
	f.cancel = cancel
	f.state = StateConnecting
	f.lastError = ""
	appID := strings.TrimSpace(f.cfg.AppID)
	appSecret := strings.TrimSpace(f.cfg.AppSecret)
	domain := f.baseDomain()
	f.client = lark.NewClient(appID, appSecret, lark.WithOpenBaseUrl(domain))
	f.mu.Unlock()

	eventHandler := dispatcher.NewEventDispatcher("", "").
		OnP2MessageReceiveV1(func(_ context.Context, event *larkim.P2MessageReceiveV1) error {
			return f.handleInboundMessageEvent(event, onInbound)
		})

	wsClient := larkws.NewClient(
		appID,
		appSecret,
		larkws.WithEventHandler(eventHandler),
		larkws.WithDomain(domain),
		larkws.WithLogLevel(larkcore.LogLevelWarn),
	)

	go func() {
		f.mu.Lock()
		f.state = StateConnected
		f.mu.Unlock()
		slog.Info("feishu ws long-connection starting", "appId", appID, "domain", domain)
		if err := wsClient.Start(runCtx); err != nil && runCtx.Err() == nil {
			f.mu.Lock()
			f.state = StateError
			f.lastError = err.Error()
			f.mu.Unlock()
			slog.Warn("feishu ws long-connection stopped", "err", err)
		}
	}()
	return nil
}

func (f *FeishuAdapter) Stop() {
	f.mu.Lock()
	if f.cancel != nil {
		f.cancel()
		f.cancel = nil
	}
	f.state = StateDisconnected
	f.mu.Unlock()
}
