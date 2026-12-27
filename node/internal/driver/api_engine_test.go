package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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

func TestAnthropicHistoryRollbackOnErrorAndEmptyReply(t *testing.T) {
	var callCount atomic.Int32
	var seenBatches [][]map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []map[string]any `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		seenBatches = append(seenBatches, req.Messages)

		// Enforce Anthropic strict alternating user/assistant & leading-user rule on every request.
		if len(req.Messages) == 0 || req.Messages[0]["role"] != "user" {
			http.Error(w, "first message must have role user", http.StatusBadRequest)
			return
		}
		for i := 1; i < len(req.Messages); i++ {
			if req.Messages[i]["role"] == req.Messages[i-1]["role"] {
				http.Error(w, "consecutive identical roles not allowed", http.StatusBadRequest)
				return
			}
		}

		n := callCount.Add(1)
		switch n {
		case 1:
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"message":"rate limit exceeded"}}`))
			return
		case 2:
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"error":{"message":"upstream temporary error"}}`))
			return
		case 3:
			// Empty text reply (e.g., stop without text delta) must not leave an orphaned user turn.
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprint(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":10}}}\n\n")
			_, _ = fmt.Fprint(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
			return
		default:
			w.Header().Set("Content-Type", "text/event-stream")
			reply := fmt.Sprintf("reply-%d", n)
			_, _ = fmt.Fprintf(w, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":12}}}\n\n")
			_, _ = fmt.Fprintf(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":%q}}\n\n", reply)
			_, _ = fmt.Fprint(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":4}}\n\n")
			_, _ = fmt.Fprint(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		}
	}))
	defer srv.Close()

	drv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID:            "anthropic-rollback",
		DisplayName:   "Anthropic Rollback",
		Kind:          protocol.EngineKindAPIAnthropic,
		Provider:      "anthropic",
		BaseURL:       srv.URL,
		Model:         "claude-sonnet-4-20250514",
		APIKey:        "sk-ant-rollback-1234",
		ContextWindow: 200000,
		Enabled:       true,
	})
	sess, err := drv.OpenSession(context.Background(), SessionOptions{})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()

	waitTurn := func(prompt string) (string, string) {
		if err := sess.SendPrompt(context.Background(), prompt); err != nil {
			t.Fatalf("SendPrompt(%q): %v", prompt, err)
		}
		var text strings.Builder
		timeout := time.After(5 * time.Second)
		for {
			select {
			case ev := <-sess.Events():
				switch ev.Kind {
				case "message.delta":
					text.WriteString(ev.Delta)
				case "turn.completed":
					return ev.Status, text.String()
				}
			case <-timeout:
				t.Fatalf("timed out waiting for turn %q", prompt)
			}
		}
	}

	if st, _ := waitTurn("turn-1-429"); st != "failed" {
		t.Fatalf("turn 1 expected failed, got %q", st)
	}
	if st, _ := waitTurn("turn-2-500"); st != "failed" {
		t.Fatalf("turn 2 expected failed, got %q", st)
	}
	if st, txt := waitTurn("turn-3-empty"); st != "completed" || txt != "" {
		t.Fatalf("turn 3 expected completed empty, got status=%q text=%q", st, txt)
	}
	if st, txt := waitTurn("turn-4-ok"); st != "completed" || txt != "reply-4" {
		t.Fatalf("turn 4 expected completed reply-4, got status=%q text=%q", st, txt)
	}
	if st, txt := waitTurn("turn-5-ok"); st != "completed" || txt != "reply-5" {
		t.Fatalf("turn 5 expected completed reply-5, got status=%q text=%q", st, txt)
	}

	if len(seenBatches) != 5 {
		t.Fatalf("expected 5 requests, got %d", len(seenBatches))
	}
	// Request 4 (after 429, 500, empty) must contain only turn-4-ok.
	if len(seenBatches[3]) != 1 || seenBatches[3][0]["role"] != "user" || seenBatches[3][0]["content"] != "turn-4-ok" {
		t.Fatalf("unexpected batch 4 messages: %#v", seenBatches[3])
	}
	// Request 5 must contain strict alternating user -> assistant -> user.
	if len(seenBatches[4]) != 3 {
		t.Fatalf("expected 3 messages in batch 5, got %d: %#v", len(seenBatches[4]), seenBatches[4])
	}
	expectedRoles := []string{"user", "assistant", "user"}
	for i, role := range expectedRoles {
		if seenBatches[4][i]["role"] != role {
			t.Fatalf("batch 5 msg[%d] role=%v want=%s", i, seenBatches[4][i]["role"], role)
		}
	}
}

func TestAnthropicHistoryTrimAlwaysStartsWithUser(t *testing.T) {
	// Direct unit check on trimAPIChatHistory when trimming an odd/even history over budget.
	chunk := strings.Repeat("x", 6000) // ~1500 tokens each
	history := []apiChatMessage{
		{Role: "user", Text: "u1 " + chunk},
		{Role: "assistant", Text: "a1 " + chunk},
		{Role: "user", Text: "u2 " + chunk},
		{Role: "assistant", Text: "a2 " + chunk},
		{Role: "user", Text: "u3 " + chunk},
		{Role: "assistant", Text: "a3 " + chunk},
		{Role: "user", Text: "u4 current"},
	}

	// Budget of 4096 forces trimming multiple old turns while preserving leading-user and alternation.
	trimmed := trimAPIChatHistory("", history, 4096, 1)
	if len(trimmed) == 0 {
		t.Fatal("expected non-empty trimmed history")
	}
	if trimmed[0].Role != "user" {
		t.Fatalf("trimmed history must start with user, got %q", trimmed[0].Role)
	}
	if trimmed[len(trimmed)-1].Text != "u4 current" {
		t.Fatalf("expected latest user prompt preserved, got %q", trimmed[len(trimmed)-1].Text)
	}
	for i := 1; i < len(trimmed); i++ {
		if trimmed[i].Role == trimmed[i-1].Role {
			t.Fatalf("non-alternating roles at %d: %q followed by %q", i, trimmed[i-1].Role, trimmed[i].Role)
		}
	}

	// Leading orphaned assistant message must also be stripped.
	orphaned := []apiChatMessage{
		{Role: "assistant", Text: "orphan"},
		{Role: "user", Text: "u1"},
		{Role: "assistant", Text: "a1"},
	}
	cleaned := trimAPIChatHistory("", orphaned, 4096, 2)
	if len(cleaned) != 2 || cleaned[0].Role != "user" {
		t.Fatalf("expected leading assistant stripped, got %#v", cleaned)
	}

	// End-to-end multi-turn Anthropic test with tight budget confirming server never sees assistant-first messages.
	var requestCount atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []map[string]any `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if len(req.Messages) == 0 || req.Messages[0]["role"] != "user" {
			http.Error(w, fmt.Sprintf("first message role=%v want user", req.Messages[0]["role"]), http.StatusBadRequest)
			return
		}
		for i := 1; i < len(req.Messages); i++ {
			if req.Messages[i]["role"] == req.Messages[i-1]["role"] {
				http.Error(w, "consecutive identical roles", http.StatusBadRequest)
				return
			}
		}
		idx := requestCount.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		reply := fmt.Sprintf("ack-%d-%s", idx, strings.Repeat("r", 5000))
		_, _ = fmt.Fprintf(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":%q}}\n\n", reply)
		_, _ = fmt.Fprint(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
	}))
	defer srv.Close()

	drv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID:            "anthropic-trim",
		DisplayName:   "Anthropic Trim",
		Kind:          protocol.EngineKindAPIAnthropic,
		Provider:      "anthropic",
		BaseURL:       srv.URL,
		Model:         "claude-sonnet-4-20250514",
		APIKey:        "sk-ant-trim-1234",
		ContextWindow: 4096,
		Enabled:       true,
	})
	sess, err := drv.OpenSession(context.Background(), SessionOptions{})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()

	for i := 1; i <= 5; i++ {
		if err := sess.SendPrompt(context.Background(), fmt.Sprintf("prompt-%d-%s", i, strings.Repeat("p", 5000))); err != nil {
			t.Fatalf("SendPrompt %d: %v", i, err)
		}
		timeout := time.After(5 * time.Second)
	loop:
		for {
			select {
			case ev := <-sess.Events():
				if ev.Kind == "turn.completed" {
					if ev.Status != "completed" {
						t.Fatalf("turn %d expected completed, got %q", i, ev.Status)
					}
					break loop
				}
			case <-timeout:
				t.Fatalf("turn %d timed out", i)
			}
		}
	}
	if requestCount.Load() != 5 {
		t.Fatalf("expected 5 successful turns, got %d", requestCount.Load())
	}
}

func TestOpenAIStreamingToolCallingLoopAndStepLimit(t *testing.T) {
	wsDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(wsDir, "data.txt"), []byte("revenue=42000\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	var step atomic.Int32
	var sawToolResult string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []map[string]any `json:"messages"`
			Tools    []any            `json:"tools"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)

		cur := step.Add(1)
		switch cur {
		case 1:
			if len(req.Tools) != 7 {
				http.Error(w, fmt.Sprintf("expected 7 tools, got %d", len(req.Tools)), http.StatusBadRequest)
				return
			}
			// Stream fragmented tool_calls across multiple chunks.
			chunks := []string{
				`{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_read_1","type":"function","function":{"name":"fs_read","arguments":"{\"path\":"}}]}}]}`,
				`{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"data.txt\"}"}}]},"finish_reason":"tool_calls"}]}`,
				`{"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":15,"total_tokens":115}}`,
			}
			for _, c := range chunks {
				_, _ = fmt.Fprintf(w, "data: %s\n\n", c)
				if flusher != nil {
					flusher.Flush()
				}
			}
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		case 2:
			for _, m := range req.Messages {
				if m["role"] == "tool" {
					sawToolResult, _ = m["content"].(string)
				}
			}
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"content":"营收为 42000。"}}]}`+"\n\n")
			_, _ = fmt.Fprint(w, `data: {"choices":[],"usage":{"prompt_tokens":160,"completion_tokens":12,"total_tokens":172}}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		}
	}))
	defer srv.Close()

	drv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID:          "deepseek",
		DisplayName: "DeepSeek",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     srv.URL + "/v1",
		Model:       "deepseek-chat",
		APIKey:      "sk-openai-tools-1234",
		Enabled:     true,
	})
	if !drv.Capabilities().SupportsTools {
		t.Fatalf("expected SupportsTools=true by default")
	}
	sess, err := drv.OpenSession(context.Background(), SessionOptions{
		WorkspacePath: wsDir,
		Permission:    protocol.PermissionAuto,
	})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()

	if err := sess.SendPrompt(context.Background(), "请查 data.txt"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}
	var gotText string
	var toolStarted, toolDone bool
	timeout := time.After(5 * time.Second)
loop1:
	for {
		select {
		case ev := <-sess.Events():
			switch ev.Kind {
			case "tool.started":
				if ev.Name == "fs_read" {
					toolStarted = true
				}
			case "tool.completed":
				if ev.Name == "fs_read" && ev.OK != nil && *ev.OK {
					toolDone = true
				}
			case "message.delta":
				gotText += ev.Delta
			case "turn.completed":
				if ev.Status != "completed" {
					t.Fatalf("expected completed, got %q", ev.Status)
				}
				break loop1
			}
		case <-timeout:
			t.Fatal("timed out waiting for OpenAI tool loop")
		}
	}
	if !toolStarted || !toolDone || !strings.Contains(sawToolResult, "revenue=42000") || gotText != "营收为 42000。" {
		t.Fatalf("unexpected tool loop result: started=%v done=%v toolRes=%q text=%q", toolStarted, toolDone, sawToolResult, gotText)
	}

	// Verify 12-step limit forces a final wrap-up call with tools omitted.
	var loopCalls atomic.Int32
	var finalHadTools bool
	limitSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Tools []any `json:"tools"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "text/event-stream")
		n := loopCalls.Add(1)
		if n <= apiMaxToolSteps {
			_, _ = fmt.Fprintf(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_%d","type":"function","function":{"name":"fs_list","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`+"\n\n", n)
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
			return
		}
		finalHadTools = len(req.Tools) > 0
		_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"content":"已达到步骤上限并完成总结。"}}]}`+"\n\n")
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer limitSrv.Close()

	limitDrv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID:          "deepseek-limit",
		DisplayName: "DeepSeek Limit",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     limitSrv.URL + "/v1",
		Model:       "deepseek-chat",
		APIKey:      "sk-limit-1234",
		Enabled:     true,
	})
	limitSess, err := limitDrv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir, Permission: protocol.PermissionAuto})
	if err != nil {
		t.Fatal(err)
	}
	defer limitSess.Close()
	_ = limitSess.SendPrompt(context.Background(), "keep listing")
	var wrapText string
	timeout2 := time.After(5 * time.Second)
loop2:
	for {
		select {
		case ev := <-limitSess.Events():
			if ev.Kind == "message.delta" {
				wrapText += ev.Delta
			}
			if ev.Kind == "turn.completed" {
				break loop2
			}
		case <-timeout2:
			t.Fatal("timed out waiting for step limit wrap-up")
		}
	}
	if loopCalls.Load() != apiMaxToolSteps+1 || finalHadTools || !strings.Contains(wrapText, "步骤上限") {
		t.Fatalf("step limit check failed: calls=%d finalHadTools=%v text=%q", loopCalls.Load(), finalHadTools, wrapText)
	}
}

func TestAnthropicToolCallingMultiUseAndHistoryRollback(t *testing.T) {
	wsDir := t.TempDir()
	_ = os.WriteFile(filepath.Join(wsDir, "a.txt"), []byte("alpha"), 0o644)
	_ = os.WriteFile(filepath.Join(wsDir, "b.txt"), []byte("beta"), 0o644)

	var callNum atomic.Int32
	var mergedToolResultCount int
	var batchAfterFailureLen int

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []map[string]any `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)

		// Enforce Anthropic strict leading-user + alternating roles on every single step.
		if len(req.Messages) == 0 || req.Messages[0]["role"] != "user" {
			http.Error(w, "first message must be user", http.StatusBadRequest)
			return
		}
		for i := 1; i < len(req.Messages); i++ {
			if req.Messages[i]["role"] == req.Messages[i-1]["role"] {
				http.Error(w, "consecutive identical roles", http.StatusBadRequest)
				return
			}
		}

		n := callNum.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		switch n {
		case 1:
			// Emit two tool_use blocks in one assistant message.
			events := []struct{ ev, data string }{
				{"content_block_start", `{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"fs_read"}}`},
				{"content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\"a.txt\"}"}}`},
				{"content_block_start", `{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_2","name":"fs_read"}}`},
				{"content_block_delta", `{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\"b.txt\"}"}}`},
				{"message_delta", `{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":20}}`},
				{"message_stop", `{"type":"message_stop"}`},
			}
			for _, e := range events {
				_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", e.ev, e.data)
			}
		case 2:
			// Verify both tool_results were merged into ONE single user message.
			last := req.Messages[len(req.Messages)-1]
			if blocks, ok := last["content"].([]any); ok {
				mergedToolResultCount = len(blocks)
			}
			_, _ = fmt.Fprint(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"alpha + beta\"}}\n\n")
			_, _ = fmt.Fprint(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		case 3:
			// Turn 2 step 1 emits tool_use, then step 2 fails with 500 -> history must rollback cleanly.
			_, _ = fmt.Fprint(w, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_3\",\"name\":\"fs_list\"}}\n\n")
			_, _ = fmt.Fprint(w, "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"tool_use\"}}\n\n")
			_, _ = fmt.Fprint(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		case 4:
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"error":{"message":"mid-tool upstream failure"}}`))
		case 5:
			// Turn 3 must see only [turn1_user, turn1_assistant, turn3_user] = 3 messages.
			batchAfterFailureLen = len(req.Messages)
			_, _ = fmt.Fprint(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"recovered\"}}\n\n")
			_, _ = fmt.Fprint(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
		}
	}))
	defer srv.Close()

	drv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID:          "anthropic-tools",
		DisplayName: "Anthropic Tools",
		Kind:        protocol.EngineKindAPIAnthropic,
		Provider:    "anthropic",
		BaseURL:     srv.URL,
		Model:       "claude-sonnet-4-20250514",
		APIKey:      "sk-ant-tools-1234",
		Enabled:     true,
	})
	sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir, Permission: protocol.PermissionAuto})
	if err != nil {
		t.Fatal(err)
	}
	defer sess.Close()

	runTurn := func(p string) (string, string) {
		_ = sess.SendPrompt(context.Background(), p)
		var out strings.Builder
		timeout := time.After(5 * time.Second)
		for {
			select {
			case ev := <-sess.Events():
				if ev.Kind == "message.delta" {
					out.WriteString(ev.Delta)
				}
				if ev.Kind == "turn.completed" {
					return ev.Status, out.String()
				}
			case <-timeout:
				t.Fatalf("timeout on %q", p)
			}
		}
	}

	if st, txt := runTurn("read both"); st != "completed" || txt != "alpha + beta" {
		t.Fatalf("turn 1 failed: st=%q txt=%q", st, txt)
	}
	if mergedToolResultCount != 2 {
		t.Fatalf("expected 2 merged tool_result blocks in single user message, got %d", mergedToolResultCount)
	}
	if st, _ := runTurn("fail mid tool"); st != "failed" {
		t.Fatalf("turn 2 expected failed, got %q", st)
	}
	if st, txt := runTurn("after failure"); st != "completed" || txt != "recovered" {
		t.Fatalf("turn 3 failed: st=%q txt=%q", st, txt)
	}
	if batchAfterFailureLen != 3 {
		t.Fatalf("expected 3 clean alternating messages after mid-tool failure rollback, got %d", batchAfterFailureLen)
	}
}

func TestAPIToolsPermissionModesReadonlyAskAuto(t *testing.T) {
	wsDir := t.TempDir()

	// 1. Readonly mode: blocks fs_write without emitting permission.requested.
	roStep := atomic.Int32{}
	var roSawToolMsg string
	roSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []map[string]any `json:"messages"`
			Tools    []any            `json:"tools"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "text/event-stream")
		if roStep.Add(1) == 1 {
			// Only 5 read-only tools advertised, yet model forcefully attempts fs_write.
			if len(req.Tools) != 5 {
				http.Error(w, fmt.Sprintf("expected 5 readonly tools, got %d", len(req.Tools)), http.StatusBadRequest)
				return
			}
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_ro","type":"function","function":{"name":"fs_write","arguments":"{\"path\":\"blocked.txt\",\"content\":\"hi\"}"}}]},"finish_reason":"tool_calls"}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
			return
		}
		for _, m := range req.Messages {
			if m["role"] == "tool" {
				roSawToolMsg, _ = m["content"].(string)
			}
		}
		_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"content":"只读模式无法写入。"}}]}`+"\n\n")
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer roSrv.Close()

	roDrv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID: "ds-ro", DisplayName: "DS", Kind: protocol.EngineKindAPIOpenAI, Provider: "deepseek",
		BaseURL: roSrv.URL + "/v1", Model: "deepseek-chat", APIKey: "sk-ro-1234", Enabled: true,
	})
	roSess, err := roDrv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir, Permission: protocol.PermissionReadOnly})
	if err != nil {
		t.Fatal(err)
	}
	defer roSess.Close()
	_ = roSess.SendPrompt(context.Background(), "write file")
	for ev := range roSess.Events() {
		if ev.Kind == "permission.requested" {
			t.Fatalf("readonly mode must NEVER emit permission.requested")
		}
		if ev.Kind == "turn.completed" {
			break
		}
	}
	if !strings.Contains(roSawToolMsg, "read-only") {
		t.Fatalf("expected read-only denial tool result, got %q", roSawToolMsg)
	}
	if _, err := os.Stat(filepath.Join(wsDir, "blocked.txt")); !os.IsNotExist(err) {
		t.Fatalf("readonly mode wrote file!")
	}

	// 2. Ask mode: (a) allow writes file, (b) decline informs model without crashing, (c) interrupt releases pending prompt.
	askStep := atomic.Int32{}
	var declinedToolMsg string
	askSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Messages []map[string]any `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "text/event-stream")
		switch askStep.Add(1) {
		case 1:
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_allow","type":"function","function":{"name":"fs_write","arguments":"{\"path\":\"approved.txt\",\"content\":\"ok-written\"}"}}]},"finish_reason":"tool_calls"}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		case 2:
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"content":"已写入 approved.txt"}}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		case 3:
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_deny","type":"function","function":{"name":"run_command","arguments":"{\"command\":\"echo nope\"}"}}]},"finish_reason":"tool_calls"}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		case 4:
			for _, m := range req.Messages {
				if m["role"] == "tool" {
					declinedToolMsg, _ = m["content"].(string)
				}
			}
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"content":"好的，已取消执行命令。"}}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		case 5:
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_int","type":"function","function":{"name":"run_command","arguments":"{\"command\":\"echo wait\"}"}}]},"finish_reason":"tool_calls"}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		}
	}))
	defer askSrv.Close()

	askDrv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID: "ds-ask", DisplayName: "DS Ask", Kind: protocol.EngineKindAPIOpenAI, Provider: "deepseek",
		BaseURL: askSrv.URL + "/v1", Model: "deepseek-chat", APIKey: "sk-ask-1234", Enabled: true,
	})
	askSess, err := askDrv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir, Permission: protocol.PermissionAsk})
	if err != nil {
		t.Fatal(err)
	}
	defer askSess.Close()

	// 2a. Allow
	_ = askSess.SendPrompt(context.Background(), "write approved")
	for ev := range askSess.Events() {
		if ev.Kind == "permission.requested" {
			if ev.Command == nil || !strings.HasPrefix(*ev.Command, "fs_write · ") {
				t.Fatalf("unexpected write approval command: %v", ev.Command)
			}
			_ = askSess.AnswerPermission(context.Background(), ev.RequestID, true)
		}
		if ev.Kind == "turn.completed" {
			if ev.Status != "completed" {
				t.Fatalf("ask allow expected completed, got %q", ev.Status)
			}
			break
		}
	}
	if b, err := os.ReadFile(filepath.Join(wsDir, "approved.txt")); err != nil || string(b) != "ok-written" {
		t.Fatalf("approved write did not persist: err=%v content=%q", err, string(b))
	}

	// 2b. Decline
	_ = askSess.SendPrompt(context.Background(), "run denied cmd")
	for ev := range askSess.Events() {
		if ev.Kind == "permission.requested" {
			_ = askSess.AnswerPermission(context.Background(), ev.RequestID, false)
		}
		if ev.Kind == "turn.completed" {
			if ev.Status != "completed" {
				t.Fatalf("ask decline expected graceful completed, got %q", ev.Status)
			}
			break
		}
	}
	if !strings.Contains(declinedToolMsg, "用户拒绝") {
		t.Fatalf("expected user-declined tool feedback, got %q", declinedToolMsg)
	}

	// 2c. Interrupt while waiting on permission
	_ = askSess.SendPrompt(context.Background(), "run interrupted cmd")
	for ev := range askSess.Events() {
		if ev.Kind == "permission.requested" {
			_ = askSess.Interrupt(context.Background())
		}
		if ev.Kind == "turn.completed" {
			if ev.Status != "interrupted" {
				t.Fatalf("ask interrupt expected interrupted, got %q", ev.Status)
			}
			break
		}
	}
}

func TestAPIToolsAutoDegradationAndNoFalseDegrade(t *testing.T) {
	wsDir := t.TempDir()

	// 1. Model returns HTTP 400 "does not support tools" -> auto degrade, retry, emit system.notice ONCE, remember on turn 2.
	var reqCount atomic.Int32
	var turn2HadTools bool
	degradeSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Tools []any `json:"tools"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		n := reqCount.Add(1)
		if n == 1 && len(req.Tools) > 0 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"model deepseek-r1 does not support tool calling"}}`))
			return
		}
		if n == 3 {
			turn2HadTools = len(req.Tools) > 0
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprintf(w, `data: {"choices":[{"delta":{"content":"plain-reply-%d"}}]}`+"\n\n", n)
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer degradeSrv.Close()

	drv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID: "ollama-plain", DisplayName: "Ollama", Kind: protocol.EngineKindAPIOpenAI, Provider: "ollama",
		BaseURL: degradeSrv.URL + "/v1", Model: "deepseek-r1:7b", Enabled: true,
	})
	sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
	if err != nil {
		t.Fatal(err)
	}
	defer sess.Close()

	noticeCount := 0
	run := func(p string) string {
		_ = sess.SendPrompt(context.Background(), p)
		var txt strings.Builder
		for ev := range sess.Events() {
			if ev.Kind == "system.notice" && strings.Contains(ev.Message, "不支持工具调用") {
				noticeCount++
			}
			if ev.Kind == "message.delta" {
				txt.WriteString(ev.Delta)
			}
			if ev.Kind == "turn.completed" {
				return txt.String()
			}
		}
		return ""
	}
	if r1 := run("turn 1"); r1 != "plain-reply-2" {
		t.Fatalf("turn 1 degrade reply mismatch: %q", r1)
	}
	if r2 := run("turn 2"); r2 != "plain-reply-3" {
		t.Fatalf("turn 2 reply mismatch: %q", r2)
	}
	if noticeCount != 1 || turn2HadTools || reqCount.Load() != 3 {
		t.Fatalf("degradation invariant failed: notices=%d turn2HadTools=%v reqCount=%d", noticeCount, turn2HadTools, reqCount.Load())
	}

	// 2. HTTP 401 and 429 must NEVER trigger tool degradation.
	if isToolsUnsupportedError(401, `{"error":"tools unauthorized"}`) || isToolsUnsupportedError(429, `{"error":"tool rate limit"}`) {
		t.Fatalf("401/429 must never be treated as tools unsupported")
	}

	// 3. Explicit enableTools: false never sends tools in request payload.
	disable := false
	var sawToolsWhenDisabled bool
	offSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Tools []any `json:"tools"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		sawToolsWhenDisabled = len(req.Tools) > 0
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"content":"chat-only"}}]}`+"\n\n")
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer offSrv.Close()
	offDrv := NewAPIEngineDriver(config.CustomEngineConfig{
		ID: "ds-off", DisplayName: "DS Off", Kind: protocol.EngineKindAPIOpenAI, Provider: "deepseek",
		BaseURL: offSrv.URL + "/v1", Model: "deepseek-chat", APIKey: "sk-off-1234", Enabled: true, EnableTools: &disable,
	})
	if offDrv.Capabilities().SupportsTools {
		t.Fatalf("expected SupportsTools=false when EnableTools=false")
	}
	offSess, err := offDrv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
	if err != nil {
		t.Fatal(err)
	}
	defer offSess.Close()
	_ = offSess.SendPrompt(context.Background(), "hello")
	for ev := range offSess.Events() {
		if ev.Kind == "turn.completed" {
			break
		}
	}
	if sawToolsWhenDisabled {
		t.Fatalf("request must not include tools when enableTools=false")
	}
}
