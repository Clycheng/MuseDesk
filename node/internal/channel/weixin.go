package channel

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	DefaultWeixinBaseURL = "https://ilinkai.weixin.qq.com"
	weixinChannelVersion = "2.4.8"
	weixinMaxChunkRunes  = 3600
)

var weixinQRPollHTTPTimeout = 40 * time.Second

type WeixinQRCode struct {
	QRCode     string `json:"qrcode"`
	QRImageURL string `json:"qrcodeImgUrl"`
	BaseURL    string `json:"baseUrl"`
}

type WeixinQRStatus struct {
	Status      string `json:"status"` // "wait" | "scaned" | "confirmed" | "expired"
	BotToken    string `json:"botToken,omitempty"`
	ILinkBotID  string `json:"ilinkBotId,omitempty"`
	ILinkUserID string `json:"ilinkUserId,omitempty"`
	BaseURL     string `json:"baseUrl,omitempty"`
}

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

// FetchWeixinQRCode initiates the official Tencent iLink personal WeChat ClawBot QR login flow.
func FetchWeixinQRCode(ctx context.Context, baseURL string) (*WeixinQRCode, error) {
	base := normalizedBaseURL(baseURL)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/ilink/bot/get_bot_qrcode?bot_type=3", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("iLink-App-ClientVersion", "1")
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request weixin qr failed: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("weixin qr http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var out struct {
		QRCode           string `json:"qrcode"`
		QRCodeImgContent string `json:"qrcode_img_content"`
		ErrMsg           string `json:"errmsg"`
		Ret              int    `json:"ret"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, fmt.Errorf("decode weixin qr response: %w", err)
	}
	if out.QRCode == "" {
		if out.ErrMsg != "" {
			return nil, errors.New(out.ErrMsg)
		}
		return nil, errors.New("empty qrcode returned by iLink server")
	}
	return &WeixinQRCode{
		QRCode:     out.QRCode,
		QRImageURL: out.QRCodeImgContent,
		BaseURL:    base,
	}, nil
}

// PollWeixinQRStatus checks whether the user scanned & confirmed the ClawBot QR code in WeChat.
// Tencent iLink holds this long-poll for ~30-35s; normal timeout returns status="wait" rather than an error.
func PollWeixinQRStatus(ctx context.Context, baseURL, qrcode string) (*WeixinQRStatus, error) {
	base := normalizedBaseURL(baseURL)
	endpoint := base + "/ilink/bot/get_qrcode_status?qrcode=" + url.QueryEscape(strings.TrimSpace(qrcode))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("iLink-App-ClientVersion", "1")
	client := &http.Client{Timeout: weixinQRPollHTTPTimeout}
	resp, err := client.Do(req)
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			var netErr net.Error
			if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
				return &WeixinQRStatus{Status: "wait", BaseURL: base}, nil
			}
		}
		return nil, fmt.Errorf("poll weixin qr status failed: %w", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("weixin qr status http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var res struct {
		Status      string `json:"status"`
		BotToken    string `json:"bot_token"`
		ILinkBotID  string `json:"ilink_bot_id"`
		ILinkUserID string `json:"ilink_user_id"`
		BaseURL     string `json:"baseurl"`
	}
	if err := json.Unmarshal(raw, &res); err != nil {
		return nil, fmt.Errorf("decode qr status: %w", err)
	}
	if res.Status == "" {
		res.Status = "wait"
	}
	return &WeixinQRStatus{
		Status:      res.Status,
		BotToken:    res.BotToken,
		ILinkBotID:  res.ILinkBotID,
		ILinkUserID: res.ILinkUserID,
		BaseURL:     normalizedBaseURL(res.BaseURL),
	}, nil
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

func (w *WeixinAdapter) getUpdatesOnce(ctx context.Context) ([]InboundMessage, string, error) {
	w.mu.RLock()
	base := normalizedBaseURL(w.cfg.BaseURL)
	token := w.cfg.BotToken
	cursor := w.cfg.UpdatesCursor
	w.mu.RUnlock()

	payload, _ := json.Marshal(map[string]any{
		"get_updates_buf": cursor,
		"base_info":       weixinBaseInfo(),
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/ilink/bot/getupdates", bytes.NewReader(payload))
	if err != nil {
		return nil, "", err
	}
	w.setHeaders(req, token)

	resp, err := w.pollClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("ilink getupdates http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}

	var out struct {
		Ret           int    `json:"ret"`
		ErrMsg        string `json:"errmsg"`
		GetUpdatesBuf string `json:"get_updates_buf"`
		Msgs          []struct {
			MessageID    any    `json:"message_id"`
			FromUserID   string `json:"from_user_id"`
			MessageType  int    `json:"message_type"` // 1 = user, 2 = bot
			ContextToken string `json:"context_token"`
			ItemList     []struct {
				Type     int `json:"type"` // 1 = text, 2 = image, 3 = voice, 4 = file
				TextItem *struct {
					Text string `json:"text"`
				} `json:"text_item"`
				VoiceItem *struct {
					Text        string `json:"text"`
					PlayTime    int    `json:"play_time"`
					VoiceLength int    `json:"voice_length"`
					AESKey      string `json:"aeskey"`
					Media       *struct {
						EncryptQueryParam string `json:"encrypt_query_param"`
						AESKey            string `json:"aes_key"`
					} `json:"media"`
				} `json:"voice_item"`
				ImageItem *struct {
					Media *struct {
						EncryptQueryParam string `json:"encrypt_query_param"`
						AESKey            string `json:"aes_key"`
					} `json:"media"`
					AESKey string `json:"aeskey"`
				} `json:"image_item"`
				FileItem *struct {
					FileName string `json:"file_name"`
					Media    *struct {
						EncryptQueryParam string `json:"encrypt_query_param"`
						AESKey            string `json:"aes_key"`
					} `json:"media"`
				} `json:"file_item"`
			} `json:"item_list"`
		} `json:"msgs"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, "", fmt.Errorf("decode ilink getupdates: %w", err)
	}
	if out.Ret != 0 {
		msg := out.ErrMsg
		if msg == "" {
			msg = fmt.Sprintf("ilink error ret=%d", out.Ret)
		}
		return nil, "", errors.New(msg)
	}

	inbound := make([]InboundMessage, 0, len(out.Msgs))
	for _, m := range out.Msgs {
		// Only accept user-originated messages (message_type == 1)
		if m.MessageType != 0 && m.MessageType != 1 {
			continue
		}
		var parts []string
		var atts []InboundAttachment
		hasVoice := false
		hasUntranscribedVoice := false
		voiceNotice := ""
		for _, item := range m.ItemList {
			switch item.Type {
			case 1:
				if item.TextItem != nil && strings.TrimSpace(item.TextItem.Text) != "" {
					parts = append(parts, strings.TrimSpace(item.TextItem.Text))
				}
			case 3:
				hasVoice = true
				if item.VoiceItem != nil && strings.TrimSpace(item.VoiceItem.Text) != "" {
					parts = append(parts, strings.TrimSpace(item.VoiceItem.Text))
					continue
				}
				if item.VoiceItem != nil && normalizeVoiceDurationSeconds(item.VoiceItem.PlayTime, item.VoiceItem.VoiceLength) > MaxWeixinVoiceSeconds {
					voiceNotice = VoiceTooLongNotice
					continue
				}
				w.mu.RLock()
				asr := w.transcriber
				w.mu.RUnlock()
				if item.VoiceItem != nil && item.VoiceItem.Media != nil && asr != nil {
					key := item.VoiceItem.Media.AESKey
					if key == "" {
						key = item.VoiceItem.AESKey
					}
					audioBytes, derr := w.downloadAndDecryptMediaWithLimit(ctx, item.VoiceItem.Media.EncryptQueryParam, key, MaxWeixinVoiceBytes)
					if derr != nil {
						if errors.Is(derr, ErrMediaTooLarge) {
							voiceNotice = VoiceTooLargeNotice
						} else {
							slog.Warn("weixin voice download failed", "err", derr)
							voiceNotice = VoiceFallbackFailedNotice
						}
						continue
					}
					transcript, terr := asr.Transcribe(ctx, audioBytes, "wechat-voice.silk")
					if terr != nil || strings.TrimSpace(transcript) == "" {
						slog.Warn("weixin voice transcribe failed", "err", terr)
						voiceNotice = VoiceFallbackFailedNotice
						continue
					}
					parts = append(parts, strings.TrimSpace(transcript))
				} else {
					hasUntranscribedVoice = true
				}
			case 2:
				if item.ImageItem != nil && item.ImageItem.Media != nil {
					key := item.ImageItem.Media.AESKey
					if key == "" {
						key = item.ImageItem.AESKey
					}
					if imgBytes, derr := w.downloadAndDecryptMedia(ctx, item.ImageItem.Media.EncryptQueryParam, key); derr == nil && len(imgBytes) > 0 {
						mime := http.DetectContentType(imgBytes)
						if !strings.HasPrefix(mime, "image/") {
							mime = "image/jpeg"
						}
						ext := ".jpg"
						if mime == "image/png" {
							ext = ".png"
						} else if mime == "image/webp" {
							ext = ".webp"
						}
						atts = append(atts, InboundAttachment{
							Name:       "wechat-image" + ext,
							MimeType:   mime,
							DataBase64: base64.StdEncoding.EncodeToString(imgBytes),
						})
					}
				}
			case 4:
				if item.FileItem != nil && item.FileItem.Media != nil {
					if fileBytes, derr := w.downloadAndDecryptMedia(ctx, item.FileItem.Media.EncryptQueryParam, item.FileItem.Media.AESKey); derr == nil && len(fileBytes) > 0 {
						fname := strings.TrimSpace(item.FileItem.FileName)
						if fname == "" {
							fname = "wechat-file.bin"
						}
						atts = append(atts, InboundAttachment{
							Name:       fname,
							MimeType:   http.DetectContentType(fileBytes),
							DataBase64: base64.StdEncoding.EncodeToString(fileBytes),
						})
					}
				}
			}
		}
		text := strings.TrimSpace(strings.Join(parts, "\n"))
		if m.FromUserID == "" {
			continue
		}
		if text == "" && len(atts) == 0 {
			if voiceNotice != "" || hasUntranscribedVoice {
				notice := voiceNotice
				if notice == "" {
					notice = "收到你的语音，但微信未返回转写文字，请再发一次或改发文字。"
				}
				inbound = append(inbound, InboundMessage{
					Channel:      KindWeixin,
					ChatID:       m.FromUserID,
					SenderID:     m.FromUserID,
					Notice:       notice,
					ContextToken: m.ContextToken,
					MessageID:    fmt.Sprint(m.MessageID),
					IsVoice:      hasVoice,
				})
			}
			continue
		}
		inbound = append(inbound, InboundMessage{
			Channel:      KindWeixin,
			ChatID:       m.FromUserID,
			SenderID:     m.FromUserID,
			Text:         text,
			Attachments:  atts,
			ContextToken: m.ContextToken,
			MessageID:    fmt.Sprint(m.MessageID),
			IsVoice:      hasVoice,
		})
	}
	return inbound, out.GetUpdatesBuf, nil
}

func splitRunes(s string, maxLen int) []string {
	r := []rune(s)
	if len(r) <= maxLen {
		return []string{s}
	}
	var chunks []string
	for len(r) > 0 {
		n := maxLen
		if n > len(r) {
			n = len(r)
		}
		chunks = append(chunks, string(r[:n]))
		r = r[n:]
	}
	return chunks
}

func (w *WeixinAdapter) SendText(ctx context.Context, target OutboundTarget, title, text string) error {
	w.mu.RLock()
	base := normalizedBaseURL(w.cfg.BaseURL)
	token := w.cfg.BotToken
	ctxTok := target.ContextToken
	if ctxTok == "" {
		ctxTok = w.ctxTokens[target.ChatID]
	}
	w.mu.RUnlock()

	if token == "" {
		return errors.New("weixin bot token is not configured")
	}
	if target.ChatID == "" {
		return errors.New("missing weixin target chat id")
	}

	full := strings.TrimSpace(text)
	if title != "" {
		full = "【" + title + "】\n" + full
	}
	chunks := splitRunes(full, weixinMaxChunkRunes)
	for _, chunk := range chunks {
		body, _ := json.Marshal(map[string]any{
			"base_info": weixinBaseInfo(),
			"msg": map[string]any{
				"from_user_id":  "",
				"to_user_id":    target.ChatID,
				"client_id":     randomClientID(),
				"message_type":  2,
				"message_state": 2,
				"context_token": ctxTok,
				"item_list": []map[string]any{
					{
						"type": 1,
						"text_item": map[string]any{
							"text": chunk,
						},
					},
				},
			},
		})
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/ilink/bot/sendmessage", bytes.NewReader(body))
		if err != nil {
			return err
		}
		w.setHeaders(req, token)
		resp, err := w.httpClient.Do(req)
		if err != nil {
			return err
		}
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			err := fmt.Errorf("ilink sendmessage http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
			w.mu.Lock()
			w.lastError = err.Error()
			w.mu.Unlock()
			return err
		}
		if apiErr := checkILinkAPIResponse(raw); apiErr != nil {
			w.mu.Lock()
			w.lastError = apiErr.Error()
			w.mu.Unlock()
			return fmt.Errorf("ilink sendmessage failed: %w", apiErr)
		}
	}
	return nil
}
