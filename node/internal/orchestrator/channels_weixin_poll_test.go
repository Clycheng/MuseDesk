package orchestrator

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestHandleChannelsWeixinPollSingleFlightConfirmedAndTimeout(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, ".musedesk", "data")
	defaultDir := filepath.Join(tmp, ".musedesk", "general")
	_ = os.MkdirAll(dataDir, 0o700)
	_ = os.MkdirAll(defaultDir, 0o755)

	var sentMu sync.Mutex
	var sent []protocol.Envelope
	orch := New("h_wx_poll", dataDir, defaultDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
	}, nil, func(env protocol.Envelope) {
		if raw, err := json.Marshal(env); err == nil {
			var decoded protocol.Envelope
			if json.Unmarshal(raw, &decoded) == nil {
				sentMu.Lock()
				sent = append(sent, decoded)
				sentMu.Unlock()
			}
		}
	})
	defer func() { _ = orch.Close() }()

	cfgDir := filepath.Join(tmp, ".musedesk")
	bridge := channel.NewBridge(cfgDir, orch, nil)
	bridge.Start(context.Background())
	defer bridge.Stop()
	orch.AttachChannelBridge(bridge)

	origPollFn := pollWeixinQRStatusFn
	origTimeout := weixinQRPollTimeout
	t.Cleanup(func() {
		pollWeixinQRStatusFn = origPollFn
		weixinQRPollTimeout = origTimeout
	})

	// 1. 5 concurrent polls for the same qrcode MUST trigger upstream iLink ONLY ONCE,
	// apply WeChat login cleanly, and NEVER leak botToken in WS envelopes.
	const secretToken = "wx_one_shot_secret_token_998877"
	var upstreamCalls atomic.Int32
	gate := make(chan struct{})
	pollWeixinQRStatusFn = func(_ context.Context, baseURL, qrcode string) (*channel.WeixinQRStatus, error) {
		upstreamCalls.Add(1)
		<-gate
		return &channel.WeixinQRStatus{
			Status:      "confirmed",
			BotToken:    secretToken,
			ILinkBotID:  "bot_abc",
			ILinkUserID: "user_xyz",
			BaseURL:     baseURL,
		}, nil
	}

	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			orch.handleChannelsWeixinPoll("https://ilinkai.weixin.qq.com", "qr_same_1")
		}()
	}
	time.Sleep(60 * time.Millisecond)
	close(gate)
	wg.Wait()

	if got := upstreamCalls.Load(); got != 1 {
		t.Fatalf("expected exactly 1 upstream iLink call for 5 concurrent polls, got %d", got)
	}
	snap := bridge.Snapshot()
	wxMap, _ := snap["weixin"].(map[string]any)
	if wxMap == nil || wxMap["loggedIn"] != true || wxMap["enabled"] != true {
		t.Fatalf("expected ApplyWeixinLogin persisted enabled+loggedIn, got %+v", snap)
	}
	sentMu.Lock()
	if len(sent) < 5 {
		sentMu.Unlock()
		t.Fatalf("expected 5 poll result envelopes, got %d", len(sent))
	}
	for _, ev := range sent {
		raw, _ := json.Marshal(ev)
		if strings.Contains(string(raw), secretToken) {
			sentMu.Unlock()
			t.Fatalf("SECURITY VIOLATION: botToken leaked into WS envelope: %s", string(raw))
		}
		if ev.Type == "channels.weixin.poll.result" && (ev.Body["ok"] != true || ev.Body["status"] != "confirmed" || ev.Body["qrcode"] != "qr_same_1") {
			sentMu.Unlock()
			t.Fatalf("unexpected poll result envelope: %+v", ev.Body)
		}
	}
	sent = nil
	sentMu.Unlock()

	// 2. Confirmed with empty bot_token MUST return clear error (ok=false).
	pollWeixinQRStatusFn = func(_ context.Context, baseURL, _ string) (*channel.WeixinQRStatus, error) {
		return &channel.WeixinQRStatus{Status: "confirmed", BotToken: "", BaseURL: baseURL}, nil
	}
	orch.handleChannelsWeixinPoll("https://ilinkai.weixin.qq.com", "qr_empty_tok")
	sentMu.Lock()
	if len(sent) != 1 || sent[0].Body["ok"] != false || sent[0].Body["qrcode"] != "qr_empty_tok" {
		sentMu.Unlock()
		t.Fatalf("expected confirmed-without-token error, got %+v", sent)
	}
	sent = nil
	sentMu.Unlock()

	// 3. Long-poll context.DeadlineExceeded MUST map to ok=true, status="wait".
	weixinQRPollTimeout = 60 * time.Millisecond
	pollWeixinQRStatusFn = func(ctx context.Context, _ string, _ string) (*channel.WeixinQRStatus, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	orch.handleChannelsWeixinPoll("https://ilinkai.weixin.qq.com", "qr_slow")
	sentMu.Lock()
	defer sentMu.Unlock()
	if len(sent) != 1 || sent[0].Body["ok"] != true || sent[0].Body["status"] != "wait" || sent[0].Body["qrcode"] != "qr_slow" {
		t.Fatalf("expected timeout normalized to wait, got %+v", sent)
	}
}
