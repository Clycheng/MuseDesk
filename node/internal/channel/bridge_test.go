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

	lark "github.com/larksuite/oapi-sdk-go/v3"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type fakeBackend struct {
	mu              sync.Mutex
	threads         []ThreadInfo
	dispatched      []map[string]any
	latestAssist    map[string]string
	unreadSince     func(threadID string, sinceTs int64) bool
	pendingApproval func(threadID string) bool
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

func (f *fakeBackend) GetLatestAssistantMessage(threadID string) (string, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.latestAssist == nil {
		return "", false
	}
	txt, ok := f.latestAssist[threadID]
	return txt, ok && strings.TrimSpace(txt) != ""
}

func (f *fakeBackend) IsThreadUnreadSince(threadID string, sinceTs int64) bool {
	f.mu.Lock()
	fn := f.unreadSince
	f.mu.Unlock()
	if fn != nil {
		return fn(threadID, sinceTs)
	}
	return true
}

func (f *fakeBackend) HasPendingApproval(threadID string) bool {
	f.mu.Lock()
	fn := f.pendingApproval
	f.mu.Unlock()
	if fn != nil {
		return fn(threadID)
	}
	return true
}

func TestWeixinILinkQRLoginAndBridgeRoundTrip(t *testing.T) {
	var mu sync.Mutex
	var sentBodies []map[string]any
	var sentHeaders []http.Header
	pollCalls := 0

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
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

	// 3. Simulate Orchestrator streaming permission.requested -> user replies "允许" -> real message.delta + turn.completed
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
		Body:     map[string]any{"kind": "message.delta", "delta": "全部测试已通过 ✓"},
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
	if !strings.Contains(string(rawAll), `"base_info"`) {
		t.Fatalf("expected base_info in sendmessage payload: %s", string(rawAll))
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
		w.Header().Set("Content-Type", "application/json")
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

func TestWeixinVoiceParsingAndSendErrorHandling(t *testing.T) {
	var mu sync.Mutex
	var sentTexts []string
	var failSend bool

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ilink/bot/getupdates":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ret":             0,
				"get_updates_buf": "cur_voice",
				"msgs": []map[string]any{
					{
						"message_id":    2001,
						"from_user_id":  "wx_u1@im.wechat",
						"message_type":  1,
						"context_token": "ctx_v1",
						"item_list": []map[string]any{
							{"type": 3, "voice_item": map[string]any{"text": "帮我看下今天进度"}},
						},
					},
					{
						"message_id":    2002,
						"from_user_id":  "wx_u1@im.wechat",
						"message_type":  1,
						"context_token": "ctx_v2",
						"item_list": []map[string]any{
							{"type": 3, "voice_item": map[string]any{"text": ""}},
						},
					},
				},
			})
		case "/ilink/bot/sendmessage":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			sentTexts = append(sentTexts, string(raw))
			shouldFail := failSend
			mu.Unlock()
			if shouldFail {
				// Tencent iLink often returns HTTP 200 with non-zero ret
				_ = json.NewEncoder(w).Encode(map[string]any{"ret": -2, "errmsg": "context_token expired"})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	wx := NewWeixinAdapter(WeixinConfig{Enabled: true, BaseURL: srv.URL, BotToken: "tok_v"}, nil)
	msgs, _, err := wx.getUpdatesOnce(context.Background())
	if err != nil {
		t.Fatalf("getUpdatesOnce failed: %v", err)
	}
	if len(msgs) != 2 {
		t.Fatalf("expected 2 inbound messages (transcribed voice + fallback notice), got %d: %+v", len(msgs), msgs)
	}
	if msgs[0].Text != "帮我看下今天进度" || msgs[0].Notice != "" {
		t.Fatalf("expected transcribed voice text, got %+v", msgs[0])
	}
	if msgs[1].Text != "" || !strings.Contains(msgs[1].Notice, "未返回转写文字") {
		t.Fatalf("expected untranscribed voice fallback notice, got %+v", msgs[1])
	}

	// Verify HTTP 200 + ret=-2 surfaces as error instead of silent drop
	mu.Lock()
	failSend = true
	mu.Unlock()
	if err := wx.SendText(context.Background(), OutboundTarget{Channel: KindWeixin, ChatID: "wx_u1@im.wechat", ContextToken: "ctx_v1"}, "t", "hello"); err == nil || !strings.Contains(err.Error(), "context_token expired") {
		t.Fatalf("expected SendText error on ret=-2, got %v", err)
	}
	if !strings.Contains(wx.Status().LastError, "context_token expired") {
		t.Fatalf("expected LastError recorded on adapter, got %q", wx.Status().LastError)
	}
}

func TestFeishuPostAndAudioParsing(t *testing.T) {
	postJSON := `{"title":"周报标题","content":[[{"tag":"text","text":"@_user_1 第一行"},{"tag":"a","text":"链接"}],[{"tag":"text","text":"第二行"}]]}`
	got := parseFeishuPostText(postJSON)
	if !strings.Contains(got, "周报标题") || !strings.Contains(got, "第一行链接") || !strings.Contains(got, "第二行") || strings.Contains(got, "@_user_1") {
		t.Fatalf("unexpected parseFeishuPostText output: %q", got)
	}
}

func TestBridgeGroupMultiAgentRelayAndAttachmentAdded(t *testing.T) {
	var mu sync.Mutex
	var sentTexts []string
	var sentMedia []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ilink/bot/getuploadurl":
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0, "upload_param": "up_1"})
		case "/c2c/upload":
			w.Header().Set("x-encrypted-param", "enc_1")
			w.WriteHeader(http.StatusOK)
		case "/ilink/bot/sendmessage":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			if strings.Contains(string(raw), `"image_item"`) {
				sentMedia = append(sentMedia, string(raw))
			} else {
				sentTexts = append(sentTexts, string(raw))
			}
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0, "msgs": []any{}})
		}
	}))
	defer srv.Close()

	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "g_1", Type: "group", Name: "头脑风暴群"},
			{ID: "dm-a1", Type: "dm", Name: "顾言", AgentID: "a1", Engine: "antigravity"},
			{ID: "dm-a2", Type: "dm", Name: "苏念", AgentID: "a2", Engine: "claude"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	bridge.cfg.Weixin = WeixinConfig{Enabled: true, BaseURL: srv.URL, BotToken: "tok_grp"}
	bridge.cfg.DefaultThreadID = "g_1"
	wx := NewWeixinAdapter(bridge.cfg.Weixin, nil)
	wx.cdnBase = srv.URL
	bridge.adapters[KindWeixin] = wx

	imgPath := filepath.Join(t.TempDir(), "chart.png")
	_ = os.WriteFile(imgPath, []byte("\x89PNG\r\n\x1a\n1234567890"), 0o644)

	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_boss", Text: "一起讨论", ContextToken: "ctx_g"})
	// Agent 1 replies with real message.delta + real attachment.added (path)
	bridge.ObserveEnvelope(protocol.Envelope{Type: "agent.event", ThreadID: "g_1", AgentID: "a1", Body: map[string]any{"kind": "message.delta", "delta": "顾言意见"}})
	bridge.ObserveEnvelope(protocol.Envelope{Type: "agent.event", ThreadID: "g_1", AgentID: "a1", Body: map[string]any{"kind": "attachment.added", "attachments": []map[string]any{{"path": imgPath, "name": "chart.png", "mimeType": "image/png"}}}})
	bridge.ObserveEnvelope(protocol.Envelope{Type: "agent.event", ThreadID: "g_1", AgentID: "a1", Body: map[string]any{"kind": "turn.completed"}})
	// Agent 2 chains after Agent 1 in the same group
	bridge.ObserveEnvelope(protocol.Envelope{Type: "agent.event", ThreadID: "g_1", AgentID: "a2", Body: map[string]any{"kind": "message.delta", "delta": "苏念补充"}})
	bridge.ObserveEnvelope(protocol.Envelope{Type: "agent.event", ThreadID: "g_1", AgentID: "a2", Body: map[string]any{"kind": "turn.completed"}})

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		ok := len(sentTexts) >= 2 && len(sentMedia) >= 1
		mu.Unlock()
		if ok {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(sentTexts) < 2 || len(sentMedia) < 1 {
		t.Fatalf("expected >=2 group replies and >=1 media upload, got texts=%d media=%d", len(sentTexts), len(sentMedia))
	}
	joined := strings.Join(sentTexts, "\n")
	if !strings.Contains(joined, "顾言意见") || !strings.Contains(joined, "苏念补充") {
		t.Fatalf("expected both chained group replies delivered, got: %s", joined)
	}
}

func TestFeishuSendTextCardAndBridgeRoundTrip(t *testing.T) {
	var mu sync.Mutex
	var sentCardPayloads []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.Contains(r.URL.Path, "tenant_access_token"):
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code":                0,
				"msg":                 "ok",
				"tenant_access_token": "t-feishu-test-token",
				"expire":              7200,
			})
		case strings.Contains(r.URL.Path, "/im/v1/messages"):
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			sentCardPayloads = append(sentCardPayloads, string(raw))
			mu.Unlock()
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": 0,
				"msg":  "ok",
				"data": map[string]any{"message_id": "om_test_001"},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "dm-sec", Type: "dm", Name: "全局秘书", AgentID: "a_sec", Engine: "antigravity"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	fs := NewFeishuAdapter(FeishuConfig{Enabled: true, AppID: "cli_test", AppSecret: "sec_test"})
	fs.client = lark.NewClient("cli_test", "sec_test", lark.WithOpenBaseUrl(srv.URL))
	bridge.adapters[KindFeishu] = fs

	// 1. Inbound text -> real message.delta + turn.completed -> Feishu interactive card delivered
	bridge.handleInbound(InboundMessage{Channel: KindFeishu, ChatID: "oc_chat_1", Text: "你好"})
	bridge.ObserveEnvelope(protocol.Envelope{Type: "agent.event", ThreadID: "dm-sec", Body: map[string]any{"kind": "message.delta", "delta": "飞书端到端回复正常"}})
	bridge.ObserveEnvelope(protocol.Envelope{Type: "agent.event", ThreadID: "dm-sec", Body: map[string]any{"kind": "turn.completed"}})

	// 2. Inbound audio notice -> immediate fallback card delivered
	bridge.handleInbound(InboundMessage{Channel: KindFeishu, ChatID: "oc_chat_1", Notice: "飞书暂不支持直接解析语音消息，请使用输入法语音转文字或改发文字。"})

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		n := len(sentCardPayloads)
		mu.Unlock()
		if n >= 2 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	mu.Lock()
	defer mu.Unlock()
	joined := strings.Join(sentCardPayloads, "\n")
	if len(sentCardPayloads) < 2 {
		t.Fatalf("expected >=2 Feishu interactive cards, got %d: %s", len(sentCardPayloads), joined)
	}
	if !strings.Contains(joined, "飞书端到端回复正常") || !strings.Contains(joined, "暂不支持直接解析语音") {
		t.Fatalf("expected both Feishu agent reply and audio fallback card, got: %s", joined)
	}
}
