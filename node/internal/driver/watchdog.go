package driver

import (
	"context"
	"io"
	"sync"
	"sync/atomic"
	"time"
)

const (
	// DefaultTurnIdleTimeout kills a hung turn when the model produces neither output nor
	// tool activity for 180 seconds.
	DefaultTurnIdleTimeout = 180 * time.Second
	// DefaultTurnToolIdleTimeout allows longer silence (480s) while at least one tool call
	// is actively running; stdout/stderr output keeps resetting the heartbeat.
	DefaultTurnToolIdleTimeout = 480 * time.Second
	// DefaultTurnHardTimeout is the absolute upper bound for a single turn regardless of heartbeats.
	DefaultTurnHardTimeout = 25 * time.Minute
)

const (
	WatchdogReasonIdle     = "idle_timeout"
	WatchdogReasonToolIdle = "tool_idle_timeout"
	WatchdogReasonHardCap  = "hard_turn_timeout"
)

// TurnWatchdogConfig configures dual-tier idle timeouts and hard ceiling for a driver turn.
type TurnWatchdogConfig struct {
	IdleTimeout     time.Duration
	ToolIdleTimeout time.Duration
	HardTurnTimeout time.Duration
	TickInterval    time.Duration
}

// DefaultTurnWatchdogConfig returns the production dual-tier watchdog thresholds.
func DefaultTurnWatchdogConfig() TurnWatchdogConfig {
	return TurnWatchdogConfig{
		IdleTimeout:     DefaultTurnIdleTimeout,
		ToolIdleTimeout: DefaultTurnToolIdleTimeout,
		HardTurnTimeout: DefaultTurnHardTimeout,
	}
}

func normalizeWatchdogConfig(cfg TurnWatchdogConfig) TurnWatchdogConfig {
	if cfg.IdleTimeout <= 0 {
		cfg.IdleTimeout = DefaultTurnIdleTimeout
	}
	if cfg.ToolIdleTimeout <= 0 {
		cfg.ToolIdleTimeout = DefaultTurnToolIdleTimeout
	}
	if cfg.ToolIdleTimeout < cfg.IdleTimeout {
		cfg.ToolIdleTimeout = cfg.IdleTimeout
	}
	if cfg.HardTurnTimeout <= 0 {
		cfg.HardTurnTimeout = DefaultTurnHardTimeout
	}
	if cfg.TickInterval <= 0 {
		tick := cfg.IdleTimeout / 4
		if tick <= 0 {
			tick = 5 * time.Millisecond
		}
		if tick > time.Second {
			tick = time.Second
		}
		cfg.TickInterval = tick
	}
	return cfg
}

// TurnWatchdog monitors a single in-flight model turn using a dual-tier heartbeat:
//   - IdleTimeout (180s) when no tool call is running;
//   - ToolIdleTimeout (480s) while active tool calls are in flight (reset on stdout/stderr beats);
//   - HardTurnTimeout (25m) absolute ceiling.
type TurnWatchdog struct {
	cfg          TurnWatchdogConfig
	cancel       context.CancelFunc
	lastActivity atomic.Int64
	activeTools  atomic.Int32
	hardDeadline time.Time
	reason       atomic.Value // string
	stopCh       chan struct{}
	stopOnce     sync.Once
	doneCh       chan struct{}
}

// NewTurnWatchdog starts a background watcher tied to parent. When a timeout trips,
// onTimeout (if non-nil) is invoked once and the returned derived context is canceled.
func NewTurnWatchdog(parent context.Context, cfg TurnWatchdogConfig, onTimeout func(reason string)) (*TurnWatchdog, context.Context) {
	if parent == nil {
		parent = context.Background()
	}
	norm := normalizeWatchdogConfig(cfg)
	ctx, cancel := context.WithCancel(parent)
	now := time.Now()
	w := &TurnWatchdog{
		cfg:          norm,
		cancel:       cancel,
		hardDeadline: now.Add(norm.HardTurnTimeout),
		stopCh:       make(chan struct{}),
		doneCh:       make(chan struct{}),
	}
	w.lastActivity.Store(now.UnixNano())
	go w.loop(ctx, onTimeout)
	return w, ctx
}

func (w *TurnWatchdog) loop(ctx context.Context, onTimeout func(reason string)) {
	defer close(w.doneCh)
	ticker := time.NewTicker(w.cfg.TickInterval)
	defer ticker.Stop()
	for {
		select {
		case <-w.stopCh:
			return
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			if reason := w.checkExpiry(now); reason != "" {
				w.reason.Store(reason)
				w.cancel()
				if onTimeout != nil {
					onTimeout(reason)
				}
				return
			}
		}
	}
}

func (w *TurnWatchdog) checkExpiry(now time.Time) string {
	if !now.Before(w.hardDeadline) {
		return WatchdogReasonHardCap
	}
	last := time.Unix(0, w.lastActivity.Load())
	idle := now.Sub(last)
	if w.activeTools.Load() > 0 {
		if idle >= w.cfg.ToolIdleTimeout {
			return WatchdogReasonToolIdle
		}
		return ""
	}
	if idle >= w.cfg.IdleTimeout {
		return WatchdogReasonIdle
	}
	return ""
}

// Beat records fresh stdout/stderr/model/tool activity, resetting the idle timer.
func (w *TurnWatchdog) Beat() {
	if w == nil {
		return
	}
	w.lastActivity.Store(time.Now().UnixNano())
}

// ToolStarted increments the active tool count and beats the watchdog so ToolIdleTimeout applies.
func (w *TurnWatchdog) ToolStarted() {
	if w == nil {
		return
	}
	w.activeTools.Add(1)
	w.Beat()
}

// ToolCompleted decrements the active tool count (clamped >= 0) and beats the watchdog.
func (w *TurnWatchdog) ToolCompleted() {
	if w == nil {
		return
	}
	for {
		cur := w.activeTools.Load()
		if cur <= 0 {
			break
		}
		if w.activeTools.CompareAndSwap(cur, cur-1) {
			break
		}
	}
	w.Beat()
}

// Reason returns the timeout reason if the watchdog tripped, or "" otherwise.
func (w *TurnWatchdog) Reason() string {
	if w == nil {
		return ""
	}
	if v, ok := w.reason.Load().(string); ok {
		return v
	}
	return ""
}

// Stop shuts down the watchdog goroutine and cancels its derived context.
func (w *TurnWatchdog) Stop() {
	if w == nil {
		return
	}
	w.stopOnce.Do(func() {
		close(w.stopCh)
		w.cancel()
	})
	<-w.doneCh
}

// heartbeatWriter wraps an io.Writer (e.g. subprocess stderr buffer) and triggers onBeat
// whenever non-empty bytes are written, keeping ToolIdleTimeout alive during long commands.
type heartbeatWriter struct {
	dst    io.Writer
	onBeat func()
}

func (h *heartbeatWriter) Write(p []byte) (int, error) {
	if len(p) > 0 && h.onBeat != nil {
		h.onBeat()
	}
	if h.dst == nil {
		return len(p), nil
	}
	return h.dst.Write(p)
}

func watchdogTimeoutMessage(reason string) string {
	switch reason {
	case WatchdogReasonToolIdle:
		return "工具执行长时间无任何输出（超过工具心跳超时），已自动中止并释放会话锁。"
	case WatchdogReasonHardCap:
		return "单回合执行已达硬超时上限，已自动中止并释放会话锁。"
	default:
		return "模型长时间无响应（超过空闲心跳超时），已自动中止并释放会话锁。"
	}
}

func resolveWatchdogConfig(opt *TurnWatchdogConfig) TurnWatchdogConfig {
	if opt != nil {
		return normalizeWatchdogConfig(*opt)
	}
	return DefaultTurnWatchdogConfig()
}

// heartbeatReader wraps an io.Reader and calls onBeat on every non-empty Read.
type heartbeatReader struct {
	src    io.Reader
	onBeat func()
}

func (h *heartbeatReader) Read(p []byte) (int, error) {
	n, err := h.src.Read(p)
	if n > 0 && h.onBeat != nil {
		h.onBeat()
	}
	return n, err
}

// sessionWatchdogSlot manages the single active TurnWatchdog for a stateful EngineSession.
type sessionWatchdogSlot struct {
	mu  sync.Mutex
	cur *TurnWatchdog
}

func (s *sessionWatchdogSlot) Start(parent context.Context, cfg TurnWatchdogConfig, onTimeout func(reason string)) (*TurnWatchdog, context.Context) {
	w, ctx := NewTurnWatchdog(parent, cfg, onTimeout)
	s.mu.Lock()
	prev := s.cur
	s.cur = w
	s.mu.Unlock()
	if prev != nil {
		prev.Stop()
	}
	return w, ctx
}

func (s *sessionWatchdogSlot) Stop(target *TurnWatchdog) {
	s.mu.Lock()
	if target == nil {
		target = s.cur
		s.cur = nil
	} else if s.cur == target {
		s.cur = nil
	}
	s.mu.Unlock()
	if target != nil {
		target.Stop()
	}
}

func (s *sessionWatchdogSlot) Beat() {
	s.mu.Lock()
	w := s.cur
	s.mu.Unlock()
	if w != nil {
		w.Beat()
	}
}

func (s *sessionWatchdogSlot) ToolStarted() {
	s.mu.Lock()
	w := s.cur
	s.mu.Unlock()
	if w != nil {
		w.ToolStarted()
	}
}

func (s *sessionWatchdogSlot) ToolCompleted() {
	s.mu.Lock()
	w := s.cur
	s.mu.Unlock()
	if w != nil {
		w.ToolCompleted()
	}
}

