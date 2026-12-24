package channel

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
			if event == nil || event.Event == nil || event.Event.Message == nil {
				return nil
			}
			msg := event.Event.Message
			msgID := derefStr(msg.MessageId)
			if f.isDuplicate(msgID) {
				return nil
			}
			msgType := derefStr(msg.MessageType)
			if msgType != "text" {
				return nil
			}
			var body struct {
				Text string `json:"text"`
			}
			if err := json.Unmarshal([]byte(derefStr(msg.Content)), &body); err != nil {
				return nil
			}
			cleanText := strings.TrimSpace(feishuMentionPlaceholderRe.ReplaceAllString(body.Text, ""))
			chatID := derefStr(msg.ChatId)
			if cleanText == "" || chatID == "" {
				return nil
			}
			senderID := ""
			if event.Event.Sender != nil && event.Event.Sender.SenderId != nil {
				senderID = derefStr(event.Event.Sender.SenderId.OpenId)
			}
			f.mu.Lock()
			f.state = StateConnected
			f.lastError = ""
			f.lastMsgAt = time.Now().UnixMilli()
			f.mu.Unlock()

			if onInbound != nil {
				go onInbound(InboundMessage{
					Channel:   KindFeishu,
					ChatID:    chatID,
					SenderID:  senderID,
					Text:      cleanText,
					MessageID: msgID,
					IsGroup:   derefStr(msg.ChatType) == "group",
				})
			}
			return nil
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

func (f *FeishuAdapter) SendText(ctx context.Context, target OutboundTarget, title, text string) error {
	f.mu.RLock()
	client := f.client
	f.mu.RUnlock()
	if client == nil {
		return errors.New("feishu client not initialized")
	}
	if target.ChatID == "" {
		return errors.New("missing feishu chat_id")
	}

	headerTitle := title
	if headerTitle == "" {
		headerTitle = "MuseDesk"
	}
	card := map[string]any{
		"config": map[string]any{"wide_screen_mode": true},
		"header": map[string]any{
			"template": "blue",
			"title": map[string]any{
				"tag":     "plain_text",
				"content": headerTitle,
			},
		},
		"elements": []map[string]any{
			{
				"tag":     "markdown",
				"content": strings.TrimSpace(text),
			},
		},
	}
	cardJSON, _ := json.Marshal(card)

	req := larkim.NewCreateMessageReqBuilder().
		ReceiveIdType(larkim.ReceiveIdTypeChatId).
		Body(larkim.NewCreateMessageReqBodyBuilder().
			ReceiveId(target.ChatID).
			MsgType("interactive").
			Content(string(cardJSON)).
			Build()).
		Build()

	resp, err := client.Im.V1.Message.Create(ctx, req)
	if err != nil {
		return err
	}
	if !resp.Success() {
		return fmt.Errorf("feishu send error (%d): %s", resp.Code, resp.Msg)
	}
	return nil
}

func derefStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
