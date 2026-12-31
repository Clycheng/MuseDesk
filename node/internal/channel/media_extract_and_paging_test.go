package channel

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type allowlistBackend struct {
	fakeBackend
	roots []string
}

func (a *allowlistBackend) AllowedMediaRootsForThread(_ string) []string {
	return a.roots
}

func writeTestPNG(t *testing.T, p string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("\x89PNG\r\n\x1a\npng-bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestChannelMediaExtractionBeyond8LinksAndAllowlist(t *testing.T) {
	wsDir := t.TempDir()
	outsideDir := t.TempDir()

	var sb strings.Builder
	for i := 1; i <= 10; i++ {
		sb.WriteString(fmt.Sprintf("[src%d.go](file://%s/src%d.go)\n", i, wsDir, i))
	}
	cnShot := filepath.Join(wsDir, "验收 截图", "图1.png")
	writeTestPNG(t, cnShot)
	outsideShot := filepath.Join(outsideDir, "outside.png")
	writeTestPNG(t, outsideShot)
	symShot := filepath.Join(wsDir, "sym.png")
	if err := os.Symlink(outsideShot, symShot); err != nil {
		t.Fatal(err)
	}
	secretJSON := filepath.Join(wsDir, "secrets.json")
	if err := os.WriteFile(secretJSON, []byte(`{"token":"secret"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	spoofLink := filepath.Join(wsDir, "spoof.png")
	if err := os.Symlink(secretJSON, spoofLink); err != nil {
		t.Fatal(err)
	}

	encCN := strings.ReplaceAll(url.PathEscape(cnShot), "%2F", "/")
	sb.WriteString("[shot](file://" + encCN + ")\n")
	sb.WriteString("[outside](file://" + outsideShot + ")\n")
	sb.WriteString("[sym](file://" + symShot + ")\n")
	sb.WriteString("[spoof.png](file://" + spoofLink + ")\n")

	spoofExisting := []outboundMediaItem{{Path: spoofLink, Name: "spoof.png", MimeType: "image/png"}}
	got := extractPrioritizedChannelMedia(sb.String(), spoofExisting, []string{wsDir}, true)
	if len(got) != 1 || got[0].Name != "图1.png" {
		t.Fatalf("expected only decoded allowlisted image (and reject symlink ext spoof), got %+v", got)
	}
}

func TestGroupConcludedUnreadFallbackAndViewImagePaging(t *testing.T) {
	wsDir := t.TempDir()
	var sb strings.Builder
	sb.WriteString("验收完成，附 6 张截图：\n")
	for i := 1; i <= 6; i++ {
		p := filepath.Join(wsDir, fmt.Sprintf("shot-%d.png", i))
		writeTestPNG(t, p)
		sb.WriteString(fmt.Sprintf("[shot-%d.png](file://%s)\n", i, p))
	}
	report := sb.String()

	now := time.Date(2026, 12, 31, 15, 0, 0, 0, time.UTC)
	backend := &allowlistBackend{
		fakeBackend: fakeBackend{
			threads: []ThreadInfo{
				{ID: "grp_1", Type: "group", Name: "验收群", WorkspaceName: "MuseDesk"},
			},
			latestAssist: map[string]string{"grp_1": report},
		},
		roots: []string{wsDir},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	bridge.nowFn = func() time.Time { return now }
	adapter := &fakeChannelAdapter{kind: KindWeixin}
	target := OutboundTarget{Channel: KindWeixin, ChatID: "wx_owner", ContextToken: "ctx_1"}
	bridge.mu.Lock()
	bridge.adapters[KindWeixin] = adapter
	bridge.cfg.LastTargets = map[string]OutboundTarget{string(KindWeixin): target}
	bridge.mu.Unlock()

	// 1. Group concluded proactive push sends first 4 images + hint for 看图 5-6
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "grp_1",
		Body:     map[string]any{"kind": protocol.EventKindGroupConcluded, "summary": "done"},
	})
	waitForCondition(t, 2*time.Second, func() bool {
		adapter.mu.Lock()
		defer adapter.mu.Unlock()
		return len(adapter.texts) >= 1 && len(adapter.medias) == 4
	})
	adapter.mu.Lock()
	if !strings.Contains(adapter.texts[0].text, "看图 5") || !strings.Contains(adapter.texts[0].text, "共 6 张") {
		t.Fatalf("expected paging hint in group concluded text, got %q", adapter.texts[0].text)
	}
	adapter.mu.Unlock()

	// 2. "看图 5-6" fetches remaining 2 images
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: target.ChatID, Text: "看图 5-6", ContextToken: target.ContextToken})
	waitForCondition(t, 2*time.Second, func() bool {
		adapter.mu.Lock()
		defer adapter.mu.Unlock()
		return len(adapter.medias) == 6
	})

	// 3. Out of bounds "看图 9" replies with bounds notice
	beforeTexts := len(adapter.texts)
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: target.ChatID, Text: "看图 9", ContextToken: target.ContextToken})
	adapter.mu.Lock()
	if len(adapter.texts) <= beforeTexts || !strings.Contains(adapter.texts[len(adapter.texts)-1].text, "越界") {
		t.Fatalf("expected out-of-bounds message, got %+v", adapter.texts)
	}
	adapter.mu.Unlock()

	// 4. After 31 minutes TTL expires
	now = now.Add(31 * time.Minute)
	beforeTexts = len(adapter.texts)
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: target.ChatID, Text: "看图 1", ContextToken: target.ContextToken})
	adapter.mu.Lock()
	if len(adapter.texts) <= beforeTexts || !strings.Contains(adapter.texts[len(adapter.texts)-1].text, "暂无可拉取") {
		t.Fatalf("expected expired cache message, got %+v", adapter.texts)
	}
	adapter.mu.Unlock()

	// 5. Unread fallback push also sends images natively
	beforeMedias := len(adapter.medias)
	bridge.dispatchUnreadFallbackPush("grp_1", &unreadFallbackEntry{isPermission: false}, []OutboundTarget{target})
	adapter.mu.Lock()
	if len(adapter.medias) != beforeMedias+4 {
		t.Fatalf("expected unread fallback to send 4 images, got delta=%d", len(adapter.medias)-beforeMedias)
	}
	adapter.mu.Unlock()
}
