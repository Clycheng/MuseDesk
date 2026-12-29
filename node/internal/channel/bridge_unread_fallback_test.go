package channel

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

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type recordingAdapter struct {
	mu      sync.Mutex
	kind    ChannelKind
	enabled bool
	sent    []string
	sentCh  chan string
}

func (a *recordingAdapter) Kind() ChannelKind { return a.kind }
func (a *recordingAdapter) Start(context.Context, func(InboundMessage)) error {
	return nil
}
func (a *recordingAdapter) Stop() {}
func (a *recordingAdapter) Status() ChannelStatus {
	state := StateDisconnected
	if a.enabled {
		state = StateConnected
	}
	return ChannelStatus{Kind: a.kind, Enabled: a.enabled, Configured: a.enabled, State: state}
}
func (a *recordingAdapter) SendText(_ context.Context, _ OutboundTarget, title, text string) error {
	msg := title + "\n" + text
	a.mu.Lock()
	a.sent = append(a.sent, msg)
	a.mu.Unlock()
	if a.sentCh != nil {
		select {
		case a.sentCh <- msg:
		default:
		}
	}
	return nil
}
func (a *recordingAdapter) SendMedia(context.Context, OutboundTarget, string, string, string) error {
	return nil
}
func (a *recordingAdapter) count() int {
	a.mu.Lock()
	defer a.mu.Unlock()
	return len(a.sent)
}

func TestChannelsConfigUnreadFallbackSecDefaultsAndClamping(t *testing.T) {
	dir := t.TempDir()
	// Legacy channels.json without unreadFallbackSec -> defaults to 180s
	if err := os.WriteFile(filepath.Join(dir, "channels.json"), []byte(`{"defaultThreadId":"dm_1"}`), 0o600); err != nil {
		t.Fatalf("write legacy channels.json: %v", err)
	}
	store := NewConfigStore(dir)
	cfg, err := store.Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if got := cfg.EffectiveUnreadFallbackSec(); got != DefaultUnreadFallbackSec {
		t.Fatalf("legacy default = %d, want %d", got, DefaultUnreadFallbackSec)
	}
	cfg.SetUnreadFallbackSec(0)
	if got := cfg.EffectiveUnreadFallbackSec(); got != 0 {
		t.Fatalf("disabled = %d, want 0", got)
	}
	cfg.SetUnreadFallbackSec(10)
	if got := cfg.EffectiveUnreadFallbackSec(); got != MinUnreadFallbackSec {
		t.Fatalf("clamped min = %d, want %d", got, MinUnreadFallbackSec)
	}
	cfg.SetUnreadFallbackSec(9999)
	if got := cfg.EffectiveUnreadFallbackSec(); got != MaxUnreadFallbackSec {
		t.Fatalf("clamped max = %d, want %d", got, MaxUnreadFallbackSec)
	}
	if err := store.Save(cfg); err != nil {
		t.Fatalf("Save: %v", err)
	}
	reloaded, err := store.Load()
	if err != nil || reloaded.EffectiveUnreadFallbackSec() != MaxUnreadFallbackSec {
		t.Fatalf("reloaded = (%v, %d), want %d", err, reloaded.EffectiveUnreadFallbackSec(), MaxUnreadFallbackSec)
	}
}

func TestBridgeUnreadFallbackAntiSpamGates(t *testing.T) {
	var unreadFlag atomic.Bool
	unreadFlag.Store(true)

	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "dm_1", Type: "dm", Name: "架构师", WorkspaceName: "核心项目"},
		},
		latestAssist: map[string]string{
			"dm_1": "结论：方案 A 与方案 B 已整理完毕，请拍板。\n<!--MUSEDESK_DETAILS-->\n" + strings.Repeat("很长的技术明细不应推送到微信。", 8),
		},
		unreadSince: func(string, int64) bool {
			return unreadFlag.Load()
		},
	}

	b := NewBridge(t.TempDir(), backend, nil)
	defer b.Stop()

	adapter := &recordingAdapter{kind: KindWeixin, enabled: true, sentCh: make(chan string, 8)}
	b.mu.Lock()
	b.adapters[KindWeixin] = adapter
	b.cfg.LastTargets = map[string]OutboundTarget{
		string(KindWeixin): {Channel: KindWeixin, ChatID: "wx_owner"},
	}
	b.unreadDelayOverride = 40 * time.Millisecond
	nowVal := time.Date(2026, 12, 29, 17, 0, 0, 0, time.UTC)
	b.nowFn = func() time.Time { return nowVal }
	b.mu.Unlock()

	if snapSec, _ := b.Snapshot()["unreadFallbackSec"].(int); snapSec != DefaultUnreadFallbackSec {
		t.Fatalf("Snapshot unreadFallbackSec = %v, want %d", b.Snapshot()["unreadFallbackSec"], DefaultUnreadFallbackSec)
	}

	// Gate 1: Routine turn.completed (needsUserAction=false) -> 0 pushes
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_1",
		TS:       1000,
		Body:     map[string]any{"kind": protocol.EventKindTurnCompleted, "needsUserAction": false},
	})
	time.Sleep(80 * time.Millisecond)
	if adapter.count() != 0 {
		t.Fatalf("routine completion must produce 0 fallback pushes, got %d", adapter.count())
	}

	// Gate 2: await_user marked read before timeout -> 0 pushes
	unreadFlag.Store(false)
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_1",
		TS:       2000,
		Body:     map[string]any{"kind": protocol.EventKindTurnCompleted, "needsUserAction": true},
	})
	time.Sleep(80 * time.Millisecond)
	if adapter.count() != 0 {
		t.Fatalf("thread read before timeout must produce 0 fallback pushes, got %d", adapter.count())
	}

	// Gate 3: await_user still unread at timeout -> exactly 1 concise summary push + 10m cooldown
	unreadFlag.Store(true)
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_1",
		TS:       3000,
		Body:     map[string]any{"kind": protocol.EventKindTurnCompleted, "needsUserAction": true},
	})
	select {
	case msg := <-adapter.sentCh:
		if !strings.Contains(msg, "方案 A 与方案 B") || !strings.Contains(msg, "/switch 1") {
			t.Fatalf("unexpected fallback message: %q", msg)
		}
		if strings.Contains(msg, "很长的技术明细") {
			t.Fatalf("fallback leaked collapsed details: %q", msg)
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for unread fallback push")
	}

	// Second trigger within 10-minute cooldown -> suppressed (still 1)
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_1",
		TS:       4000,
		Body:     map[string]any{"kind": protocol.EventKindTurnCompleted, "needsUserAction": true},
	})
	time.Sleep(80 * time.Millisecond)
	if adapter.count() != 1 {
		t.Fatalf("10m cooldown must suppress second push, got count=%d", adapter.count())
	}

	// Gate 4: IM-initiated pending thread must NOT trigger fallback even after cooldown expires
	b.mu.Lock()
	nowVal = nowVal.Add(11 * time.Minute)
	b.pending["dm_1"] = &pendingReply{
		target:    OutboundTarget{Channel: KindWeixin, ChatID: "wx_owner"},
		threadID:  "dm_1",
		agentName: "架构师",
	}
	b.mu.Unlock()
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_1",
		TS:       5000,
		Body:     map[string]any{"kind": protocol.EventKindTurnCompleted, "needsUserAction": true},
	})
	time.Sleep(80 * time.Millisecond)
	if adapter.count() != 1 {
		t.Fatalf("IM-initiated thread must not trigger unread fallback push, got count=%d (json=%v)", adapter.count(), func() string {
			b, _ := json.Marshal(adapter.sent)
			return string(b)
		}())
	}
}

func TestBridgeUnreadFallbackPermissionResolutionAndLiveness(t *testing.T) {
	var hasApproval atomic.Bool
	hasApproval.Store(true)

	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "dm_perm", Type: "dm", Name: "平台秘书", WorkspaceName: "默认空间"},
		},
		latestAssist: map[string]string{
			"dm_perm": "请确认是否继续部署生产环境？",
		},
		unreadSince:     func(string, int64) bool { return true },
		pendingApproval: func(string) bool { return hasApproval.Load() },
	}

	b := NewBridge(t.TempDir(), backend, nil)
	defer b.Stop()

	adapter := &recordingAdapter{kind: KindWeixin, enabled: true, sentCh: make(chan string, 8)}
	b.mu.Lock()
	b.adapters[KindWeixin] = adapter
	b.cfg.LastTargets = map[string]OutboundTarget{
		string(KindWeixin): {Channel: KindWeixin, ChatID: "wx_owner"},
	}
	b.unreadDelayOverride = 40 * time.Millisecond
	nowVal := time.Date(2026, 12, 29, 17, 25, 0, 0, time.UTC)
	b.nowFn = func() time.Time { return nowVal }
	b.mu.Unlock()

	// Case 1: permission.requested followed by permission.resolved -> cancelled with 0 pushes & no cooldown consumed.
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_perm",
		TS:       1000,
		Body:     map[string]any{"kind": protocol.EventKindPermissionReq, "command": "upsertSchedules"},
	})
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_perm",
		TS:       1100,
		Body:     map[string]any{"kind": protocol.EventKindPermissionRes, "decision": "approved"},
	})
	time.Sleep(80 * time.Millisecond)
	if adapter.count() != 0 {
		t.Fatalf("permission.resolved must cancel fallback timer, got %d push(es)", adapter.count())
	}

	// Case 2: permission.requested where approval is cleared in backend before timeout (e.g. driver tool approved & still running)
	// -> fire-time HasPendingApproval()==false silently cancels with 0 pushes & no cooldown consumed.
	hasApproval.Store(true)
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_perm",
		TS:       2000,
		Body:     map[string]any{"kind": protocol.EventKindPermissionReq, "command": "go test ./..."},
	})
	hasApproval.Store(false)
	time.Sleep(80 * time.Millisecond)
	if adapter.count() != 0 {
		t.Fatalf("resolved backend approval must produce 0 fallback pushes, got %d", adapter.count())
	}

	// Case 3: permission.requested followed by routine turn.completed(needsUserAction=false) -> cancelled with 0 pushes.
	hasApproval.Store(true)
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_perm",
		TS:       2500,
		Body:     map[string]any{"kind": protocol.EventKindPermissionReq, "command": "npm run build"},
	})
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_perm",
		TS:       2600,
		Body:     map[string]any{"kind": protocol.EventKindTurnCompleted, "needsUserAction": false},
	})
	time.Sleep(80 * time.Millisecond)
	if adapter.count() != 0 {
		t.Fatalf("routine turn.completed must cancel residual permission fallback, got %d", adapter.count())
	}

	// Verify cooldown was NOT polluted by any of the 3 cancelled permission timers:
	// a genuinely unread await_user turn immediately after still triggers 1 push.
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "dm_perm",
		TS:       3000,
		Body:     map[string]any{"kind": protocol.EventKindTurnCompleted, "needsUserAction": true},
	})
	select {
	case msg := <-adapter.sentCh:
		if !strings.Contains(msg, "请确认是否继续部署生产环境") {
			t.Fatalf("unexpected fallback after unpolluted cooldown: %q", msg)
		}
	case <-time.After(time.Second):
		t.Fatal("expected unread fallback push to fire (cooldown must not be polluted by cancelled permission timers)")
	}
}
