package channel

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	larkim "github.com/larksuite/oapi-sdk-go/v3/service/im/v1"
)

func (f *FeishuAdapter) handleInboundMessageEvent(event *larkim.P2MessageReceiveV1, onInbound func(InboundMessage)) error {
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

	cleanText, notice, atts, ok := f.parseInboundPayload(msgID, msgType, derefStr(msg.Content))
	if !ok || (cleanText == "" && notice == "" && len(atts) == 0) {
		return nil
	}

	f.mu.Lock()
	f.state = StateConnected
	f.lastError = ""
	f.lastMsgAt = time.Now().UnixMilli()
	f.mu.Unlock()

	if onInbound != nil {
		go onInbound(InboundMessage{
			Channel: KindFeishu, ChatID: chatID, SenderID: senderID,
			Text: cleanText, Notice: notice, Attachments: atts,
			MessageID: msgID, IsGroup: derefStr(msg.ChatType) == "group",
		})
	}
	return nil
}

func (f *FeishuAdapter) parseInboundPayload(msgID, msgType, content string) (string, string, []InboundAttachment, bool) {
	switch msgType {
	case "text":
		var body struct {
			Text string `json:"text"`
		}
		if err := json.Unmarshal([]byte(content), &body); err != nil {
			return "", "", nil, false
		}
		return strings.TrimSpace(feishuMentionPlaceholderRe.ReplaceAllString(body.Text, "")), "", nil, true
	case "post":
		return parseFeishuPostText(content), "", nil, true
	case "audio":
		return "", "飞书暂不支持直接解析语音消息，请使用输入法语音转文字或改发文字。", nil, true
	case "image":
		if att, ok := f.decodeFeishuImageAttachment(msgID, content); ok {
			return "", "", []InboundAttachment{att}, true
		}
		return "", "", nil, false
	case "file":
		if att, ok := f.decodeFeishuFileAttachment(msgID, content); ok {
			return "", "", []InboundAttachment{att}, true
		}
		return "", "", nil, false
	default:
		return "", "", nil, false
	}
}

func (f *FeishuAdapter) decodeFeishuImageAttachment(msgID, content string) (InboundAttachment, bool) {
	var body struct {
		ImageKey string `json:"image_key"`
	}
	if err := json.Unmarshal([]byte(content), &body); err != nil || body.ImageKey == "" {
		return InboundAttachment{}, false
	}
	raw, err := f.downloadResource(context.Background(), msgID, body.ImageKey, "image")
	if err != nil || len(raw) == 0 {
		return InboundAttachment{}, false
	}
	mime := http.DetectContentType(raw)
	if !strings.HasPrefix(mime, "image/") {
		mime = "image/png"
	}
	ext := ".png"
	switch mime {
	case "image/jpeg":
		ext = ".jpg"
	case "image/webp":
		ext = ".webp"
	}
	return InboundAttachment{
		Name:       "feishu-image" + ext,
		MimeType:   mime,
		DataBase64: base64.StdEncoding.EncodeToString(raw),
	}, true
}

func (f *FeishuAdapter) decodeFeishuFileAttachment(msgID, content string) (InboundAttachment, bool) {
	var body struct {
		FileKey  string `json:"file_key"`
		FileName string `json:"file_name"`
	}
	if err := json.Unmarshal([]byte(content), &body); err != nil || body.FileKey == "" {
		return InboundAttachment{}, false
	}
	raw, err := f.downloadResource(context.Background(), msgID, body.FileKey, "file")
	if err != nil || len(raw) == 0 {
		return InboundAttachment{}, false
	}
	fname := strings.TrimSpace(body.FileName)
	if fname == "" {
		fname = "feishu-file.bin"
	}
	return InboundAttachment{
		Name:       fname,
		MimeType:   http.DetectContentType(raw),
		DataBase64: base64.StdEncoding.EncodeToString(raw),
	}, true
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
