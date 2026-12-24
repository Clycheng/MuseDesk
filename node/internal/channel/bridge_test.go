package channel

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type fakeBackend struct {
	mu         sync.Mutex
	threads    []ThreadInfo
	dispatched []map[string]any
}

func (f *fakeBackend) ListChannelThreads() []ThreadInfo {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]ThreadInfo, len(f.threads))
	copy(out, f.threads)
	return out
}

func (f *fakeBackend) FormatQuotasSummary() string {
	return "Antigravity: 95% left\nCodex: 70% left\nClaude: Ready"
}

func (f *fakeBackend) HandleIncoming(_ context.Context, raw []byte) {
	var m map[string]any
	_ = json.Unmarshal(raw, &m)
	f.mu.Lock()
	f.dispatched = append(f.dispatched, m)
	f.mu.Unlock()
}

func TestWeixinILinkQRLoginAndBridgeRoundTrip(t *testing.T) {
	var mu sync.Mutex
	var sentBodies []map[string]any
	var sentHeaders []http.Header
	pollCalls := 0

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/ilink/bot/get_bot_qrcode"):
			_ = json.NewEncoder(w).Encode(map[string]any{
				"qrcode":             "qr_abc123",
				"qrcode_img_content": "https://weixin.qq.com/qr/abc123",
			})
		case strings.HasPrefix(r.URL.Path, "/ilink/bot/get_qrcode_status"):
			if r.Header.Get("iLink-App-ClientVersion") != "1" {
				http.Error(w, "missing header", http.StatusBadRequest)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status":        "confirmed",
				"bot_token":     "tok_live_secret",
				"ilink_bot_id":  "bot_001",
				"ilink_user_id": "wx_user@im.wechat",
				"baseurl":       "http://" + r.Host,
			})
		case r.URL.Path == "/ilink/bot/getupdates":
			mu.Lock()
			pollCalls++
			call := pollCalls
			mu.Unlock()
			if call == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ret":             0,
					"get_updates_buf": "cursor_2",
					"msgs": []map[string]any{
						{
							"message_id":    1001,
							"from_user_id":  "wx_user@im.wechat",
							"message_type":  1,
							"context_token": "ctx_tok_xyz",
							"item_list": []map[string]any{
								{"type": 1, "text_item": map[string]any{"text": "帮我跑一下测试"}},
							},
						},
					},
				})
				return
			}
			// Subsequent polls block briefly then return empty
			time.Sleep(40 * time.Millisecond)
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0, "get_updates_buf": "cursor_2", "msgs": []any{}})
		case r.URL.Path == "/ilink/bot/sendmessage":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			sentBodies = append(sentBodies, body)
			sentHeaders = append(sentHeaders, r.Header.Clone())
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	// 1. QR Login flow
	qr, err := FetchWeixinQRCode(context.Background(), srv.URL)
	if err != nil || qr.QRCode != "qr_abc123" {
		t.Fatalf("FetchWeixinQRCode failed: qr=%+v err=%v", qr, err)
	}
	st, err := PollWeixinQRStatus(context.Background(), srv.URL, qr.QRCode)
	if err != nil || st.Status != "confirmed" || st.BotToken != "tok_live_secret" {
		t.Fatalf("PollWeixinQRStatus failed: st=%+v err=%v", st, err)
	}

	// 2. Wire Bridge + start polling against mock iLink server
	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "th_1", Type: "dm", Name: "MuseDesk 负责人", AgentID: "ag_1", Engine: "antigravity"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	bridge.Start(ctx)
	defer bridge.Stop()

	if err := bridge.ApplyWeixinLogin(st); err != nil {
		t.Fatalf("ApplyWeixinLogin failed: %v", err)
	}

	// Wait for mock getupdates inbound message to be dispatched into orchestrator
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		backend.mu.Lock()
		n := len(backend.dispatched)
		backend.mu.Unlock()
		if n >= 1 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	backend.mu.Lock()
	if len(backend.dispatched) == 0 || backend.dispatched[0]["type"] != "thread.send" {
		t.Fatalf("expected thread.send dispatched from WeChat, got %+v", backend.dispatched)
	}
	backend.mu.Unlock()

	// 3. Simulate Orchestrator streaming permission.requested -> user replies "允许" -> text.delta + turn.completed
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     "agent.event",
		ThreadID: "th_1",
		Body:     map[string]any{"kind": "permission.requested", "requestId": "perm_9", "command": "go test ./..."},
	})
	bridge.handleInbound(InboundMessage{
		Channel:      KindWeixin,
		ChatID:       "wx_user@im.wechat",
		Text:         "允许",
		ContextToken: "ctx_tok_xyz",
	})
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     "agent.event",
		ThreadID: "th_1",
		Body:     map[string]any{"kind": "text.delta", "delta": "全部测试已通过 ✓"},
	})
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     "agent.event",
		ThreadID: "th_1",
		Body:     map[string]any{"kind": "turn.completed"},
	})

	// Wait for outbound sendmessage calls (approval prompt + approval confirm + final reply)
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		n := len(sentBodies)
		mu.Unlock()
		if n >= 3 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(sentBodies) < 3 {
		t.Fatalf("expected >=3 WeChat replies, got %d", len(sentBodies))
	}
	// Verify iLink auth headers & echoed context_token
	hdr := sentHeaders[0]
	if hdr.Get("AuthorizationType") != "ilink_bot_token" || hdr.Get("Authorization") != "Bearer tok_live_secret" || hdr.Get("X-WECHAT-UIN") == "" {
		t.Fatalf("unexpected iLink headers: %+v", hdr)
	}
	rawAll, _ := json.Marshal(sentBodies)
	if !strings.Contains(string(rawAll), `"context_token":"ctx_tok_xyz"`) {
		t.Fatalf("expected echoed context_token in sendmessage payload: %s", string(rawAll))
	}
	if !strings.Contains(string(rawAll), "全部测试已通过") {
		t.Fatalf("expected final AI reply text in sendmessage payload: %s", string(rawAll))
	}

	// Verify permission.answer(allow=true) reached backend
	backend.mu.Lock()
	foundAllow := false
	for _, d := range backend.dispatched {
		if d["type"] == "permission.answer" {
			foundAllow = true
		}
	}
	backend.mu.Unlock()
	if !foundAllow {
		t.Fatalf("expected permission.answer dispatched on '允许' reply")
	}
}
