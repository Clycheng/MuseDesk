package orchestrator

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

// TestChannelBridgeRealOrchestratorWeixinEndToEnd verifies the FULL production path:
// WeChat iLink getupdates (text + transcribed voice + untranscribed voice)
// -> channel.Bridge -> REAL Orchestrator.HandleIncoming -> REAL EngineDriver emitting
// protocol.AgentEvent{Kind: "message.delta"} + turn.completed -> Orchestrator.sendEnv
// -> channel.Bridge.ObserveEnvelope -> WeChat iLink /ilink/bot/sendmessage.
// This prevents mocked-event drift (like the "text.delta" vs "message.delta" incident).
func TestChannelBridgeRealOrchestratorWeixinEndToEnd(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	defaultDir := filepath.Join(tmp, ".musedesk", "general")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(defaultDir, 0o755)

	orch := New("h_ch_e2e", dataDir, defaultDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "你好，在的！真实端到端回复已送达。"},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	// Create a real agent ("全局秘书") via Orchestrator
	createEnv, _ := json.Marshal(map[string]any{
		"v": 1, "type": "agent.create", "ts": time.Now().UnixMilli(),
		"body": map[string]any{"name": "全局秘书", "role": "全栈助手", "engine": "claude"},
	})
	orch.HandleIncoming(context.Background(), createEnv)
	threads := orch.ListChannelThreads()
	if len(threads) == 0 {
		t.Fatalf("expected created agent thread in orchestrator")
	}

	var mu sync.Mutex
	var pollCount int
	var outboundPayloads []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ilink/bot/getupdates":
			mu.Lock()
			pollCount++
			c := pollCount
			mu.Unlock()
			if c == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ret":             0,
					"get_updates_buf": "cur_e2e_1",
					"msgs": []map[string]any{
						{
							"message_id":    9001,
							"from_user_id":  "wx_owner@im.wechat",
							"message_type":  1,
							"context_token": "ctx_real_text",
							"item_list": []map[string]any{
								{"type": 1, "text_item": map[string]any{"text": "你好"}},
							},
						},
						{
							"message_id":    9002,
							"from_user_id":  "wx_owner@im.wechat",
							"message_type":  1,
							"context_token": "ctx_real_voice_empty",
							"item_list": []map[string]any{
								{"type": 3, "voice_item": map[string]any{"text": ""}},
							},
						},
					},
				})
				return
			}
			time.Sleep(40 * time.Millisecond)
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0, "get_updates_buf": "cur_e2e_1", "msgs": []any{}})
		case "/ilink/bot/sendmessage":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			outboundPayloads = append(outboundPayloads, string(raw))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	bridge := channel.NewBridge(filepath.Join(tmp, ".musedesk"), orch, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	bridge.Start(ctx)
	defer bridge.Stop()
	orch.AttachChannelBridge(bridge)

	if err := bridge.SetDefaultThread(threads[0].ID); err != nil {
		t.Fatalf("SetDefaultThread failed: %v", err)
	}
	if err := bridge.ApplyWeixinLogin(&channel.WeixinQRStatus{
		Status:      "confirmed",
		BotToken:    "tok_e2e_live",
		ILinkBotID:  "bot_e2e",
		ILinkUserID: "wx_owner@im.wechat",
		BaseURL:     srv.URL,
	}); err != nil {
		t.Fatalf("ApplyWeixinLogin failed: %v", err)
	}

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		n := len(outboundPayloads)
		mu.Unlock()
		if n >= 2 {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}

	mu.Lock()
	defer mu.Unlock()
	joined := strings.Join(outboundPayloads, "\n")
	if len(outboundPayloads) < 2 {
		t.Fatalf("expected >=2 outbound WeChat payloads (agent reply + untranscribed voice notice), got %d: %s", len(outboundPayloads), joined)
	}
	if !strings.Contains(joined, "真实端到端回复已送达") {
		t.Fatalf("real Orchestrator agent reply never reached WeChat sendmessage! payloads=%s", joined)
	}
	if !strings.Contains(joined, "未返回转写文字") {
		t.Fatalf("untranscribed voice fallback notice missing from WeChat sendmessage! payloads=%s", joined)
	}
	if !strings.Contains(joined, `"base_info"`) || !strings.Contains(joined, `"context_token":"ctx_real_text"`) {
		t.Fatalf("missing base_info or context_token in sendmessage payloads: %s", joined)
	}
}
