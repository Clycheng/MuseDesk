package driver

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const anthropicAPIVersion = "2023-06-01"

func anthropicEndpointURL(baseURL string) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if strings.HasSuffix(base, "/messages") {
		return base
	}
	if strings.HasSuffix(base, "/v1") {
		return base + "/messages"
	}
	return base + "/v1/messages"
}

func buildAnthropicMessages(history []apiChatMessage) []map[string]any {
	msgs := make([]map[string]any, 0, len(history))
	for _, m := range history {
		if len(m.Images) == 0 {
			msgs = append(msgs, map[string]any{
				"role":    m.Role,
				"content": m.Text,
			})
			continue
		}
		blocks := make([]map[string]any, 0, len(m.Images)+1)
		for _, img := range m.Images {
			blocks = append(blocks, map[string]any{
				"type": "image",
				"source": map[string]any{
					"type":       "base64",
					"media_type": img.MimeType,
					"data":       img.DataBase64,
				},
			})
		}
		if m.Text != "" {
			blocks = append(blocks, map[string]any{
				"type": "text",
				"text": m.Text,
			})
		}
		msgs = append(msgs, map[string]any{
			"role":    m.Role,
			"content": blocks,
		})
	}
	return msgs
}

func (s *apiSession) streamAnthropic(ctx context.Context, turnID string, history []apiChatMessage) (string, int, int, int, error) {
	endpoint := anthropicEndpointURL(s.cfg.BaseURL)
	payload := map[string]any{
		"model":      s.cfg.Model,
		"max_tokens": 8192,
		"messages":   buildAnthropicMessages(history),
		"stream":     true,
	}
	if strings.TrimSpace(s.systemPrompt) != "" {
		payload["system"] = s.systemPrompt
	}

	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return "", 0, 0, 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return "", 0, 0, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("anthropic-version", anthropicAPIVersion)
	if s.secret != "" {
		req.Header.Set("x-api-key", s.secret)
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return "", 0, 0, 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		errRaw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return "", 0, 0, 0, formatAPIHTTPError(resp.StatusCode, string(errRaw), s.secret, s.cfg.APIKey)
	}

	var reply strings.Builder
	var inTok, outTok int
	var curEvent string

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 64*1024), apiMaxScannerTokenBytes)

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			curEvent = ""
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		if strings.HasPrefix(line, "event:") {
			curEvent = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			continue
		}
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "" || data == "[DONE]" {
			continue
		}

		var ev struct {
			Type    string `json:"type"`
			Message *struct {
				Usage *struct {
					InputTokens  int `json:"input_tokens"`
					OutputTokens int `json:"output_tokens"`
				} `json:"usage"`
			} `json:"message"`
			Delta *struct {
				Type     string `json:"type"`
				Text     string `json:"text"`
				Thinking string `json:"thinking"`
			} `json:"delta"`
			Usage *struct {
				InputTokens  int `json:"input_tokens"`
				OutputTokens int `json:"output_tokens"`
			} `json:"usage"`
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal([]byte(data), &ev); err != nil {
			continue
		}

		evType := ev.Type
		if evType == "" {
			evType = curEvent
		}
		switch evType {
		case "message_start":
			if ev.Message != nil && ev.Message.Usage != nil {
				if ev.Message.Usage.InputTokens > 0 {
					inTok = ev.Message.Usage.InputTokens
				}
				if ev.Message.Usage.OutputTokens > 0 {
					outTok = ev.Message.Usage.OutputTokens
				}
			}
		case "content_block_delta":
			if ev.Delta != nil {
				switch ev.Delta.Type {
				case "text_delta":
					if ev.Delta.Text != "" {
						reply.WriteString(ev.Delta.Text)
						s.emit(protocol.AgentEvent{
							Kind:   "message.delta",
							TurnID: turnID,
							Engine: protocol.EngineID(s.cfg.ID),
							Delta:  ev.Delta.Text,
						})
					}
				case "thinking_delta":
					if ev.Delta.Thinking != "" {
						s.emit(protocol.AgentEvent{
							Kind:   "thought.delta",
							TurnID: turnID,
							Engine: protocol.EngineID(s.cfg.ID),
							Delta:  ev.Delta.Thinking,
						})
					}
				}
			}
		case "message_delta":
			if ev.Usage != nil {
				if ev.Usage.InputTokens > 0 {
					inTok = ev.Usage.InputTokens
				}
				if ev.Usage.OutputTokens > 0 {
					outTok = ev.Usage.OutputTokens
				}
			}
		case "message_stop":
			return reply.String(), inTok, outTok, inTok + outTok, nil
		case "error":
			msg := "Anthropic API stream error"
			if ev.Error != nil && strings.TrimSpace(ev.Error.Message) != "" {
				msg = ev.Error.Message
			}
			return reply.String(), inTok, outTok, inTok + outTok, fmt.Errorf("%s", msg)
		}
	}
	if err := scanner.Err(); err != nil {
		return reply.String(), inTok, outTok, inTok + outTok, err
	}
	return reply.String(), inTok, outTok, inTok + outTok, nil
}

func testAnthropicEngine(ctx context.Context, client *http.Client, cfg config.CustomEngineConfig, secret string) error {
	endpoint := anthropicEndpointURL(cfg.BaseURL)
	payload := map[string]any{
		"model":      cfg.Model,
		"max_tokens": 8,
		"stream":     false,
		"messages": []map[string]any{
			{"role": "user", "content": "Reply OK"},
		},
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("anthropic-version", anthropicAPIVersion)
	if secret != "" {
		req.Header.Set("x-api-key", secret)
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return formatAPIHTTPError(resp.StatusCode, string(raw), secret, cfg.APIKey)
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
	return nil
}
