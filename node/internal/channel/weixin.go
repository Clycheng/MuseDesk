package channel

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	DefaultWeixinBaseURL = "https://ilinkai.weixin.qq.com"
	weixinChannelVersion = "2.4.8"
	weixinMaxChunkRunes  = 3600
)

func randomWechatUIN() string {
	var b [4]byte
	_, _ = rand.Read(b[:])
	// Ensure non-zero uint32 encoded in base64 as expected by iLink API
	if binary.BigEndian.Uint32(b[:]) == 0 {
		b[3] = 1
	}
	return base64.StdEncoding.EncodeToString(b[:])
}

func randomClientID() string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return fmt.Sprintf("md_%d_%x", time.Now().UnixMilli(), b)
}

func normalizedBaseURL(raw string) string {
	u := strings.TrimRight(strings.TrimSpace(raw), "/")
	if u == "" {
		return DefaultWeixinBaseURL
	}
	return u
}

// WeixinAdapter connects musedesk-node to personal WeChat ClawBot via Tencent's iLink long-polling API.
type WeixinAdapter struct {
	mu           sync.RWMutex
	cfg          WeixinConfig
	cdnBase      string
	state        ChannelState
	lastError    string
	lastMsgAt    int64
	cancel       context.CancelFunc
	onCursorSave func(cursor string)
	httpClient   *http.Client
	pollClient   *http.Client
	transcriber  VoiceTranscriber
	ctxTokens    map[string]string // from_user_id -> latest context_token
}

func NewWeixinAdapter(cfg WeixinConfig, onCursorSave func(cursor string)) *WeixinAdapter {
	st := StateDisabled
	if cfg.Enabled && cfg.BotToken != "" {
		st = StateDisconnected
	}
	return &WeixinAdapter{
		cfg:          cfg,
		state:        st,
		onCursorSave: onCursorSave,
		httpClient:   &http.Client{Timeout: 20 * time.Second},
		pollClient:   &http.Client{Timeout: 45 * time.Second},
		transcriber:  NewEnvVoiceTranscriber(),
		ctxTokens:    map[string]string{},
	}
}

func (w *WeixinAdapter) SetVoiceTranscriber(t VoiceTranscriber) {
	w.mu.Lock()
	w.transcriber = t
	w.mu.Unlock()
}

func (w *WeixinAdapter) Kind() ChannelKind { return KindWeixin }

func (w *WeixinAdapter) Status() ChannelStatus {
	w.mu.RLock()
	defer w.mu.RUnlock()
	label := w.cfg.UserID
	if label == "" {
		label = w.cfg.BotID
	}
	return ChannelStatus{
		Kind:          KindWeixin,
		Enabled:       w.cfg.Enabled,
		Configured:    w.cfg.BotToken != "",
		State:         w.state,
		AccountLabel:  label,
		Detail:        "微信 ClawBot · iLink 长轮询",
		LastError:     w.lastError,
		LastMessageAt: w.lastMsgAt,
	}
}

func (w *WeixinAdapter) setHeaders(req *http.Request, token string) {
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("AuthorizationType", "ilink_bot_token")
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-WECHAT-UIN", randomWechatUIN())
}

func (w *WeixinAdapter) Start(ctx context.Context, onInbound func(InboundMessage)) error {
	w.mu.Lock()
	if !w.cfg.Enabled || w.cfg.BotToken == "" {
		w.state = StateDisabled
		w.mu.Unlock()
		return nil
	}
	if w.cancel != nil {
		w.cancel()
	}
	runCtx, cancel := context.WithCancel(ctx)
	w.cancel = cancel
	w.state = StateConnecting
	w.lastError = ""
	w.mu.Unlock()

	go w.pollLoop(runCtx, onInbound)
	return nil
}

func (w *WeixinAdapter) Stop() {
	w.mu.Lock()
	if w.cancel != nil {
		w.cancel()
		w.cancel = nil
	}
	w.state = StateDisconnected
	w.mu.Unlock()
}

func (w *WeixinAdapter) pollLoop(ctx context.Context, onInbound func(InboundMessage)) {
	backoff := 2 * time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		msgs, nextBuf, err := w.getUpdatesOnce(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			w.mu.Lock()
			w.state = StateError
			w.lastError = err.Error()
			w.mu.Unlock()
			slog.Warn("weixin ilink getupdates error", "err", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			if backoff < 30*time.Second {
				backoff *= 2
			}
			continue
		}

		backoff = 2 * time.Second
		w.mu.Lock()
		w.state = StateConnected
		w.lastError = ""
		if nextBuf != "" && nextBuf != w.cfg.UpdatesCursor {
			w.cfg.UpdatesCursor = nextBuf
			cb := w.onCursorSave
			w.mu.Unlock()
			if cb != nil {
				cb(nextBuf)
			}
		} else {
			w.mu.Unlock()
		}

		for _, m := range msgs {
			if m.ContextToken != "" && m.ChatID != "" {
				w.mu.Lock()
				w.ctxTokens[m.ChatID] = m.ContextToken
				w.lastMsgAt = time.Now().UnixMilli()
				w.mu.Unlock()
			}
			if onInbound != nil {
				onInbound(m)
			}
		}
	}
}
