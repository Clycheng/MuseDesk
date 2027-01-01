package channel

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
)

type ilinkMediaRef struct {
	EncryptQueryParam string `json:"encrypt_query_param"`
	AESKey            string `json:"aes_key"`
}

type ilinkVoiceItem struct {
	Text        string         `json:"text"`
	PlayTime    int            `json:"play_time"`
	VoiceLength int            `json:"voice_length"`
	AESKey      string         `json:"aeskey"`
	Media       *ilinkMediaRef `json:"media"`
}

type ilinkMsgItem struct {
	Type     int `json:"type"` // 1 = text, 2 = image, 3 = voice, 4 = file
	TextItem *struct {
		Text string `json:"text"`
	} `json:"text_item"`
	VoiceItem *ilinkVoiceItem `json:"voice_item"`
	ImageItem *struct {
		Media  *ilinkMediaRef `json:"media"`
		AESKey string         `json:"aeskey"`
	} `json:"image_item"`
	FileItem *struct {
		FileName string         `json:"file_name"`
		Media    *ilinkMediaRef `json:"media"`
	} `json:"file_item"`
}

type ilinkInboundMsg struct {
	MessageID    any            `json:"message_id"`
	FromUserID   string         `json:"from_user_id"`
	MessageType  int            `json:"message_type"` // 1 = user, 2 = bot
	ContextToken string         `json:"context_token"`
	ItemList     []ilinkMsgItem `json:"item_list"`
}

type ilinkGetUpdatesResp struct {
	Ret           int               `json:"ret"`
	ErrMsg        string            `json:"errmsg"`
	GetUpdatesBuf string            `json:"get_updates_buf"`
	Msgs          []ilinkInboundMsg `json:"msgs"`
}

type inboundParseAcc struct {
	parts                      []string
	atts                       []InboundAttachment
	hasVoice, hasUntranscribed bool
	voiceNotice                string
}

var weixinImageMimeExt = map[string]string{"image/png": ".png", "image/webp": ".webp"}

func (w *WeixinAdapter) getUpdatesOnce(ctx context.Context) ([]InboundMessage, string, error) {
	w.mu.RLock()
	base, token, cursor := normalizedBaseURL(w.cfg.BaseURL), w.cfg.BotToken, w.cfg.UpdatesCursor
	w.mu.RUnlock()

	payload, _ := json.Marshal(map[string]any{"get_updates_buf": cursor, "base_info": weixinBaseInfo()})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/ilink/bot/getupdates", bytes.NewReader(payload))
	if err != nil {
		return nil, "", err
	}
	w.setHeaders(req, token)
	resp, err := w.pollClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", fmt.Errorf("ilink getupdates http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var out ilinkGetUpdatesResp
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, "", fmt.Errorf("decode ilink getupdates: %w", err)
	}
	if out.Ret != 0 {
		return nil, "", errors.New(firstNonEmpty(out.ErrMsg, fmt.Sprintf("ilink error ret=%d", out.Ret)))
	}
	inbound := make([]InboundMessage, 0, len(out.Msgs))
	for _, m := range out.Msgs {
		if msg, ok := w.parseInboundMessage(ctx, m); ok {
			inbound = append(inbound, msg)
		}
	}
	return inbound, out.GetUpdatesBuf, nil
}

func (w *WeixinAdapter) parseInboundMessage(ctx context.Context, m ilinkInboundMsg) (InboundMessage, bool) {
	// Only accept user-originated messages (message_type == 1)
	if (m.MessageType != 0 && m.MessageType != 1) || m.FromUserID == "" {
		return InboundMessage{}, false
	}
	var acc inboundParseAcc
	for _, item := range m.ItemList {
		switch item.Type {
		case 1:
			if item.TextItem != nil && strings.TrimSpace(item.TextItem.Text) != "" {
				acc.parts = append(acc.parts, strings.TrimSpace(item.TextItem.Text))
			}
		case 3:
			acc.hasVoice = true
			w.decodeVoiceItem(ctx, &acc, item.VoiceItem)
		case 2, 4:
			if att, ok := w.decodeAttachmentItem(ctx, item); ok {
				acc.atts = append(acc.atts, att)
			}
		}
	}
	text := strings.TrimSpace(strings.Join(acc.parts, "\n"))
	msg := InboundMessage{
		Channel: KindWeixin, ChatID: m.FromUserID, SenderID: m.FromUserID,
		ContextToken: m.ContextToken, MessageID: fmt.Sprint(m.MessageID), IsVoice: acc.hasVoice,
	}
	if text == "" && len(acc.atts) == 0 {
		if acc.voiceNotice == "" && !acc.hasUntranscribed {
			return InboundMessage{}, false
		}
		msg.Notice = firstNonEmpty(acc.voiceNotice, "收到你的语音，但微信未返回转写文字，请再发一次或改发文字。")
		return msg, true
	}
	msg.Text, msg.Attachments = text, acc.atts
	return msg, true
}

func (w *WeixinAdapter) decodeVoiceItem(ctx context.Context, acc *inboundParseAcc, vi *ilinkVoiceItem) {
	if vi != nil && strings.TrimSpace(vi.Text) != "" {
		acc.parts = append(acc.parts, strings.TrimSpace(vi.Text))
		return
	}
	if vi != nil && normalizeVoiceDurationSeconds(vi.PlayTime, vi.VoiceLength) > MaxWeixinVoiceSeconds {
		acc.voiceNotice = VoiceTooLongNotice
		return
	}
	w.mu.RLock()
	asr := w.transcriber
	w.mu.RUnlock()
	if vi == nil || vi.Media == nil || asr == nil {
		acc.hasUntranscribed = true
		return
	}
	audioBytes, derr := w.downloadAndDecryptMediaWithLimit(ctx, vi.Media.EncryptQueryParam, firstNonEmpty(vi.Media.AESKey, vi.AESKey), MaxWeixinVoiceBytes)
	if derr != nil {
		if errors.Is(derr, ErrMediaTooLarge) {
			acc.voiceNotice = VoiceTooLargeNotice
		} else {
			slog.Warn("weixin voice download failed", "err", derr)
			acc.voiceNotice = VoiceFallbackFailedNotice
		}
		return
	}
	transcript, terr := asr.Transcribe(ctx, audioBytes, "wechat-voice.silk")
	if terr != nil || strings.TrimSpace(transcript) == "" {
		slog.Warn("weixin voice transcribe failed", "err", terr)
		acc.voiceNotice = VoiceFallbackFailedNotice
		return
	}
	acc.parts = append(acc.parts, strings.TrimSpace(transcript))
}

func (w *WeixinAdapter) decodeAttachmentItem(ctx context.Context, item ilinkMsgItem) (InboundAttachment, bool) {
	if item.Type == 2 && item.ImageItem != nil && item.ImageItem.Media != nil {
		img, err := w.downloadAndDecryptMedia(ctx, item.ImageItem.Media.EncryptQueryParam, firstNonEmpty(item.ImageItem.Media.AESKey, item.ImageItem.AESKey))
		if err != nil || len(img) == 0 {
			return InboundAttachment{}, false
		}
		mime := http.DetectContentType(img)
		if !strings.HasPrefix(mime, "image/") {
			mime = "image/jpeg"
		}
		return InboundAttachment{Name: "wechat-image" + firstNonEmpty(weixinImageMimeExt[mime], ".jpg"), MimeType: mime, DataBase64: base64.StdEncoding.EncodeToString(img)}, true
	}
	if item.Type == 4 && item.FileItem != nil && item.FileItem.Media != nil {
		raw, err := w.downloadAndDecryptMedia(ctx, item.FileItem.Media.EncryptQueryParam, item.FileItem.Media.AESKey)
		if err != nil || len(raw) == 0 {
			return InboundAttachment{}, false
		}
		return InboundAttachment{Name: firstNonEmpty(item.FileItem.FileName, "wechat-file.bin"), MimeType: http.DetectContentType(raw), DataBase64: base64.StdEncoding.EncodeToString(raw)}, true
	}
	return InboundAttachment{}, false
}
