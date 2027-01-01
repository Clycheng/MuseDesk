package channel

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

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
		"defaultThreadId":   b.cfg.DefaultThreadID,
		"unreadFallbackSec": b.cfg.EffectiveUnreadFallbackSec(),
		"channels":          statuses,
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
	if v := strings.TrimSpace(appID); v != "" {
		b.cfg.Feishu.AppID = v
	}
	if v := strings.TrimSpace(appSecret); v != "" {
		b.cfg.Feishu.AppSecret = v
	}
	if v := strings.TrimSpace(domain); v != "" {
		b.cfg.Feishu.Domain = v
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
		b.cfg.Weixin.BotToken, b.cfg.Weixin.BotID, b.cfg.Weixin.UserID, b.cfg.Weixin.UpdatesCursor = "", "", "", ""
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

func (b *Bridge) dispatchToOrchestrator(envType, threadID, agentID string, body map[string]any) {
	raw, _ := json.Marshal(map[string]any{
		"v": 1, "type": envType, "threadId": threadID, "agentId": agentID,
		"ts": time.Now().UnixMilli(), "body": body,
	})
	ctx := b.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	b.backend.HandleIncoming(ctx, raw)
}
