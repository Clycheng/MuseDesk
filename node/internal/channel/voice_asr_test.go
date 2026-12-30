package channel

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type stubVoiceTranscriber struct {
	mu       sync.Mutex
	calls    int
	lastFile string
	lastData []byte
	text     string
	err      error
}

func (s *stubVoiceTranscriber) Transcribe(_ context.Context, audioBytes []byte, filename string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls++
	s.lastFile = filename
	s.lastData = append([]byte(nil), audioBytes...)
	if s.err != nil {
		return "", s.err
	}
	return s.text, nil
}

func TestOpenAICompatVoiceTranscriberMultipartLimitsAndRedaction(t *testing.T) {
	var gotAuth, gotModel, gotFilename string
	var gotAudio []byte

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		if r.URL.Path == "/fail" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte("invalid key sk-super-secret-asr-token"))
			return
		}
		if err := r.ParseMultipartForm(4 << 20); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		gotModel = r.FormValue("model")
		f, hdr, err := r.FormFile("file")
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		defer func() { _ = f.Close() }()
		gotFilename = hdr.Filename
		gotAudio, _ = io.ReadAll(f)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"text": "  帮我看下今日构建进度  "})
	}))
	defer srv.Close()

	// 1. Successful multipart upload with default whisper-1 model.
	tr := NewOpenAICompatVoiceTranscriber(srv.URL+"/v1/audio/transcriptions", "sk-super-secret-asr-token", "")
	out, err := tr.Transcribe(context.Background(), []byte("SILK-VOICE-BYTES"), "wechat-voice.silk")
	if err != nil {
		t.Fatalf("Transcribe failed: %v", err)
	}
	if out != "帮我看下今日构建进度" {
		t.Fatalf("unexpected transcript: %q", out)
	}
	if gotAuth != "Bearer sk-super-secret-asr-token" || gotModel != "whisper-1" || gotFilename != "wechat-voice.silk" {
		t.Fatalf("unexpected multipart metadata: auth=%q model=%q file=%q", gotAuth, gotModel, gotFilename)
	}
	if !bytes.Equal(gotAudio, []byte("SILK-VOICE-BYTES")) {
		t.Fatalf("uploaded audio mismatch: %q", string(gotAudio))
	}

	// 2. Oversized audio (> 2 MiB) rejected before HTTP call.
	oversized := make([]byte, MaxWeixinVoiceBytes+1)
	if _, err := tr.Transcribe(context.Background(), oversized, "big.silk"); err == nil {
		t.Fatalf("expected oversized audio to be rejected")
	}

	// 3. Error redacts API key completely.
	trFail := NewOpenAICompatVoiceTranscriber(srv.URL+"/fail", "sk-super-secret-asr-token", "whisper-large")
	_, err = trFail.Transcribe(context.Background(), []byte("abc"), "clip.silk")
	if err == nil {
		t.Fatalf("expected HTTP 401 error")
	}
	if strings.Contains(err.Error(), "sk-super-secret-asr-token") {
		t.Fatalf("API key leaked in error: %v", err)
	}
	if !strings.Contains(err.Error(), "[REDACTED]") {
		t.Fatalf("expected [REDACTED] placeholder in error: %v", err)
	}

	// 4. Env constructor returns nil when MUSEDESK_ASR_URL is unset.
	t.Setenv("MUSEDESK_ASR_URL", "")
	if got := NewEnvVoiceTranscriber(); got != nil {
		t.Fatalf("expected nil transcriber when MUSEDESK_ASR_URL is empty")
	}
}

func TestWeixinVoiceInboundBuiltinASRLimitsAndFallback(t *testing.T) {
	aesKey := []byte("0123456789abcdef")
	aesKeyHex := hex.EncodeToString(aesKey)
	plainVoice := []byte("#!SILK_V3_VOICE_PAYLOAD_OK")
	encVoice, err := aesECBEncryptPKCS7(plainVoice, aesKey)
	if err != nil {
		t.Fatal(err)
	}
	oversizedPayload := bytes.Repeat([]byte("A"), MaxWeixinVoiceBytes+64)

	var mu sync.Mutex
	var currentResp map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ilink/bot/getupdates":
			mu.Lock()
			payload := currentResp
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(payload)
		case "/c2c/download":
			q := r.URL.Query().Get("encrypted_query_param")
			if q == "enc_oversized" {
				w.Header().Set("Content-Type", "application/octet-stream")
				_, _ = w.Write(oversizedPayload)
				return
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write(encVoice)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	adapter := NewWeixinAdapter(WeixinConfig{
		Enabled:  true,
		BotToken: "tok_voice_test",
		BaseURL:  srv.URL,
	}, nil)
	adapter.cdnBase = srv.URL

	asr := &stubVoiceTranscriber{text: "查一下订单服务进展"}
	adapter.SetVoiceTranscriber(asr)

	// Case 1: Tencent built-in voice text used directly without calling ASR, IsVoice=true.
	mu.Lock()
	currentResp = map[string]any{
		"ret": 0,
		"msgs": []map[string]any{
			{
				"message_id":    2001,
				"from_user_id":  "wx_u1",
				"message_type":  1,
				"context_token": "ct_1",
				"item_list": []map[string]any{
					{"type": 3, "voice_item": map[string]any{"text": "帮我看看今天日报", "play_time": 12}},
				},
			},
		},
	}
	mu.Unlock()
	msgs, _, err := adapter.getUpdatesOnce(context.Background())
	if err != nil || len(msgs) != 1 {
		t.Fatalf("case 1 failed: msgs=%+v err=%v", msgs, err)
	}
	if !msgs[0].IsVoice || msgs[0].Text != "帮我看看今天日报" || asr.calls != 0 {
		t.Fatalf("case 1 mismatch: msg=%+v asrCalls=%d", msgs[0], asr.calls)
	}

	// Case 2: Encrypted voice media downloaded, decrypted, and transcribed via ASR.
	mu.Lock()
	currentResp = map[string]any{
		"ret": 0,
		"msgs": []map[string]any{
			{
				"message_id":    2002,
				"from_user_id":  "wx_u1",
				"message_type":  1,
				"context_token": "ct_2",
				"item_list": []map[string]any{
					{
						"type": 3,
						"voice_item": map[string]any{
							"voice_length": 15000, // 15s in ms
							"media": map[string]any{
								"encrypt_query_param": "enc_ok",
								"aes_key":             aesKeyHex,
							},
						},
					},
				},
			},
		},
	}
	mu.Unlock()
	msgs, _, err = adapter.getUpdatesOnce(context.Background())
	if err != nil || len(msgs) != 1 {
		t.Fatalf("case 2 failed: msgs=%+v err=%v", msgs, err)
	}
	if !msgs[0].IsVoice || msgs[0].Text != "查一下订单服务进展" || asr.calls != 1 || !bytes.Equal(asr.lastData, plainVoice) {
		t.Fatalf("case 2 mismatch: msg=%+v calls=%d audio=%q", msgs[0], asr.calls, string(asr.lastData))
	}

	// Case 3: Voice duration > 60s (both seconds and ms) rejected cleanly without calling ASR.
	for _, tc := range []map[string]any{
		{"play_time": 61, "media": map[string]any{"encrypt_query_param": "enc_ok", "aes_key": aesKeyHex}},
		{"voice_length": 60500, "media": map[string]any{"encrypt_query_param": "enc_ok", "aes_key": aesKeyHex}},
	} {
		mu.Lock()
		currentResp = map[string]any{
			"ret": 0,
			"msgs": []map[string]any{
				{
					"message_id":    2003,
					"from_user_id":  "wx_u1",
					"message_type":  1,
					"context_token": "ct_3",
					"item_list":     []map[string]any{{"type": 3, "voice_item": tc}},
				},
			},
		}
		mu.Unlock()
		msgs, _, err = adapter.getUpdatesOnce(context.Background())
		if err != nil || len(msgs) != 1 || msgs[0].Notice != VoiceTooLongNotice || !msgs[0].IsVoice {
			t.Fatalf("case 3 (>60s) mismatch for %+v: msgs=%+v err=%v", tc, msgs, err)
		}
	}
	if asr.calls != 1 {
		t.Fatalf("expected >60s voice not to invoke ASR, calls=%d", asr.calls)
	}

	// Case 4: CDN payload > 2 MiB rejected before buffering/ASR.
	mu.Lock()
	currentResp = map[string]any{
		"ret": 0,
		"msgs": []map[string]any{
			{
				"message_id":    2004,
				"from_user_id":  "wx_u1",
				"message_type":  1,
				"context_token": "ct_4",
				"item_list": []map[string]any{
					{
						"type": 3,
						"voice_item": map[string]any{
							"play_time": 10,
							"media": map[string]any{
								"encrypt_query_param": "enc_oversized",
								"aes_key":             aesKeyHex,
							},
						},
					},
				},
			},
		},
	}
	mu.Unlock()
	msgs, _, err = adapter.getUpdatesOnce(context.Background())
	if err != nil || len(msgs) != 1 || msgs[0].Notice != VoiceTooLargeNotice || asr.calls != 1 {
		t.Fatalf("case 4 (>2MiB) mismatch: msgs=%+v err=%v calls=%d", msgs, err, asr.calls)
	}

	// Case 5: ASR failure returns graceful fallback notice.
	asr.err = errors.New("upstream 503")
	mu.Lock()
	currentResp = map[string]any{
		"ret": 0,
		"msgs": []map[string]any{
			{
				"message_id":    2005,
				"from_user_id":  "wx_u1",
				"message_type":  1,
				"context_token": "ct_5",
				"item_list": []map[string]any{
					{
						"type": 3,
						"voice_item": map[string]any{
							"play_time": 8,
							"media": map[string]any{
								"encrypt_query_param": "enc_ok",
								"aes_key":             aesKeyHex,
							},
						},
					},
				},
			},
		},
	}
	mu.Unlock()
	msgs, _, err = adapter.getUpdatesOnce(context.Background())
	if err != nil || len(msgs) != 1 || msgs[0].Notice != VoiceFallbackFailedNotice || !msgs[0].IsVoice {
		t.Fatalf("case 5 (ASR error) mismatch: msgs=%+v err=%v", msgs, err)
	}
}

type captureAdapter struct {
	mu      sync.Mutex
	replies []string
}

func (c *captureAdapter) Kind() ChannelKind { return KindWeixin }
func (c *captureAdapter) Status() ChannelStatus {
	return ChannelStatus{Kind: KindWeixin, Enabled: true, Configured: true, State: StateConnected}
}
func (c *captureAdapter) Start(context.Context, func(InboundMessage)) error { return nil }
func (c *captureAdapter) Stop()                                             {}
func (c *captureAdapter) SendText(_ context.Context, _ OutboundTarget, title, text string) error {
	c.mu.Lock()
	c.replies = append(c.replies, title+": "+text)
	c.mu.Unlock()
	return nil
}
func (c *captureAdapter) SendMedia(context.Context, OutboundTarget, string, string, string) error {
	return nil
}

func TestBridgeVoiceSafetyRedLineBlocksApprovalAndInjectsPrefix(t *testing.T) {
	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "th_sec", Type: "dm", Name: "全局秘书", AgentID: "ag_sec", Engine: "claude"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	capAdp := &captureAdapter{}
	bridge.mu.Lock()
	bridge.adapters[KindWeixin] = capAdp
	bridge.mu.Unlock()

	// 1. Voice prompt forwards clean text with voiceOrigin=true (no legacy ask-mode VoiceSafetyGuardPrefix).
	bridge.handleInbound(InboundMessage{
		Channel: KindWeixin,
		ChatID:  "wx_boss",
		Text:    "帮我查下目前几个空间的进度",
		IsVoice: true,
	})
	backend.mu.Lock()
	if len(backend.dispatched) != 1 || backend.dispatched[0]["type"] != "thread.send" {
		t.Fatalf("expected 1 thread.send, got %+v", backend.dispatched)
	}
	body0, _ := backend.dispatched[0]["body"].(map[string]any)
	text0, _ := body0["text"].(string)
	voiceFlag0, _ := body0["voiceOrigin"].(bool)
	backend.mu.Unlock()
	if text0 != "帮我查下目前几个空间的进度" || !voiceFlag0 {
		t.Fatalf("expected clean text + voiceOrigin=true, got text=%q voiceOrigin=%v", text0, voiceFlag0)
	}

	// 2. Simulate pending permission approval card for this chat.
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     "agent.event",
		ThreadID: "th_sec",
		Body:     map[string]any{"kind": "permission.requested", "requestId": "perm_voice_1", "command": "rm -rf build"},
	})

	// 3. Voice approval attempts ("允许", "允许。", "y", "批准") MUST be refused and approval MUST stay pending.
	for _, attempt := range []string{"允许", "允许。", "y", "批准"} {
		bridge.handleInbound(InboundMessage{
			Channel: KindWeixin,
			ChatID:  "wx_boss",
			Text:    attempt,
			IsVoice: true,
		})
	}
	backend.mu.Lock()
	for _, d := range backend.dispatched {
		if d["type"] == "permission.answer" {
			t.Fatalf("SECURITY VIOLATION: voice input dispatched permission.answer: %+v", d)
		}
	}
	backend.mu.Unlock()

	bridge.mu.Lock()
	stillPending := bridge.approvals[chatKey(KindWeixin, "wx_boss")]
	bridge.mu.Unlock()
	if stillPending == nil || stillPending.requestID != "perm_voice_1" {
		t.Fatalf("expected permission approval to remain pending after refused voice attempts, got %+v", stillPending)
	}
	capAdp.mu.Lock()
	joinedReplies := strings.Join(capAdp.replies, "\n")
	capAdp.mu.Unlock()
	if !strings.Contains(joinedReplies, VoiceApprovalRefusedNotice) {
		t.Fatalf("expected VoiceApprovalRefusedNotice reply, got: %s", joinedReplies)
	}

	// 4. Manual text "允许" succeeds and clears pending approval.
	bridge.handleInbound(InboundMessage{
		Channel: KindWeixin,
		ChatID:  "wx_boss",
		Text:    "允许",
		IsVoice: false,
	})
	backend.mu.Lock()
	var approved bool
	for _, d := range backend.dispatched {
		if d["type"] == "permission.answer" {
			if bm, ok := d["body"].(map[string]any); ok && bm["requestId"] == "perm_voice_1" && bm["allow"] == true {
				approved = true
			}
		}
	}
	backend.mu.Unlock()
	if !approved {
		t.Fatalf("expected manual text '允许' to approve pending permission")
	}

	// 5. Normal text prompt does NOT inject VoiceSafetyGuardPrefix.
	bridge.handleInbound(InboundMessage{
		Channel: KindWeixin,
		ChatID:  "wx_boss",
		Text:    "纯文字指令",
		IsVoice: false,
	})
	backend.mu.Lock()
	last := backend.dispatched[len(backend.dispatched)-1]
	lastBody, _ := last["body"].(map[string]any)
	lastText, _ := lastBody["text"].(string)
	backend.mu.Unlock()
	if lastText != "纯文字指令" {
		t.Fatalf("expected plain text without voice prefix, got %q", lastText)
	}
}
