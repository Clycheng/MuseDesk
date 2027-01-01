package channel

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestWeixinHelpersAndSplitRunes(t *testing.T) {
	if got := normalizedBaseURL("  "); got != DefaultWeixinBaseURL {
		t.Fatalf("empty base URL = %q, want %q", got, DefaultWeixinBaseURL)
	}
	if got := normalizedBaseURL(" https://example.test/// "); got != "https://example.test" {
		t.Fatalf("trimmed base URL = %q", got)
	}
	uin := randomWechatUIN()
	raw, err := base64.StdEncoding.DecodeString(uin)
	if err != nil || len(raw) != 4 || binary.BigEndian.Uint32(raw) == 0 {
		t.Fatalf("unexpected randomWechatUIN %q (err=%v len=%d)", uin, err, len(raw))
	}
	cid1, cid2 := randomClientID(), randomClientID()
	if !strings.HasPrefix(cid1, "md_") || cid1 == cid2 {
		t.Fatalf("unexpected randomClientID values: %q vs %q", cid1, cid2)
	}
	if got := splitRunes("短消息", 10); len(got) != 1 || got[0] != "短消息" {
		t.Fatalf("short splitRunes = %#v", got)
	}
	chunks := splitRunes("你好世界测试分片", 3)
	if len(chunks) != 3 || chunks[0] != "你好世" || chunks[1] != "界测试" || chunks[2] != "分片" {
		t.Fatalf("multibyte splitRunes = %#v", chunks)
	}
}

func TestFetchAndPollWeixinQRCodeErrorsAndDefaults(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok/ilink/bot/get_bot_qrcode":
			_, _ = w.Write([]byte(`{"qrcode":"qr_1","qrcode_img_content":"https://img/1"}`))
		case "/err/ilink/bot/get_bot_qrcode":
			_, _ = w.Write([]byte(`{"errmsg":"rate limited"}`))
		case "/http500/ilink/bot/get_bot_qrcode", "/http500/ilink/bot/get_qrcode_status":
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte("boom"))
		case "/empty/ilink/bot/get_qrcode_status":
			_, _ = w.Write([]byte(`{"status":"","baseurl":""}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	qr, err := FetchWeixinQRCode(context.Background(), srv.URL+"/ok")
	if err != nil || qr.QRCode != "qr_1" || qr.QRImageURL != "https://img/1" || qr.BaseURL != srv.URL+"/ok" {
		t.Fatalf("FetchWeixinQRCode ok got (%+v, %v)", qr, err)
	}
	if _, err := FetchWeixinQRCode(context.Background(), srv.URL+"/err"); err == nil || !strings.Contains(err.Error(), "rate limited") {
		t.Fatalf("expected errmsg error, got %v", err)
	}
	if _, err := FetchWeixinQRCode(context.Background(), srv.URL+"/http500"); err == nil || !strings.Contains(err.Error(), "http 500") {
		t.Fatalf("expected http 500 error, got %v", err)
	}
	if _, err := PollWeixinQRStatus(context.Background(), srv.URL+"/http500", "q"); err == nil || !strings.Contains(err.Error(), "http 500") {
		t.Fatalf("expected poll http 500 error, got %v", err)
	}
	st, err := PollWeixinQRStatus(context.Background(), srv.URL+"/empty", "q")
	if err != nil || st.Status != "wait" || st.BaseURL != DefaultWeixinBaseURL {
		t.Fatalf("expected default wait status, got (%+v, %v)", st, err)
	}
}

func TestWeixinGetUpdatesOnceParsesTextFiltersBotAndVoiceFallback(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok_1" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"ret":0,"get_updates_buf":"cur_2","msgs":[
			{"message_id":1,"from_user_id":"bot_self","message_type":2,"item_list":[{"type":1,"text_item":{"text":"ignore bot"}}]},
			{"message_id":2,"from_user_id":"u1","message_type":1,"context_token":"ct_1","item_list":[{"type":1,"text_item":{"text":"  hello world  "}}]},
			{"message_id":3,"from_user_id":"u2","message_type":1,"context_token":"ct_2","item_list":[{"type":3,"voice_item":{"text":""}}]}
		]}`))
	}))
	defer srv.Close()

	adapter := NewWeixinAdapter(WeixinConfig{Enabled: true, BotToken: "tok_1", BaseURL: srv.URL}, nil)
	adapter.SetVoiceTranscriber(nil)
	msgs, cursor, err := adapter.getUpdatesOnce(context.Background())
	if err != nil {
		t.Fatalf("getUpdatesOnce err = %v", err)
	}
	if cursor != "cur_2" || len(msgs) != 2 {
		t.Fatalf("cursor=%q len(msgs)=%d msgs=%+v", cursor, len(msgs), msgs)
	}
	if msgs[0].ChatID != "u1" || msgs[0].Text != "hello world" || msgs[0].ContextToken != "ct_1" {
		t.Fatalf("unexpected text msg: %+v", msgs[0])
	}
	if msgs[1].ChatID != "u2" || !msgs[1].IsVoice || !strings.Contains(msgs[1].Notice, "微信未返回转写文字") {
		t.Fatalf("unexpected voice fallback msg: %+v", msgs[1])
	}
}

func TestWeixinSendTextChunksTitleContextTokenAndConcurrentLifecycle(t *testing.T) {
	var sentTexts, sentCtxTokens []string
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Msg struct {
				ContextToken string `json:"context_token"`
				ItemList     []struct {
					TextItem struct {
						Text string `json:"text"`
					} `json:"text_item"`
				} `json:"item_list"`
			} `json:"msg"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		mu.Lock()
		sentCtxTokens = append(sentCtxTokens, req.Msg.ContextToken)
		if len(req.Msg.ItemList) > 0 {
			sentTexts = append(sentTexts, req.Msg.ItemList[0].TextItem.Text)
		}
		mu.Unlock()
		_, _ = w.Write([]byte(`{"ret":0}`))
	}))
	defer srv.Close()

	adapter := NewWeixinAdapter(WeixinConfig{Enabled: true, BotToken: "tok_send", BaseURL: srv.URL, BotID: "b1"}, nil)
	adapter.mu.Lock()
	adapter.ctxTokens["chat_1"] = "cached_ct"
	adapter.mu.Unlock()

	if err := adapter.SendText(context.Background(), OutboundTarget{}, "", "hi"); err == nil {
		t.Fatalf("expected missing chat id error")
	}
	if err := NewWeixinAdapter(WeixinConfig{Enabled: true, BaseURL: srv.URL}, nil).SendText(context.Background(), OutboundTarget{ChatID: "chat_1"}, "", "hi"); err == nil {
		t.Fatalf("expected missing bot token error")
	}
	if err := adapter.SendText(context.Background(), OutboundTarget{ChatID: "chat_1"}, "通知", strings.Repeat("甲", weixinMaxChunkRunes+20)); err != nil {
		t.Fatalf("SendText err = %v", err)
	}
	if len(sentTexts) != 2 || !strings.HasPrefix(sentTexts[0], "【通知】\n") || sentCtxTokens[0] != "cached_ct" {
		t.Fatalf("unexpected chunks=%d ct=%v", len(sentTexts), sentCtxTokens)
	}

	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = adapter.Status()
			adapter.Stop()
		}()
	}
	wg.Wait()
	if st := adapter.Status(); st.State != StateDisconnected || st.Kind != KindWeixin {
		t.Fatalf("unexpected final status: %+v", st)
	}
}
