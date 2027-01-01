package channel

import (
	"context"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var (
	fileLinkRe          = regexp.MustCompile(`file://([^\s)"'<>]+)`)
	channelClientMsgSeq atomic.Uint64
)

type outboundMediaItem struct {
	Path     string
	Name     string
	MimeType string
}

// ThreadInfo is a lightweight view of an orchestrator thread exposed to IM channels.
type ThreadInfo struct {
	ID            string
	Type          string // "dm" | "group"
	Name          string
	AgentID       string
	Engine        string
	WorkspaceName string
}

// HostBackend decouples Channel Bridge from Orchestrator internals so both remain cleanly testable.
type HostBackend interface {
	ListChannelThreads() []ThreadInfo
	FormatQuotasSummary() string
	HandleIncoming(ctx context.Context, raw []byte)
	GetLatestAssistantMessage(threadID string) (text string, ok bool)
	IsThreadUnreadSince(threadID string, sinceTs int64) bool
	HasPendingApproval(threadID string) bool
}

type pendingReply struct {
	target       OutboundTarget
	threadID     string
	agentName    string
	engine       string
	isGroup      bool
	voiceOrigin  bool
	buf          strings.Builder
	media        []outboundMediaItem
	startedAt    time.Time
	lastActiveAt time.Time
}

type pendingApproval struct {
	threadID  string
	requestID string
	command   string
	target    OutboundTarget
}

// Bridge routes inbound IM messages (WeChat ClawBot, Feishu, etc.) into the local
// MuseDesk Orchestrator and streams completed replies & approval prompts back to mobile IM.
type Bridge struct {
	mu                  sync.Mutex
	baseDir             string
	store               *ConfigStore
	cfg                 *ChannelsConfig
	backend             HostBackend
	adapters            map[ChannelKind]Adapter
	ctx                 context.Context
	cancel              context.CancelFunc
	pending             map[string]*pendingReply        // threadID -> active IM reply collector
	approvals           map[string]*pendingApproval     // chatKey -> pending approval prompt
	webURL              string                          // normalized web console URL for summary footers
	cachedDetails       map[string]detailsCacheEntry    // chatKey -> latest collapsed details (in-memory, bounded)
	cachedMedia         map[string]mediaPageCacheEntry  // chatKey -> latest outbound media list for "看图 N" (in-memory, TTL 30m)
	lastDetailThreadID  map[string]string               // chatKey -> threadID of cachedDetails entry
	lastPauseNotify     map[string]time.Time            // threadID:code -> last auto-pause push timestamp
	unreadTimers        map[string]*unreadFallbackEntry // threadID -> single armed unread fallback timer
	unreadLastNotify    map[string]time.Time            // threadID -> last proactive/fallback push timestamp
	unreadDelayOverride time.Duration                   // optional test-only override for fast deterministic tests
	stopped             bool
	voiceModes          map[string]string // chatKey -> "auto" | "always" | "off"
	voiceSynth          VoiceSynthesizer  // zero-cost local TTS synthesizer (injectable for tests)
	nowFn               func() time.Time  // injectable clock for deterministic cooldown tests
	onStatusPush        func(snapshot map[string]any)
}

func NewBridge(baseDir string, backend HostBackend, onStatusPush func(map[string]any)) *Bridge {
	store := NewConfigStore(baseDir)
	cfg, err := store.Load()
	if err != nil {
		cfg = &ChannelsConfig{ChatBindings: map[string]string{}}
	}
	return &Bridge{
		baseDir:            baseDir,
		store:              store,
		cfg:                cfg,
		backend:            backend,
		adapters:           map[ChannelKind]Adapter{},
		pending:            map[string]*pendingReply{},
		approvals:          map[string]*pendingApproval{},
		cachedDetails:      map[string]detailsCacheEntry{},
		cachedMedia:        map[string]mediaPageCacheEntry{},
		lastDetailThreadID: map[string]string{},
		lastPauseNotify:    map[string]time.Time{},
		unreadTimers:       map[string]*unreadFallbackEntry{},
		unreadLastNotify:   map[string]time.Time{},
		voiceModes:         map[string]string{},
		voiceSynth:         NewDefaultLocalTTSSynthesizer(),
		nowFn:              time.Now,
		onStatusPush:       onStatusPush,
	}
}

func (b *Bridge) Start(ctx context.Context) {
	b.mu.Lock()
	b.ctx, b.cancel = context.WithCancel(ctx)
	b.mu.Unlock()
	b.rebuildAdaptersLocked(true)
}

func (b *Bridge) Stop() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.stopped = true
	b.stopAllUnreadFallbackTimersLocked()
	for _, a := range b.adapters {
		a.Stop()
	}
	if b.cancel != nil {
		b.cancel()
	}
}

func (b *Bridge) rebuildAdaptersLocked(startNow bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, a := range b.adapters {
		a.Stop()
	}
	b.adapters = map[ChannelKind]Adapter{}

	wx := NewWeixinAdapter(b.cfg.Weixin, func(cursor string) {
		b.mu.Lock()
		b.cfg.Weixin.UpdatesCursor = cursor
		_ = b.store.Save(b.cfg)
		b.mu.Unlock()
	})
	fs := NewFeishuAdapter(b.cfg.Feishu)

	b.adapters[KindWeixin] = wx
	b.adapters[KindFeishu] = fs

	if startNow && b.ctx != nil {
		for _, a := range b.adapters {
			_ = a.Start(b.ctx, b.handleInbound)
		}
	}
}

func chatKey(kind ChannelKind, chatID string) string {
	return string(kind) + ":" + chatID
}
