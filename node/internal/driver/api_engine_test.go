package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestOpenAISSEStreamingReasoningUsageAndFallback(t *testing.T) {
	var attempts atomic.Int32
	var gotAuth string
	var gotSystem string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		gotAuth = r.Header.Get("Authorization")
		var req map[string]any
		_ = json.NewDecoder(r.Body).Decode(&req)

		// First attempt returns 400 complaining about stream_options to verify automatic retry fallback.
		if attempts.Add(1) == 1 {
			if _, hasStreamOpts := req["stream_options"]; hasStreamOpts {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = w.Write([]byte(`{"error":{"message":"unknown parameter: stream_options"}}`))
				return
			}
		}

		if msgs, ok := req["messages"].([]any); ok && len(msgs) > 0 {
			if first, ok := msgs[0].(map[string]any); ok && first["role"] == "system" {
				gotSystem, _ = first["content"].(string)
			}
		}

		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		chunks := []string{
			`{"choices":[{"delta":{"reasoning_content":"先分析问题。"}}]}`,
			`{"choices":[{"delta":{"content":"你好，"}}]}`,
			`{"choices":[{"delta":{"content":"DeepSeek 已就绪！"}}]}`,
			`{"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":35,"total_tokens":155}}`,
		}
		for _, c := range chunks {
			_, _ = fmt.Fprintf(w, "data: %s\n\n", c)
			if flusher != nil {
				flusher.Flush()
			}
		}
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		if flusher != nil {
			flusher.Flush()
		}
	}))
	defer srv.Close()

	cfg := config.CustomEngineConfig{
		ID:            "deepseek",
		DisplayName:   "DeepSeek",
		Kind:          protocol.EngineKindAPIOpenAI,
		Provider:      "deepseek",
		BaseURL:       srv.URL + "/v1",
		Model:         "deepseek-reasoner",
		APIKey:        "sk-test-deepseek-secret-9999",
		ContextWindow: 128000,
		Enabled:       true,
	}
	drv := NewAPIEngineDriver(cfg)
	sess, err := drv.OpenSession(context.Background(), SessionOptions{
		SystemAppend: "Base primer",
		BootstrapCtx: "<agent_profile>DeepSeek Analyst</agent_profile>",
	})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()

	if sess.NativeID() != "" {
		t.Fatalf("expected empty NativeID for memory-backed API session, got %q", sess.NativeID())
	}

	if err := sess.SendPrompt(context.Background(), "hello"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}

	var thoughts, deltas strings.Builder
	var gotUsage *protocol.AgentEvent
	var completedStatus string

	timeout := time.After(5 * time.Second)
	for {
		select {
		case ev := <-sess.Events():
			switch ev.Kind {
			case "thought.delta":
				thoughts.WriteString(ev.Delta)
			case "message.delta":
				deltas.WriteString(ev.Delta)
			case "usage.updated":
				cp := ev
				gotUsage = &cp
			case "turn.completed":
				completedStatus = ev.Status
				goto done
			}
		case <-timeout:
			t.Fatal("timed out waiting for OpenAI SSE events")
		}
	}
done:
	if attempts.Load() != 2 {
		t.Fatalf("expected 2 attempts (stream_options fallback), got %d", attempts.Load())
	}
	if gotAuth != "Bearer sk-test-deepseek-secret-9999" {
		t.Fatalf("unexpected Authorization header: %q", gotAuth)
	}
	if !strings.Contains(gotSystem, "<agent_profile>DeepSeek Analyst</agent_profile>") {
		t.Fatalf("system prompt missing bootstrap context: %q", gotSystem)
	}
	if thoughts.String() != "先分析问题。" {
		t.Fatalf("unexpected thoughts: %q", thoughts.String())
	}
	if deltas.String() != "你好，DeepSeek 已就绪！" {
		t.Fatalf("unexpected message deltas: %q", deltas.String())
	}
	if gotUsage == nil || gotUsage.ContextTokens != 155 || gotUsage.ContextWindow != 128000 {
		t.Fatalf("unexpected usage event: %+v", gotUsage)
	}
	if completedStatus != "completed" {
		t.Fatalf("expected completed status, got %q", completedStatus)
	}
}

func TestOpenAIInterruptCancelsStream(t *testing.T) {
	started := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		_, _ = fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n")
		if flusher != nil {
			flusher.Flush()
		}
		select {
		case <-started:
		default:
			close(started)
		}
		<-r.Context().Done()
	}))
	defer srv.Close()

	drv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID:            "slow-openai",
		DisplayName:   "Slow OpenAI",
		Kind:          protocol.EngineKindAPIOpenAI,
		Provider:      "openai",
		BaseURL:       srv.URL + "/v1",
		Model:         "gpt-4.1",
		APIKey:        "sk-interrupt-test-1234",
		ContextWindow: 128000,
		Enabled:       true,
	})
	sess, err := drv.OpenSession(context.Background(), SessionOptions{})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()

	if err := sess.SendPrompt(context.Background(), "run long"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("server never started stream")
	}

	if err := sess.Interrupt(context.Background()); err != nil {
		t.Fatalf("Interrupt: %v", err)
	}

	timeout := time.After(3 * time.Second)
	for {
		select {
		case ev := <-sess.Events():
			if ev.Kind == "turn.completed" {
				if ev.Status != "interrupted" {
					t.Fatalf("expected interrupted status, got %q", ev.Status)
				}
				return
			}
		case <-timeout:
			t.Fatal("timed out waiting for interrupted turn.completed")
		}
	}
}

func TestAnthropicSSEHeadersThinkingUsageAndInterrupt(t *testing.T) {
	var gotKey, gotVer string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		gotKey = r.Header.Get("x-api-key")
		gotVer = r.Header.Get("anthropic-version")

		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		events := []struct{ name, data string }{
			{"message_start", `{"type":"message_start","message":{"usage":{"input_tokens":88}}}`},
			{"content_block_delta", `{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"检查边界条件。"}}`},
			{"content_block_delta", `{"type":"content_block_delta","delta":{"type":"text_delta","text":"Anthropic 回复正常。"}}`},
			{"message_delta", `{"type":"message_delta","usage":{"output_tokens":24}}`},
			{"message_stop", `{"type":"message_stop"}`},
		}
		for _, e := range events {
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", e.name, e.data)
			if flusher != nil {
				flusher.Flush()
			}
		}
	}))
	defer srv.Close()

	drv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID:            "anthropic-api",
		DisplayName:   "Anthropic API",
		Kind:          protocol.EngineKindAPIAnthropic,
		Provider:      "anthropic",
		BaseURL:       srv.URL,
		Model:         "claude-sonnet-4-20250514",
		APIKey:        "sk-ant-test-key-4321",
		ContextWindow: 200000,
		Enabled:       true,
	})
	sess, err := drv.OpenSession(context.Background(), SessionOptions{BootstrapCtx: "memory block"})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()

	if err := sess.SendPrompt(context.Background(), "hi"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}

	var thought, text string
	var usage *protocol.AgentEvent
	timeout := time.After(5 * time.Second)
	for {
		select {
		case ev := <-sess.Events():
			switch ev.Kind {
			case "thought.delta":
				thought += ev.Delta
			case "message.delta":
				text += ev.Delta
			case "usage.updated":
				cp := ev
				usage = &cp
			case "turn.completed":
				if ev.Status != "completed" {
					t.Fatalf("expected completed, got %q", ev.Status)
				}
				goto check
			}
		case <-timeout:
			t.Fatal("timed out waiting for Anthropic SSE events")
		}
	}
check:
	if gotKey != "sk-ant-test-key-4321" || gotVer != anthropicAPIVersion {
		t.Fatalf("unexpected headers: key=%q ver=%q", gotKey, gotVer)
	}
	if thought != "检查边界条件。" || text != "Anthropic 回复正常。" {
		t.Fatalf("unexpected content: thought=%q text=%q", thought, text)
	}
	if usage == nil || usage.InputTokens != 88 || usage.OutputTokens != 24 || usage.ContextTokens != 112 {
		t.Fatalf("unexpected usage: %+v", usage)
	}

	// Test interrupt on slow Anthropic stream.
	started := make(chan struct{})
	slowSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		_, _ = fmt.Fprint(w, "event: message_start\ndata: {\"type\":\"message_start\"}\n\n")
		if flusher != nil {
			flusher.Flush()
		}
		select {
		case <-started:
		default:
			close(started)
		}
		<-r.Context().Done()
	}))
	defer slowSrv.Close()

	slowDrv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID:            "anthropic-slow",
		DisplayName:   "Anthropic Slow",
		Kind:          protocol.EngineKindAPIAnthropic,
		Provider:      "anthropic",
		BaseURL:       slowSrv.URL,
		Model:         "claude-sonnet-4-20250514",
		APIKey:        "sk-ant-slow-key-1111",
		ContextWindow: 200000,
		Enabled:       true,
	})
	slowSess, err := slowDrv.OpenSession(context.Background(), SessionOptions{})
	if err != nil {
		t.Fatalf("OpenSession slow: %v", err)
	}
	defer slowSess.Close()
	_ = slowSess.SendPrompt(context.Background(), "slow")
	<-started
	_ = slowSess.Interrupt(context.Background())
	for {
		select {
		case ev := <-slowSess.Events():
			if ev.Kind == "turn.completed" {
				if ev.Status != "interrupted" {
					t.Fatalf("expected interrupted, got %q", ev.Status)
				}
				return
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for Anthropic interrupt")
		}
	}
}

func TestTestAPIEngineSuccessAndSanitizedErrors(t *testing.T) {
	secret := "sk-super-secret-do-not-leak-7777"
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"ok","choices":[{"message":{"content":"OK"}}]}`))
	}))
	defer okSrv.Close()

	ms, err := TestAPIEngine(context.Background(), config.CustomEngineConfig{
		ID:          "deepseek",
		DisplayName: "DeepSeek",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     okSrv.URL + "/v1",
		Model:       "deepseek-chat",
		APIKey:      secret,
		Enabled:     true,
	})
	if err != nil {
		t.Fatalf("expected TestAPIEngine ok, got %v", err)
	}
	if ms < 0 {
		t.Fatalf("invalid latency: %d", ms)
	}

	// 401 response echoing secret back must be strictly redacted.
	errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = fmt.Fprintf(w, `{"error":"invalid api key %s"}`, secret)
	}))
	defer errSrv.Close()

	_, err = TestAPIEngine(context.Background(), config.CustomEngineConfig{
		ID:          "deepseek",
		DisplayName: "DeepSeek",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     errSrv.URL + "/v1",
		Model:       "deepseek-chat",
		APIKey:      secret,
		Enabled:     true,
	})
	if err == nil {
		t.Fatal("expected 401 error")
	}
	if strings.Contains(err.Error(), secret) {
		t.Fatalf("TestAPIEngine leaked plaintext secret in error: %v", err)
	}
	if !strings.Contains(err.Error(), "401") {
		t.Fatalf("expected HTTP 401 mention in error: %v", err)
	}

	// 404 model not found on Anthropic.
	notFoundSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"error":{"message":"model not found"}}`))
	}))
	defer notFoundSrv.Close()

	_, err = TestAPIEngine(context.Background(), config.CustomEngineConfig{
		ID:          "anthropic-api",
		DisplayName: "Anthropic",
		Kind:        protocol.EngineKindAPIAnthropic,
		Provider:    "anthropic",
		BaseURL:     notFoundSrv.URL,
		Model:       "missing-model",
		APIKey:      "sk-ant-secret-8888",
		Enabled:     true,
	})
	if err == nil || !strings.Contains(err.Error(), "404") {
		t.Fatalf("expected HTTP 404 error, got: %v", err)
	}
}
