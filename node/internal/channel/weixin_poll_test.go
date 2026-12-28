package channel

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestPollWeixinQRStatusTimeoutReturnsWaitAndConfirmedDecodesFields(t *testing.T) {
	origTimeout := weixinQRPollHTTPTimeout
	t.Cleanup(func() { weixinQRPollHTTPTimeout = origTimeout })

	// 1. Long-poll timeout (normal idle window) MUST return status="wait" without hard error.
	slowSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-time.After(500 * time.Millisecond):
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"status":"wait"}`))
		case <-r.Context().Done():
		}
	}))
	defer slowSrv.Close()

	weixinQRPollHTTPTimeout = 80 * time.Millisecond
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	st, err := PollWeixinQRStatus(ctx, slowSrv.URL, "qr_timeout")
	if err != nil {
		t.Fatalf("expected timeout treated as normal wait, got err=%v", err)
	}
	if st == nil || st.Status != "wait" {
		t.Fatalf("expected status=wait on long-poll timeout, got %+v", st)
	}

	// 2. Confirmed response decodes bot_token / ilink_bot_id / ilink_user_id / baseurl cleanly.
	weixinQRPollHTTPTimeout = 2 * time.Second
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/ilink/bot/get_qrcode_status" || r.URL.Query().Get("qrcode") != "qr_ok" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"confirmed","bot_token":"tok_once_123","ilink_bot_id":"bot_9","ilink_user_id":"wx_u1","baseurl":"https://ilinkai.weixin.qq.com/"}`))
	}))
	defer okSrv.Close()

	st2, err := PollWeixinQRStatus(context.Background(), okSrv.URL, "qr_ok")
	if err != nil {
		t.Fatalf("expected confirmed status, got err=%v", err)
	}
	if st2.Status != "confirmed" || st2.BotToken != "tok_once_123" || st2.ILinkBotID != "bot_9" || st2.ILinkUserID != "wx_u1" {
		t.Fatalf("unexpected decoded status: %+v", st2)
	}
}
