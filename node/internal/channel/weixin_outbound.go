package channel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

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
