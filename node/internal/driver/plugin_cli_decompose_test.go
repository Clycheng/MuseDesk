package driver

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestBuildPluginArgsSinglePassAndAutoAppend(t *testing.T) {
	userPrompt := "keep literal {{workspace}} and {{session_id}} untouched"
	got := buildPluginArgs(
		[]string{"--cwd", "{{workspace}}", "--resume", "{{session_id}}", "--prompt", "{{prompt}}"},
		config.PluginPromptModeArg, userPrompt, "", "/tmp/ws-real", "sess-99",
	)
	if len(got) != 6 || got[1] != "/tmp/ws-real" || got[3] != "sess-99" || got[5] != userPrompt {
		t.Fatalf("single-pass replacement failed: %#v", got)
	}

	appendedArg := buildPluginArgs([]string{"run", "--cwd", "{{workspace}}"}, config.PluginPromptModeArg, "hello", "", "/ws", "")
	if len(appendedArg) != 4 || appendedArg[3] != "hello" {
		t.Fatalf("expected prompt auto-append in arg mode, got %#v", appendedArg)
	}

	appendedFile := buildPluginArgs([]string{"run"}, config.PluginPromptModeTempFile, "hello", "/tmp/p.txt", "/ws", "")
	if len(appendedFile) != 2 || appendedFile[1] != "/tmp/p.txt" {
		t.Fatalf("expected prompt_file auto-append in temp_file mode, got %#v", appendedFile)
	}
}

func TestSafePlainStreamPrefixLenUTF8AndANSI(t *testing.T) {
	// Split 3-byte UTF-8 rune ("中" = 0xE4 0xB8 0xAD)
	rawUTF8 := append([]byte("hi"), 0xe4, 0xb8)
	if got := safePlainStreamPrefixLen(rawUTF8); got != 2 {
		t.Fatalf("expected split UTF-8 held back at 2, got %d", got)
	}
	// Incomplete CSI sequence held back
	partialCSI := []byte("ok\x1b[31")
	if got := safePlainStreamPrefixLen(partialCSI); got != 2 {
		t.Fatalf("expected incomplete CSI held back at 2, got %d", got)
	}
	// Complete CSI sequence released
	completeCSI := []byte("ok\x1b[31m")
	if got := safePlainStreamPrefixLen(completeCSI); got != len(completeCSI) {
		t.Fatalf("expected complete CSI released, got %d", got)
	}
	// Incomplete OSC sequence held back, complete OSC released
	partialOSC := []byte("abc\x1b]0;title")
	if got := safePlainStreamPrefixLen(partialOSC); got != 3 {
		t.Fatalf("expected incomplete OSC held back at 3, got %d", got)
	}
	completeOSC := []byte("abc\x1b]0;title\x07")
	if got := safePlainStreamPrefixLen(completeOSC); got != len(completeOSC) {
		t.Fatalf("expected complete OSC released, got %d", got)
	}
}

func TestJSONLHelpersLimitedBufferAndConcurrentCloseRace(t *testing.T) {
	obj := map[string]any{
		"type": "error",
		"data": map[string]any{"conversation_id": "conv-42"},
		"error": map[string]any{"message": "quota exceeded"},
		"message": map[string]any{
			"content": []any{
				map[string]any{"type": "text", "text": "hello "},
				map[string]any{"type": "output_text", "text": "world"},
			},
		},
	}
	if sid := extractJSONLSessionID(obj); sid != "conv-42" {
		t.Fatalf("expected conv-42, got %q", sid)
	}
	if msg := extractJSONLErrorMessage(obj); msg != "quota exceeded" {
		t.Fatalf("expected quota exceeded, got %q", msg)
	}
	if txt := extractJSONLStringByPath(obj, "message.content"); txt != "hello world" {
		t.Fatalf("expected 'hello world', got %q", txt)
	}

	lb := &limitedBuffer{limit: 64}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 10; j++ {
				_, _ = lb.Write([]byte("0123456789"))
			}
		}()
	}
	wg.Wait()
	if got := len(lb.String()); got != 64 {
		t.Fatalf("expected limitedBuffer capped at 64, got %d", got)
	}

	// SendPrompt / Close concurrent -race stress (must never panic on wg/channel)
	for iter := 0; iter < 5; iter++ {
		baseCtx, baseCancel := context.WithCancel(context.Background())
		sess := &pluginCLISession{
			cfg:        config.CustomEngineConfig{ID: "pcli-race", PromptMode: config.PluginPromptModeArg},
			events:     make(chan protocol.AgentEvent, 16),
			baseCtx:    baseCtx,
			baseCancel: baseCancel,
		}
		var swg sync.WaitGroup
		swg.Add(2)
		go func() {
			defer swg.Done()
			_ = sess.SendPrompt(context.Background(), strings.Repeat("a", 8))
		}()
		go func() {
			defer swg.Done()
			_ = sess.Close()
		}()
		swg.Wait()
	}
}
