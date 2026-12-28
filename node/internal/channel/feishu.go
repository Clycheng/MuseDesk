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
	"os"
	"path/filepath"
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
			chatID := derefStr(msg.ChatId)
			if chatID == "" {
				return nil
			}
			senderID := ""
			if event.Event.Sender != nil && event.Event.Sender.SenderId != nil {
				senderID = derefStr(event.Event.Sender.SenderId.OpenId)
			}

			var cleanText, notice string
			var atts []InboundAttachment

			switch msgType {
			case "text":
				var body struct {
					Text string `json:"text"`
				}
				if err := json.Unmarshal([]byte(derefStr(msg.Content)), &body); err != nil {
					return nil
				}
				cleanText = strings.TrimSpace(feishuMentionPlaceholderRe.ReplaceAllString(body.Text, ""))
			case "post":
				cleanText = parseFeishuPostText(derefStr(msg.Content))
			case "audio":
				notice = "飞书暂不支持直接解析语音消息，请使用输入法语音转文字或改发文字。"
			case "image":
				var body struct {
					ImageKey string `json:"image_key"`
				}
				if err := json.Unmarshal([]byte(derefStr(msg.Content)), &body); err != nil || body.ImageKey == "" {
					return nil
				}
				if raw, derr := f.downloadResource(context.Background(), msgID, body.ImageKey, "image"); derr == nil && len(raw) > 0 {
					mime := http.DetectContentType(raw)
					if !strings.HasPrefix(mime, "image/") {
						mime = "image/png"
					}
					ext := ".png"
					if mime == "image/jpeg" {
						ext = ".jpg"
					} else if mime == "image/webp" {
						ext = ".webp"
					}
					atts = append(atts, InboundAttachment{
						Name:       "feishu-image" + ext,
						MimeType:   mime,
						DataBase64: base64.StdEncoding.EncodeToString(raw),
					})
				}
			case "file":
				var body struct {
					FileKey  string `json:"file_key"`
					FileName string `json:"file_name"`
				}
				if err := json.Unmarshal([]byte(derefStr(msg.Content)), &body); err != nil || body.FileKey == "" {
					return nil
				}
				if raw, derr := f.downloadResource(context.Background(), msgID, body.FileKey, "file"); derr == nil && len(raw) > 0 {
					fname := strings.TrimSpace(body.FileName)
					if fname == "" {
						fname = "feishu-file.bin"
					}
					atts = append(atts, InboundAttachment{
						Name:       fname,
						MimeType:   http.DetectContentType(raw),
						DataBase64: base64.StdEncoding.EncodeToString(raw),
					})
				}
			default:
				return nil
			}

			if cleanText == "" && notice == "" && len(atts) == 0 {
				return nil
			}
			f.mu.Lock()
			f.state = StateConnected
			f.lastError = ""
			f.lastMsgAt = time.Now().UnixMilli()
			f.mu.Unlock()

			if onInbound != nil {
				go onInbound(InboundMessage{
					Channel:     KindFeishu,
					ChatID:      chatID,
					SenderID:    senderID,
					Text:        cleanText,
					Notice:      notice,
					Attachments: atts,
					MessageID:   msgID,
					IsGroup:     derefStr(msg.ChatType) == "group",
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

func (f *FeishuAdapter) downloadResource(ctx context.Context, msgID, fileKey, resType string) ([]byte, error) {
	f.mu.RLock()
	client := f.client
	f.mu.RUnlock()
	if client == nil {
		return nil, errors.New("feishu client not initialized")
	}
	req := larkim.NewGetMessageResourceReqBuilder().
		MessageId(msgID).
		FileKey(fileKey).
		Type(resType).
		Build()
	resp, err := client.Im.V1.MessageResource.Get(ctx, req)
	if err != nil {
		return nil, err
	}
	if !resp.Success() || resp.File == nil {
		return nil, fmt.Errorf("feishu resource download failed (%d): %s", resp.Code, resp.Msg)
	}
	return io.ReadAll(io.LimitReader(resp.File, maxChannelMediaBytes))
}

func feishuFileTypeForExt(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".pdf":
		return "pdf"
	case ".doc", ".docx":
		return "doc"
	case ".xls", ".xlsx":
		return "xls"
	case ".ppt", ".pptx":
		return "ppt"
	case ".mp4":
		return "mp4"
	case ".opus":
		return "opus"
	default:
		return "stream"
	}
}

// SendMedia uploads a local image or file to Feishu and echoes it natively in the chat.
func (f *FeishuAdapter) SendMedia(ctx context.Context, target OutboundTarget, filePath, name, mimeType string) error {
	f.mu.RLock()
	client := f.client
	f.mu.RUnlock()
	if client == nil || target.ChatID == "" {
		return errors.New("feishu client not ready")
	}
	info, err := os.Stat(filePath)
	if err != nil || info.IsDir() || info.Size() <= 0 || info.Size() > maxChannelMediaBytes {
		return errors.New("media file missing or exceeds 12 MB limit")
	}
	raw, err := os.ReadFile(filePath)
	if err != nil {
		return err
	}
	if name == "" {
		name = filepath.Base(filePath)
	}

	if isChannelImageExt(name, mimeType) {
		upReq := larkim.NewCreateImageReqBuilder().
			Body(larkim.NewCreateImageReqBodyBuilder().
				ImageType("message").
				Image(bytes.NewReader(raw)).
				Build()).
			Build()
		upResp, err := client.Im.V1.Image.Create(ctx, upReq)
		if err != nil {
			return err
		}
		if !upResp.Success() || upResp.Data == nil || upResp.Data.ImageKey == nil {
			return fmt.Errorf("feishu image upload failed (%d): %s", upResp.Code, upResp.Msg)
		}
		content, _ := json.Marshal(map[string]string{"image_key": *upResp.Data.ImageKey})
		msgReq := larkim.NewCreateMessageReqBuilder().
			ReceiveIdType(larkim.ReceiveIdTypeChatId).
			Body(larkim.NewCreateMessageReqBodyBuilder().
				ReceiveId(target.ChatID).
				MsgType("image").
				Content(string(content)).
				Build()).
			Build()
		msgResp, err := client.Im.V1.Message.Create(ctx, msgReq)
		if err != nil {
			return err
		}
		if !msgResp.Success() {
			return fmt.Errorf("feishu image send failed (%d): %s", msgResp.Code, msgResp.Msg)
		}
		return nil
	}

	upReq := larkim.NewCreateFileReqBuilder().
		Body(larkim.NewCreateFileReqBodyBuilder().
			FileType(feishuFileTypeForExt(name)).
			FileName(name).
			File(bytes.NewReader(raw)).
			Build()).
		Build()
	upResp, err := client.Im.V1.File.Create(ctx, upReq)
	if err != nil {
		return err
	}
	if !upResp.Success() || upResp.Data == nil || upResp.Data.FileKey == nil {
		return fmt.Errorf("feishu file upload failed (%d): %s", upResp.Code, upResp.Msg)
	}
	content, _ := json.Marshal(map[string]string{"file_key": *upResp.Data.FileKey})
	msgReq := larkim.NewCreateMessageReqBuilder().
		ReceiveIdType(larkim.ReceiveIdTypeChatId).
		Body(larkim.NewCreateMessageReqBodyBuilder().
			ReceiveId(target.ChatID).
			MsgType("file").
			Content(string(content)).
			Build()).
		Build()
	msgResp, err := client.Im.V1.Message.Create(ctx, msgReq)
	if err != nil {
		return err
	}
	if !msgResp.Success() {
		return fmt.Errorf("feishu file send failed (%d): %s", msgResp.Code, msgResp.Msg)
	}
	return nil
}

func derefStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func parseFeishuPostText(raw string) string {
	var body struct {
		Title   string `json:"title"`
		Content [][]struct {
			Tag  string `json:"tag"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := json.Unmarshal([]byte(raw), &body); err != nil {
		return ""
	}
	var lines []string
	if t := strings.TrimSpace(body.Title); t != "" {
		lines = append(lines, t)
	}
	for _, para := range body.Content {
		var sb strings.Builder
		for _, node := range para {
			if node.Tag == "text" || node.Tag == "a" {
				sb.WriteString(node.Text)
			}
		}
		if line := strings.TrimSpace(feishuMentionPlaceholderRe.ReplaceAllString(sb.String(), "")); line != "" {
			lines = append(lines, line)
		}
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}
