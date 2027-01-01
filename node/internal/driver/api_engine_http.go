package driver

import (
	"context"
	"encoding/base64"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (s *apiSession) historyBudget() int {
	window := s.cfg.ContextWindow
	if window <= 0 {
		window = config.DefaultContextWindowForProvider(s.cfg.Provider)
	}
	budget := int(float64(window) * 0.85)
	if budget < 4096 {
		budget = 4096
	}
	return budget
}

func (s *apiSession) trimHistoryLocked() {
	s.history = trimAPIChatHistory(s.systemPrompt, s.history, s.historyBudget(), 2)
}

// trimAPIChatHistory trims oldest turns to stay within the token budget while
// preserving the strict user/assistant alternation and leading-user invariant
// required by Anthropic Messages API.
func trimAPIChatHistory(systemPrompt string, msgs []apiChatMessage, budget int, minKeep int) []apiChatMessage {
	if len(msgs) == 0 {
		return nil
	}
	out := make([]apiChatMessage, len(msgs))
	copy(out, msgs)
	if minKeep < 1 {
		minKeep = 1
	}
	for len(out) > minKeep && estimateConversationTokens(systemPrompt, out, "") > budget {
		if len(out) >= minKeep+2 && out[0].Role == "user" && out[1].Role == "assistant" {
			out = out[2:]
		} else {
			out = out[1:]
		}
	}
	for len(out) > 0 && out[0].Role != "user" {
		out = out[1:]
	}
	return out
}

func buildAPIUserMessage(text string, attachments []PromptAttachment) apiChatMessage {
	msg := apiChatMessage{Role: "user", Text: text}
	var nonImageNotes []string
	for _, att := range attachments {
		mime := strings.ToLower(strings.TrimSpace(att.MimeType))
		if strings.HasPrefix(mime, "image/") {
			b64 := strings.TrimSpace(att.DataBase64)
			if b64 == "" && strings.TrimSpace(att.Path) != "" {
				if raw, err := os.ReadFile(att.Path); err == nil && len(raw) > 0 && len(raw) <= apiMaxImageBytes {
					b64 = base64.StdEncoding.EncodeToString(raw)
				}
			}
			if b64 != "" {
				msg.Images = append(msg.Images, apiChatImage{
					MimeType:   mime,
					DataBase64: b64,
				})
				continue
			}
		}
		if strings.TrimSpace(att.Name) != "" {
			nonImageNotes = append(nonImageNotes, fmt.Sprintf("[Attachment: %s (%s)]", att.Name, att.Path))
		}
	}
	if len(nonImageNotes) > 0 {
		noteBlock := strings.Join(nonImageNotes, "\n")
		if strings.TrimSpace(msg.Text) != "" {
			msg.Text = msg.Text + "\n\n" + noteBlock
		} else {
			msg.Text = noteBlock
		}
	}
	return msg
}

func estimateTextTokens(s string) int {
	if s == "" {
		return 0
	}
	runes := utf8.RuneCountInString(s)
	// Conservative approximation for mixed Chinese/English text (~2.2 runes per token).
	tok := (runes*10 + 21) / 22
	if tok < 1 {
		tok = 1
	}
	return tok
}

func estimateConversationTokens(systemPrompt string, history []apiChatMessage, reply string) int {
	total := estimateTextTokens(systemPrompt) + estimateTextTokens(reply)
	for _, m := range history {
		total += 6 + estimateTextTokens(m.Text) + len(m.Images)*512
	}
	return total
}

// TestAPIEngine performs a lightweight real request (15s timeout) to verify key & model reachability.
func TestAPIEngine(ctx context.Context, cfg config.CustomEngineConfig) (int64, error) {
	if err := config.ValidateCustomEngineConfig(&cfg); err != nil {
		return 0, err
	}
	secret, envVar, missing := config.ResolveAPIKey(cfg.APIKey)
	if missing {
		return 0, fmt.Errorf("本机环境变量 $%s 未设置", envVar)
	}
	testCtx, cancel := context.WithTimeout(ctx, apiTestTimeout)
	defer cancel()

	client := newAPIHTTPClient(cfg.BaseURL, apiTestTimeout)
	start := time.Now()
	var err error
	switch cfg.Kind {
	case protocol.EngineKindAPIAnthropic:
		err = testAnthropicEngine(testCtx, client, cfg, secret)
	default:
		err = testOpenAIEngine(testCtx, client, cfg, secret)
	}
	latencyMs := time.Since(start).Milliseconds()
	if err != nil {
		return latencyMs, fmt.Errorf("%s", config.SanitizeSecret(err.Error(), secret, cfg.APIKey))
	}
	return latencyMs, nil
}

// newAPIHTTPClient builds an HTTP client that honors macOS system proxies for remote endpoints
// while explicitly bypassing proxies for localhost / 127.0.0.1 / ::1 (protecting Ollama).
func newAPIHTTPClient(targetURL string, totalTimeout time.Duration) *http.Client {
	dialer := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
	tr := &http.Transport{
		DialContext:           dialer.DialContext,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: 60 * time.Second,
		IdleConnTimeout:       90 * time.Second,
	}
	if config.IsLocalhostURL(targetURL) {
		tr.Proxy = nil
	} else {
		tr.Proxy = resolveAPIProxyFunc()
	}
	if totalTimeout > 0 && totalTimeout < tr.ResponseHeaderTimeout {
		tr.ResponseHeaderTimeout = totalTimeout
	}
	return &http.Client{Transport: tr, Timeout: totalTimeout}
}

func resolveAPIProxyFunc() func(*http.Request) (*url.URL, error) {
	if hasProxyEnv(os.Environ()) || runtime.GOOS != "darwin" {
		return http.ProxyFromEnvironment
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "scutil", "--proxy").Output()
	if err != nil || len(out) == 0 {
		return http.ProxyFromEnvironment
	}
	var httpProxy, httpsProxy *url.URL
	for _, kv := range parseMacOSProxy(string(out)) {
		if strings.HasPrefix(kv, "HTTP_PROXY=") {
			httpProxy, _ = url.Parse(strings.TrimPrefix(kv, "HTTP_PROXY="))
		} else if strings.HasPrefix(kv, "HTTPS_PROXY=") {
			httpsProxy, _ = url.Parse(strings.TrimPrefix(kv, "HTTPS_PROXY="))
		}
	}
	if httpProxy == nil && httpsProxy == nil {
		return http.ProxyFromEnvironment
	}
	return func(req *http.Request) (*url.URL, error) {
		if req != nil && req.URL != nil && config.IsLocalhostURL(req.URL.String()) {
			return nil, nil
		}
		if req != nil && req.URL != nil && req.URL.Scheme == "http" && httpProxy != nil {
			return httpProxy, nil
		}
		if httpsProxy != nil {
			return httpsProxy, nil
		}
		return httpProxy, nil
	}
}

func formatAPIHTTPError(status int, bodySnippet string, secrets ...string) error {
	clean := strings.TrimSpace(config.SanitizeSecret(bodySnippet, secrets...))
	if len(clean) > 220 {
		clean = clean[:220] + "…"
	}
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		if clean != "" {
			return fmt.Errorf("鉴权失败（HTTP %d，请检查 API Key）：%s", status, clean)
		}
		return fmt.Errorf("鉴权失败（HTTP %d，请检查 API Key 是否有效）", status)
	case http.StatusNotFound:
		if clean != "" {
			return fmt.Errorf("接口地址或模型不存在（HTTP 404）：%s", clean)
		}
		return fmt.Errorf("接口地址或模型不存在（HTTP 404），请检查 Base URL 与模型名")
	case http.StatusTooManyRequests:
		if clean != "" {
			return fmt.Errorf("请求频率受限或额度不足（HTTP 429）：%s", clean)
		}
		return fmt.Errorf("请求频率受限或额度不足（HTTP 429）")
	default:
		if clean != "" {
			return fmt.Errorf("接口返回 HTTP %d：%s", status, clean)
		}
		return fmt.Errorf("接口返回 HTTP %d", status)
	}
}
