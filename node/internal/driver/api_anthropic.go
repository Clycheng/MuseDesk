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
	"time"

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

func (s *apiSession) streamAnthropicStep(ctx context.Context, turnID string, messages []map[string]any, tools []map[string]any) apiStepResult {
	endpoint := anthropicEndpointURL(s.cfg.BaseURL)
	payload := map[string]any{
		"model":      s.cfg.Model,
		"max_tokens": 8192,
		"messages":   messages,
		"stream":     true,
	}
	if len(tools) > 0 {
		payload["tools"] = tools
	}
	if strings.TrimSpace(s.systemPrompt) != "" {
		payload["system"] = s.systemPrompt
	}

	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return apiStepResult{Err: err}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return apiStepResult{Err: err}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("anthropic-version", anthropicAPIVersion)
	if s.secret != "" {
		req.Header.Set("x-api-key", s.secret)
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return apiStepResult{Err: err}
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		errRaw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		rawStr := string(errRaw)
		return apiStepResult{
			HTTPStatus: resp.StatusCode,
			RawErrBody: rawStr,
			Err:        formatAPIHTTPError(resp.StatusCode, rawStr, s.secret, s.cfg.APIKey),
		}
	}

	var reply strings.Builder
	var inTok, outTok int
	var curEvent string
	var stopReason string

	type toolUseAcc struct {
		id          string
		name        string
		initialJSON string
		partial     strings.Builder
	}
	toolByIdx := map[int]*toolUseAcc{}
	var toolOrder []int

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 64*1024), apiMaxScannerTokenBytes)

	collectToolCalls := func() []apiToolCall {
		var calls []apiToolCall
		for i, idx := range toolOrder {
			acc := toolByIdx[idx]
			if strings.TrimSpace(acc.name) == "" {
				continue
			}
			id := strings.TrimSpace(acc.id)
			if id == "" {
				id = fmt.Sprintf("toolu_%d_%d", time.Now().UnixNano(), i)
			}
			argsStr := strings.TrimSpace(acc.partial.String())
			if argsStr == "" {
				argsStr = strings.TrimSpace(acc.initialJSON)
			}
			if argsStr == "" {
				argsStr = "{}"
			}
			calls = append(calls, apiToolCall{
				ID:        id,
				Name:      strings.TrimSpace(acc.name),
				Arguments: argsStr,
			})
		}
		return calls
	}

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
			Type         string `json:"type"`
			Index        int    `json:"index"`
			ContentBlock *struct {
				Type  string          `json:"type"`
				ID    string          `json:"id"`
				Name  string          `json:"name"`
				Input json.RawMessage `json:"input"`
			} `json:"content_block"`
			Message *struct {
				Usage *struct {
					InputTokens  int `json:"input_tokens"`
					OutputTokens int `json:"output_tokens"`
				} `json:"usage"`
			} `json:"message"`
			Delta *struct {
				Type        string `json:"type"`
				Text        string `json:"text"`
				Thinking    string `json:"thinking"`
				PartialJSON string `json:"partial_json"`
				StopReason  string `json:"stop_reason"`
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
		case "content_block_start":
			if ev.ContentBlock != nil && ev.ContentBlock.Type == "tool_use" {
				acc := &toolUseAcc{
					id:   ev.ContentBlock.ID,
					name: ev.ContentBlock.Name,
				}
				if len(ev.ContentBlock.Input) > 0 && string(ev.ContentBlock.Input) != "{}" && string(ev.ContentBlock.Input) != "null" {
					acc.initialJSON = string(ev.ContentBlock.Input)
				}
				toolByIdx[ev.Index] = acc
				toolOrder = append(toolOrder, ev.Index)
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
				case "input_json_delta":
					if acc, ok := toolByIdx[ev.Index]; ok && ev.Delta.PartialJSON != "" {
						acc.partial.WriteString(ev.Delta.PartialJSON)
					}
				}
			}
		case "message_delta":
			if ev.Delta != nil && ev.Delta.StopReason != "" {
				stopReason = ev.Delta.StopReason
			}
			if ev.Usage != nil {
				if ev.Usage.InputTokens > 0 {
					inTok = ev.Usage.InputTokens
				}
				if ev.Usage.OutputTokens > 0 {
					outTok = ev.Usage.OutputTokens
				}
			}
		case "message_stop":
			return apiStepResult{
				Text:         reply.String(),
				ToolCalls:    collectToolCalls(),
				FinishReason: stopReason,
				InputTokens:  inTok,
				OutputTokens: outTok,
				TotalTokens:  inTok + outTok,
			}
		case "error":
			msg := "Anthropic API stream error"
			if ev.Error != nil && strings.TrimSpace(ev.Error.Message) != "" {
				msg = ev.Error.Message
			}
			return apiStepResult{
				Text:         reply.String(),
				InputTokens:  inTok,
				OutputTokens: outTok,
				TotalTokens:  inTok + outTok,
				Err:          fmt.Errorf("%s", msg),
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return apiStepResult{
			Text:         reply.String(),
			InputTokens:  inTok,
			OutputTokens: outTok,
			TotalTokens:  inTok + outTok,
			Err:          err,
		}
	}
	return apiStepResult{
		Text:         reply.String(),
		ToolCalls:    collectToolCalls(),
		FinishReason: stopReason,
		InputTokens:  inTok,
		OutputTokens: outTok,
		TotalTokens:  inTok + outTok,
	}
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
