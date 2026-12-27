package channel

import (
	"bytes"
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
	firstBody, _ := backend.dispatched[0]["body"].(map[string]any)
	firstCID, _ := firstBody["clientMsgId"].(string)
	if !strings.HasPrefix(firstCID, "ch_") || len(firstCID) > 128 {
		t.Fatalf("expected thread.send body.clientMsgId with ch_ prefix, got %q (body=%+v)", firstCID, firstBody)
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

func TestWeixinAESMediaUploadAndDecryptRoundTrip(t *testing.T) {
	// 1. AES-128-ECB + PKCS#7 round-trip parity
	key := []byte("0123456789abcdef")
	sample := []byte("\x89PNG\r\n\x1a\nMuseDesk-Mobile-Image-Payload-1234567890")
	enc, err := aesECBEncryptPKCS7(sample, key)
	if err != nil {
		t.Fatal(err)
	}
	dec, err := aesECBDecryptPKCS7(enc, key)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(dec, sample) {
		t.Fatalf("aes round-trip mismatch: got %q", string(dec))
	}

	// 2. Full WeChat SendMedia pipeline (getuploadurl -> CDN AES upload -> sendmessage image_item & file_item)
	var mu sync.Mutex
	var uploadedCipher []byte
	var sentPayloads []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/ilink/bot/getuploadurl":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ret":          0,
				"upload_param": "up_param_001",
			})
		case r.URL.Path == "/c2c/upload":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			uploadedCipher = raw
			mu.Unlock()
			w.Header().Set("x-encrypted-param", "enc_param_final")
			w.WriteHeader(http.StatusOK)
		case r.URL.Path == "/ilink/bot/sendmessage":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			sentPayloads = append(sentPayloads, string(raw))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	dir := t.TempDir()
	imgPath := filepath.Join(dir, "chart.png")
	pdfPath := filepath.Join(dir, "report.pdf")
	_ = os.WriteFile(imgPath, sample, 0o644)
	_ = os.WriteFile(pdfPath, []byte("%PDF-1.4 MuseDesk report"), 0o644)

	wx := NewWeixinAdapter(WeixinConfig{
		Enabled:  true,
		BaseURL:  srv.URL,
		BotToken: "tok_media_test",
	}, nil)
	wx.cdnBase = srv.URL

	target := OutboundTarget{Channel: KindWeixin, ChatID: "wx_user@im.wechat", ContextToken: "ctx_media_1"}
	if err := wx.SendMedia(context.Background(), target, imgPath, "chart.png", "image/png"); err != nil {
		t.Fatalf("SendMedia image failed: %v", err)
	}
	if err := wx.SendMedia(context.Background(), target, pdfPath, "report.pdf", "application/pdf"); err != nil {
		t.Fatalf("SendMedia pdf failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(uploadedCipher) == 0 || len(sentPayloads) != 2 {
		t.Fatalf("expected 2 media payloads and encrypted upload, got payloads=%d cipherLen=%d", len(sentPayloads), len(uploadedCipher))
	}
	if !strings.Contains(sentPayloads[0], `"image_item"`) || !strings.Contains(sentPayloads[0], `"enc_param_final"`) {
		t.Fatalf("expected image_item payload, got %s", sentPayloads[0])
	}
	if !strings.Contains(sentPayloads[1], `"file_item"`) || !strings.Contains(sentPayloads[1], `"report.pdf"`) {
		t.Fatalf("expected file_item payload, got %s", sentPayloads[1])
	}
}

func TestExtractFileLinksIncludesHTMLAndBlocksCode(t *testing.T) {
	items := extractFileLinksFromText(
		"预览图：[demo.html](file:///tmp/demo.html) 和 [main.go](file:///tmp/main.go) 以及 [arch.png](file:///tmp/arch.png)",
	)
	if len(items) != 2 {
		t.Fatalf("expected 2 deliverable items (.html + .png), got %d: %+v", len(items), items)
	}
	if !isHTMLFilePath(items[0].Path) || items[1].Name != "arch.png" {
		t.Fatalf("unexpected extracted items: %+v", items)
	}
}
