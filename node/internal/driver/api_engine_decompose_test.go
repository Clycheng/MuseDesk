package driver

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestAPIEngineHistoryTrimAndUserMessageAttachments(t *testing.T) {
	msgs := []apiChatMessage{
		{Role: "assistant", Text: "orphan-leading"},
		{Role: "user", Text: strings.Repeat("a", 200)},
		{Role: "assistant", Text: strings.Repeat("b", 200)},
		{Role: "user", Text: "latest"},
	}
	trimmed := trimAPIChatHistory("sys", msgs, 40, 1)
	if len(trimmed) == 0 || trimmed[0].Role != "user" || trimmed[len(trimmed)-1].Text != "latest" {
		t.Fatalf("unexpected trimmed history: %+v", trimmed)
	}

	dir := t.TempDir()
	imgPath := filepath.Join(dir, "pic.png")
	if err := os.WriteFile(imgPath, []byte{0x89, 'P', 'N', 'G'}, 0o600); err != nil {
		t.Fatal(err)
	}
	msg := buildAPIUserMessage("check", []PromptAttachment{
		{MimeType: "image/png", DataBase64: "AAAA"},
		{MimeType: "image/png", Path: imgPath},
		{MimeType: "text/plain", Name: "notes.txt", Path: "/tmp/notes.txt"},
	})
	if len(msg.Images) != 2 || !strings.Contains(msg.Text, "[Attachment: notes.txt (/tmp/notes.txt)]") {
		t.Fatalf("unexpected built user message: %+v", msg)
	}
	if got := estimateConversationTokens("hi", []apiChatMessage{msg}, "ok"); got < 1024 {
		t.Fatalf("expected >=1024 tokens for 2 images, got %d", got)
	}
}

func TestAPIEngineHTTPErrorSanitizationAndLocalhostProxyBypass(t *testing.T) {
	secret := "sk-super-secret-value-1234567890"
	longBody := "leak=" + secret + " " + strings.Repeat("x", 300)
	for _, code := range []int{http.StatusUnauthorized, http.StatusForbidden, http.StatusNotFound, http.StatusTooManyRequests, http.StatusInternalServerError} {
		err := formatAPIHTTPError(code, longBody, secret)
		if err == nil || strings.Contains(err.Error(), secret) || !strings.Contains(err.Error(), "…") {
			t.Fatalf("status %d: expected sanitized truncated error, got %v", code, err)
		}
	}
	client := newAPIHTTPClient("http://127.0.0.1:11434/v1", 0)
	tr, ok := client.Transport.(*http.Transport)
	if !ok || tr.Proxy != nil {
		t.Fatalf("expected localhost HTTP client to force Proxy=nil, got %#v", tr)
	}
}

func TestAPIEngineDriverGatesAndSessionConcurrentClose(t *testing.T) {
	disabled := NewAPIEngineDriver(config.CustomEngineConfig{ID: "d1", Kind: protocol.EngineKindAPIOpenAI, Enabled: false, APIKey: "sk-1", BaseURL: "https://api.example.com/v1", Model: "m1"})
	if ready, _ := disabled.isReady(); ready {
		t.Fatalf("disabled driver must not be ready")
	}
	if _, err := disabled.OpenSession(context.Background(), SessionOptions{}); err == nil {
		t.Fatalf("disabled OpenSession must fail")
	}

	missingEnv := NewAPIEngineDriver(config.CustomEngineConfig{ID: "d2", Kind: protocol.EngineKindAPIOpenAI, Enabled: true, APIKey: "$MUSEDESK_UNSET_TEST_ENV_8AJ", BaseURL: "https://api.example.com/v1", Model: "m1"})
	if ready, label := missingEnv.isReady(); ready || !strings.Contains(label, "$MUSEDESK_UNSET_TEST_ENV_8AJ") {
		t.Fatalf("missing env should report not ready, got ready=%v label=%q", ready, label)
	}
	if _, err := missingEnv.OpenSession(context.Background(), SessionOptions{}); err == nil {
		t.Fatalf("missing env OpenSession must fail")
	}

	emptyRemote := NewAPIEngineDriver(config.CustomEngineConfig{ID: "d3", Kind: protocol.EngineKindAPIOpenAI, Enabled: true, APIKey: "", BaseURL: "https://api.example.com/v1", Model: "m1"})
	if _, err := emptyRemote.OpenSession(context.Background(), SessionOptions{}); err == nil {
		t.Fatalf("empty remote key OpenSession must fail")
	}

	ollama := NewAPIEngineDriver(config.CustomEngineConfig{ID: "ollama-local", Kind: protocol.EngineKindAPIOpenAI, Provider: "ollama", Enabled: true, BaseURL: "http://127.0.0.1:11434/v1", Model: "qwen2.5"})
	sessRaw, err := ollama.OpenSession(context.Background(), SessionOptions{})
	if err != nil {
		t.Fatalf("ollama empty key OpenSession failed: %v", err)
	}
	sess := sessRaw.(*apiSession)
	if sess.NativeID() != "" || !sess.Alive() {
		t.Fatalf("unexpected initial session state: nativeID=%q alive=%v", sess.NativeID(), sess.Alive())
	}

	var wg sync.WaitGroup
	for range 6 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = sess.Alive()
			_ = sess.AnswerPermission(context.Background(), "missing", true)
			_ = sess.Interrupt(context.Background())
			sess.mu.Lock()
			if !sess.closed {
				sess.wg.Add(1)
				sess.mu.Unlock()
				sess.emit(protocol.AgentEvent{Kind: "system.notice", Message: "ping"})
				sess.wg.Done()
				return
			}
			sess.mu.Unlock()
		}()
	}
	wg.Add(2)
	go func() { defer wg.Done(); _ = sess.Close() }()
	go func() { defer wg.Done(); _ = sess.Close() }()
	wg.Wait()
	if sess.Alive() {
		t.Fatalf("session must not be alive after Close")
	}
}
