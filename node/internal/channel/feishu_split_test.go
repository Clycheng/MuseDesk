package channel

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	lark "github.com/larksuite/oapi-sdk-go/v3"
	larkim "github.com/larksuite/oapi-sdk-go/v3/service/im/v1"
)

func strPtr(s string) *string { return &s }

func TestFeishuSplitStatusAndDomain(t *testing.T) {
	disabled := NewFeishuAdapter(FeishuConfig{Enabled: false, AppID: "cli_1234567890abcd", AppSecret: "sec"})
	if disabled.Kind() != KindFeishu {
		t.Fatalf("unexpected kind: %s", disabled.Kind())
	}
	st := disabled.Status()
	if st.State != StateDisabled || !st.Configured || st.AccountLabel != "cli_12…abcd" {
		t.Fatalf("unexpected disabled status: %+v", st)
	}
	if disabled.baseDomain() != lark.FeishuBaseUrl || !strings.Contains(st.Detail, "飞书") {
		t.Fatalf("expected feishu domain/detail, got %s / %s", disabled.baseDomain(), st.Detail)
	}

	larkAdapter := NewFeishuAdapter(FeishuConfig{Enabled: true, AppID: "short_id", AppSecret: "sec", Domain: "LARK"})
	lst := larkAdapter.Status()
	if lst.State != StateDisconnected || lst.AccountLabel != "short_id" || !strings.Contains(lst.Detail, "Lark") {
		t.Fatalf("unexpected lark status: %+v", lst)
	}
	if larkAdapter.baseDomain() != lark.LarkBaseUrl {
		t.Fatalf("expected lark base url, got %s", larkAdapter.baseDomain())
	}
}

func TestFeishuSplitIsDuplicateAndEviction(t *testing.T) {
	f := NewFeishuAdapter(FeishuConfig{Enabled: true, AppID: "cli_a", AppSecret: "sec"})
	if f.isDuplicate("") {
		t.Fatal("empty msgID should never be duplicate")
	}
	if f.isDuplicate("m1") || !f.isDuplicate("m1") {
		t.Fatal("expected first false then second true for m1")
	}

	// Pre-fill >500 entries with stale timestamps to verify 10-minute eviction.
	stale := time.Now().Add(-15 * time.Minute)
	f.mu.Lock()
	for i := 0; i < 502; i++ {
		f.seenMsgID[fmt.Sprintf("old-%d", i)] = stale
	}
	f.mu.Unlock()
	if f.isDuplicate("fresh-trigger") {
		t.Fatal("fresh-trigger should not be duplicate")
	}
	f.mu.RLock()
	remaining := len(f.seenMsgID)
	f.mu.RUnlock()
	if remaining > 5 {
		t.Fatalf("expected stale entries evicted, remaining=%d", remaining)
	}

	// Concurrent race check.
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_ = f.isDuplicate(fmt.Sprintf("race-%d", idx%4))
		}(i)
	}
	wg.Wait()
}

func TestFeishuSplitFileTypeDerefAndPostParser(t *testing.T) {
	cases := map[string]string{
		"a.PDF": "pdf", "b.doc": "doc", "c.docx": "doc",
		"d.xls": "xls", "e.xlsx": "xls", "f.ppt": "ppt",
		"g.pptx": "ppt", "h.mp4": "mp4", "i.opus": "opus", "j.txt": "stream",
	}
	for name, want := range cases {
		if got := feishuFileTypeForExt(name); got != want {
			t.Fatalf("feishuFileTypeForExt(%q)=%q, want %q", name, got, want)
		}
	}
	if derefStr(nil) != "" || derefStr(strPtr("ok")) != "ok" {
		t.Fatal("derefStr mismatch")
	}
	raw := `{"title":" Daily ","content":[[{"tag":"text","text":"@_user_1 hello "},{"tag":"a","text":"world"},{"tag":"img","text":"skip"}]]}`
	if got := parseFeishuPostText(raw); got != "Daily\nhello world" {
		t.Fatalf("unexpected post text: %q", got)
	}
	if got := parseFeishuPostText("{bad"); got != "" {
		t.Fatalf("expected empty on invalid json, got %q", got)
	}
}

func TestFeishuSplitInboundAndOutboundGuards(t *testing.T) {
	f := NewFeishuAdapter(FeishuConfig{Enabled: true, AppID: "cli_a", AppSecret: "sec"})
	if err := f.SendText(context.Background(), OutboundTarget{ChatID: "c1"}, "", "hi"); err == nil {
		t.Fatal("expected error when client nil")
	}
	if _, err := f.downloadResource(context.Background(), "m1", "k1", "file"); err == nil {
		t.Fatal("expected downloadResource error when client nil")
	}

	// Set a dummy client to test chatID / file-size / missing-file guards without network calls.
	f.mu.Lock()
	f.client = lark.NewClient("cli_a", "sec")
	f.mu.Unlock()
	if err := f.SendText(context.Background(), OutboundTarget{}, "", "hi"); err == nil {
		t.Fatal("expected missing chat_id error")
	}
	if err := f.SendMedia(context.Background(), OutboundTarget{ChatID: "c1"}, filepath.Join(t.TempDir(), "missing.png"), "", ""); err == nil {
		t.Fatal("expected missing file error")
	}
	over := filepath.Join(t.TempDir(), "big.bin")
	if err := os.WriteFile(over, make([]byte, maxChannelMediaBytes+1), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := f.SendMedia(context.Background(), OutboundTarget{ChatID: "c1"}, over, "", ""); err == nil {
		t.Fatal("expected >12MB guard error")
	}

	// Inbound text + duplicate + audio dispatch checks.
	gotCh := make(chan InboundMessage, 2)
	ev := &larkim.P2MessageReceiveV1{
		Event: &larkim.P2MessageReceiveV1Data{
			Sender: &larkim.EventSender{SenderId: &larkim.UserId{OpenId: strPtr("ou_1")}},
			Message: &larkim.EventMessage{
				MessageId:   strPtr("msg_1"),
				MessageType: strPtr("text"),
				ChatId:      strPtr("oc_1"),
				ChatType:    strPtr("group"),
				Content:     strPtr(`{"text":"@_user_2 ping"}`),
			},
		},
	}
	if err := f.handleInboundMessageEvent(ev, func(m InboundMessage) { gotCh <- m }); err != nil {
		t.Fatalf("handleInboundMessageEvent failed: %v", err)
	}
	// Duplicate call must be ignored.
	_ = f.handleInboundMessageEvent(ev, func(m InboundMessage) { gotCh <- m })
	select {
	case m := <-gotCh:
		if m.Text != "ping" || !m.IsGroup || m.SenderID != "ou_1" || m.ChatID != "oc_1" {
			t.Fatalf("unexpected inbound msg: %+v", m)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for inbound callback")
	}
	f.Stop()
	if f.Status().State != StateDisconnected {
		t.Fatalf("expected disconnected after Stop, got %s", f.Status().State)
	}
}
