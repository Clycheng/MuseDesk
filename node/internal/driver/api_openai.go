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

func openAIEndpointURL(baseURL string) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if strings.HasSuffix(base, "/chat/completions") {
		return base
	}
	return base + "/chat/completions"
}

func buildOpenAIMessages(systemPrompt string, history []apiChatMessage) []map[string]any {
	msgs := make([]map[string]any, 0, len(history)+1)
	if strings.TrimSpace(systemPrompt) != "" {
		msgs = append(msgs, map[string]any{
			"role":    "system",
			"content": systemPrompt,
		})
	}
	for _, m := range history {
		if len(m.Images) == 0 {
			msgs = append(msgs, map[string]any{
				"role":    m.Role,
				"content": m.Text,
			})
			continue
		}
		parts := make([]map[string]any, 0, len(m.Images)+1)
		if m.Text != "" {
			parts = append(parts, map[string]any{
				"type": "text",
				"text": m.Text,
			})
		}
		for _, img := range m.Images {
			parts = append(parts, map[string]any{
				"type": "image_url",
				"image_url": map[string]any{
					"url": fmt.Sprintf("data:%s;base64,%s", img.MimeType, img.DataBase64),
				},
			})
		}
		msgs = append(msgs, map[string]any{
			"role":    m.Role,
			"content": parts,
		})
	}
	return msgs
}

func (s *apiSession) streamOpenAIStep(ctx context.Context, turnID string, messages []map[string]any, tools []map[string]any) apiStepResult {
	endpoint := openAIEndpointURL(s.cfg.BaseURL)

	doRequest := func(includeStreamOpts bool) (*http.Response, error) {
		payload := map[string]any{
			"model":    s.cfg.Model,
			"messages": messages,
			"stream":   true,
		}
		if len(tools) > 0 {
			payload["tools"] = tools
		}
		if includeStreamOpts {
			payload["stream_options"] = map[string]any{"include_usage": true}
		}
		bodyBytes, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "text/event-stream")
		if s.secret != "" {
			req.Header.Set("Authorization", "Bearer "+s.secret)
		}
		return s.client.Do(req)
	}

	resp, err := doRequest(true)
	if err != nil {
		return apiStepResult{Err: err}
	}
	if resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnprocessableEntity {
		errRaw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
		rawStr := string(errRaw)
		// If the error is specifically about tools being unsupported, surface it directly for tool degradation.
		if len(tools) > 0 && isToolsUnsupportedError(resp.StatusCode, rawStr) {
			return apiStepResult{
				HTTPStatus: resp.StatusCode,
				RawErrBody: rawStr,
				Err:        formatAPIHTTPError(resp.StatusCode, rawStr, s.secret, s.cfg.APIKey),
			}
		}
		low := strings.ToLower(rawStr)
		if strings.Contains(low, "stream_options") || strings.Contains(low, "unknown") || strings.Contains(low, "unrecognized") || strings.Contains(low, "extra_forbidden") {
			resp, err = doRequest(false)
			if err != nil {
				return apiStepResult{Err: err}
			}
		} else {
			return apiStepResult{
				HTTPStatus: resp.StatusCode,
				RawErrBody: rawStr,
				Err:        formatAPIHTTPError(resp.StatusCode, rawStr, s.secret, s.cfg.APIKey),
			}
		}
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
	var inTok, outTok, totalTok int
	var finishReason string

	type toolAcc struct {
		id   string
		name string
		args strings.Builder
	}
	toolByIdx := map[int]*toolAcc{}
	var toolOrder []int

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 64*1024), apiMaxScannerTokenBytes)

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, ":") {
			continue
		}
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "" {
			continue
		}
		if data == "[DONE]" {
			break
		}
		var chunk struct {
			Choices []struct {
				FinishReason string `json:"finish_reason"`
				Delta        struct {
					Content          string `json:"content"`
					ReasoningContent string `json:"reasoning_content"`
					Reasoning        string `json:"reasoning"`
					ToolCalls        []struct {
						Index    int    `json:"index"`
						ID       string `json:"id"`
						Type     string `json:"type"`
						Function struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
				} `json:"delta"`
			} `json:"choices"`
			Usage *struct {
				PromptTokens     int `json:"prompt_tokens"`
				CompletionTokens int `json:"completion_tokens"`
				TotalTokens      int `json:"total_tokens"`
			} `json:"usage"`
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			continue
		}
		if chunk.Error != nil && strings.TrimSpace(chunk.Error.Message) != "" {
			return apiStepResult{
				Text:         reply.String(),
				InputTokens:  inTok,
				OutputTokens: outTok,
				TotalTokens:  totalTok,
				Err:          fmt.Errorf("%s", chunk.Error.Message),
			}
		}
		if chunk.Usage != nil {
			if chunk.Usage.PromptTokens > 0 {
				inTok = chunk.Usage.PromptTokens
			}
			if chunk.Usage.CompletionTokens > 0 {
				outTok = chunk.Usage.CompletionTokens
			}
			if chunk.Usage.TotalTokens > 0 {
				totalTok = chunk.Usage.TotalTokens
			}
		}
		if len(chunk.Choices) > 0 {
			ch := chunk.Choices[0]
			if ch.FinishReason != "" {
				finishReason = ch.FinishReason
			}
			delta := ch.Delta
			thought := delta.ReasoningContent
			if thought == "" {
				thought = delta.Reasoning
			}
			if thought != "" {
				s.emit(protocol.AgentEvent{
					Kind:   "thought.delta",
					TurnID: turnID,
					Engine: protocol.EngineID(s.cfg.ID),
					Delta:  thought,
				})
			}
			if delta.Content != "" {
				reply.WriteString(delta.Content)
				s.emit(protocol.AgentEvent{
					Kind:   "message.delta",
					TurnID: turnID,
					Engine: protocol.EngineID(s.cfg.ID),
					Delta:  delta.Content,
				})
			}
			for _, tc := range delta.ToolCalls {
				acc, ok := toolByIdx[tc.Index]
				if !ok {
					acc = &toolAcc{}
					toolByIdx[tc.Index] = acc
					toolOrder = append(toolOrder, tc.Index)
				}
				if tc.ID != "" {
					acc.id = tc.ID
				}
				if tc.Function.Name != "" {
					acc.name += tc.Function.Name
				}
				if tc.Function.Arguments != "" {
					acc.args.WriteString(tc.Function.Arguments)
				}
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return apiStepResult{
			Text:         reply.String(),
			InputTokens:  inTok,
			OutputTokens: outTok,
			TotalTokens:  totalTok,
			Err:          err,
		}
	}

	var calls []apiToolCall
	for i, idx := range toolOrder {
		acc := toolByIdx[idx]
		if strings.TrimSpace(acc.name) == "" {
			continue
		}
		id := strings.TrimSpace(acc.id)
		if id == "" {
			id = fmt.Sprintf("call_%d_%d", time.Now().UnixNano(), i)
		}
		argsStr := strings.TrimSpace(acc.args.String())
		if argsStr == "" {
			argsStr = "{}"
		}
		calls = append(calls, apiToolCall{
			ID:        id,
			Name:      strings.TrimSpace(acc.name),
			Arguments: argsStr,
		})
	}

	return apiStepResult{
		Text:         reply.String(),
		ToolCalls:    calls,
		FinishReason: finishReason,
		InputTokens:  inTok,
		OutputTokens: outTok,
		TotalTokens:  totalTok,
	}
}

func testOpenAIEngine(ctx context.Context, client *http.Client, cfg config.CustomEngineConfig, secret string) error {
	endpoint := openAIEndpointURL(cfg.BaseURL)
	payload := map[string]any{
		"model":      cfg.Model,
		"stream":     false,
		"max_tokens": 8,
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
	if secret != "" {
		req.Header.Set("Authorization", "Bearer "+secret)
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
