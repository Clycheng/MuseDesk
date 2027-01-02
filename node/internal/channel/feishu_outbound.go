package channel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	lark "github.com/larksuite/oapi-sdk-go/v3"
	larkim "github.com/larksuite/oapi-sdk-go/v3/service/im/v1"
)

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
	return sendFeishuTypedMessage(ctx, client, target.ChatID, "interactive", string(cardJSON), "feishu send error")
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
	resp, err := client.Im.MessageResource.Get(ctx, req)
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
		return sendFeishuImage(ctx, client, target.ChatID, raw)
	}
	return sendFeishuFile(ctx, client, target.ChatID, name, raw)
}

func sendFeishuImage(ctx context.Context, client *lark.Client, chatID string, raw []byte) error {
	upReq := larkim.NewCreateImageReqBuilder().
		Body(larkim.NewCreateImageReqBodyBuilder().
			ImageType("message").
			Image(bytes.NewReader(raw)).
			Build()).
		Build()
	upResp, err := client.Im.Image.Create(ctx, upReq)
	if err != nil {
		return err
	}
	if !upResp.Success() || upResp.Data == nil || upResp.Data.ImageKey == nil {
		return fmt.Errorf("feishu image upload failed (%d): %s", upResp.Code, upResp.Msg)
	}
	content, _ := json.Marshal(map[string]string{"image_key": *upResp.Data.ImageKey})
	return sendFeishuTypedMessage(ctx, client, chatID, "image", string(content), "feishu image send failed")
}

func sendFeishuFile(ctx context.Context, client *lark.Client, chatID, name string, raw []byte) error {
	upReq := larkim.NewCreateFileReqBuilder().
		Body(larkim.NewCreateFileReqBodyBuilder().
			FileType(feishuFileTypeForExt(name)).
			FileName(name).
			File(bytes.NewReader(raw)).
			Build()).
		Build()
	upResp, err := client.Im.File.Create(ctx, upReq)
	if err != nil {
		return err
	}
	if !upResp.Success() || upResp.Data == nil || upResp.Data.FileKey == nil {
		return fmt.Errorf("feishu file upload failed (%d): %s", upResp.Code, upResp.Msg)
	}
	content, _ := json.Marshal(map[string]string{"file_key": *upResp.Data.FileKey})
	return sendFeishuTypedMessage(ctx, client, chatID, "file", string(content), "feishu file send failed")
}

func sendFeishuTypedMessage(ctx context.Context, client *lark.Client, chatID, msgType, content, errPrefix string) error {
	req := larkim.NewCreateMessageReqBuilder().
		ReceiveIdType(larkim.ReceiveIdTypeChatId).
		Body(larkim.NewCreateMessageReqBodyBuilder().
			ReceiveId(chatID).
			MsgType(msgType).
			Content(content).
			Build()).
		Build()
	resp, err := client.Im.Message.Create(ctx, req)
	if err != nil {
		return err
	}
	if !resp.Success() {
		return fmt.Errorf("%s (%d): %s", errPrefix, resp.Code, resp.Msg)
	}
	return nil
}
