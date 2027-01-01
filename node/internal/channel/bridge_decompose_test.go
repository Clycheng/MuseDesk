package channel

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
)

type bridgeDecomposeFakeAdapter struct {
	kind ChannelKind
	mu   sync.Mutex
	sent []string
}

func (a *bridgeDecomposeFakeAdapter) Kind() ChannelKind                                 { return a.kind }
func (a *bridgeDecomposeFakeAdapter) Start(context.Context, func(InboundMessage)) error { return nil }
func (a *bridgeDecomposeFakeAdapter) Stop()                                             {}
func (a *bridgeDecomposeFakeAdapter) Status() ChannelStatus                             { return ChannelStatus{Kind: a.kind} }
func (a *bridgeDecomposeFakeAdapter) SendMedia(context.Context, OutboundTarget, string, string, string) error {
	return nil
}
func (a *bridgeDecomposeFakeAdapter) SendText(_ context.Context, _ OutboundTarget, title, text string) error {
	a.mu.Lock()
	a.sent = append(a.sent, title+"|"+text)
	a.mu.Unlock()
	return nil
}

func TestBridgeDecomposeSecurityVoiceApprovalSlashAndRace(t *testing.T) {
	// 1. Sensitive path blacklist & file link extraction filtering
	for _, blocked := range []string{"/tmp/.env", "/tmp/.env.prod", "/app/node.json", "/app/channels.json", "/u/id_rsa", "/u/cert.pem", "/u/.ssh/config", "/u/.aws/credentials"} {
		if !isBlockedChannelFilePath(blocked) {
			t.Fatalf("expected %q to be blocked", blocked)
		}
	}
	if isBlockedChannelFilePath("/tmp/report.pdf") {
		t.Fatalf("expected normal pdf path allowed")
	}
	links := extractFileLinksFromText("see file:///tmp/ok.png and file://rel/bad.png and file:///tmp/skip.bin")
	if len(links) != 1 || links[0].Path != "/tmp/ok.png" {
		t.Fatalf("unexpected extracted links: %+v", links)
	}

	// Setup bridge with DM + group threads and fake adapter
	fb := &fakeBackend{threads: []ThreadInfo{
		{ID: "dm-1", Type: "dm", Name: "研发小哥", AgentID: "ag1", Engine: "claude"},
		{ID: "grp-1", Type: "group", Name: "项目群", AgentID: "", Engine: ""},
	}}
	br := NewBridge(t.TempDir(), fb, nil)
	ad := &bridgeDecomposeFakeAdapter{kind: KindWeixin}
	br.mu.Lock()
	br.adapters[KindWeixin] = ad
	br.cfg.Feishu.AppSecret = "super_secret_feishu_val"
	br.cfg.Weixin.BotToken = "super_secret_wx_token"
	br.mu.Unlock()

	// 2. Snapshot redacts secrets (only booleans, zero plaintext)
	snapRaw, _ := json.Marshal(br.Snapshot())
	if strings.Contains(string(snapRaw), "super_secret_feishu_val") || strings.Contains(string(snapRaw), "super_secret_wx_token") {
		t.Fatalf("Snapshot leaked secret plaintext: %s", string(snapRaw))
	}

	// 3. Hard voice approval redline: voice "允许" refused, text "允许" allowed, text "拒绝" denied
	key := chatKey(KindWeixin, "chat1")
	br.mu.Lock()
	br.approvals[key] = &pendingApproval{threadID: "dm-1", requestID: "req_1", command: "rm -rf /tmp/x"}
	br.mu.Unlock()
	br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "允许", IsVoice: true})
	fb.mu.Lock()
	if len(fb.dispatched) != 0 {
		fb.mu.Unlock()
		t.Fatalf("voice input must NEVER dispatch permission.answer: %+v", fb.dispatched)
	}
	fb.mu.Unlock()
	br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "允许", IsVoice: false})
	br.mu.Lock()
	br.approvals[key] = &pendingApproval{threadID: "dm-1", requestID: "req_2", command: "git push"}
	br.mu.Unlock()
	br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "拒绝", IsVoice: false})
	fb.mu.Lock()
	if len(fb.dispatched) != 2 || fb.dispatched[0]["body"].(map[string]any)["allow"] != true || fb.dispatched[1]["body"].(map[string]any)["allow"] != false {
		fb.mu.Unlock()
		t.Fatalf("text approval dispatch mismatch: %+v", fb.dispatched)
	}
	fb.mu.Unlock()

	// 4. /switch clears caches, /use blocks group & hot-switches DM, /stop clears pending
	br.mu.Lock()
	br.cachedDetails[key] = detailsCacheEntry{}
	br.cachedMedia[key] = mediaPageCacheEntry{}
	br.lastDetailThreadID[key] = "dm-1"
	br.mu.Unlock()
	br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "/switch 2"})
	br.mu.Lock()
	if br.cfg.ChatBindings[key] != "grp-1" || len(br.cachedDetails) != 0 || len(br.cachedMedia) != 0 || len(br.lastDetailThreadID) != 0 {
		br.mu.Unlock()
		t.Fatalf("/switch did not bind grp-1 and clear caches")
	}
	br.mu.Unlock()
	br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "/use codex"})
	br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "/switch 1"})
	br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "/use codex"})
	br.mu.Lock()
	br.pending["dm-1"] = &pendingReply{threadID: "dm-1"}
	br.mu.Unlock()
	br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "/stop"})
	br.mu.Lock()
	_, stillPending := br.pending["dm-1"]
	br.mu.Unlock()
	if stillPending {
		t.Fatalf("expected /stop to clear pending reply")
	}

	// 5. Concurrent Snapshot + handleInbound (-race)
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		for i := 0; i < 5; i++ {
			_ = br.Snapshot()
		}
	}()
	go func() {
		defer wg.Done()
		br.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "chat1", Text: "/quota"})
	}()
	wg.Wait()
}
