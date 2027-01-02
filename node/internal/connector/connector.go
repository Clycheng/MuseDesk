package connector

import (
	"context"
	"log"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/node/internal/config"
)

const (
	defaultPingInterval       = 20 * time.Second
	defaultPongWait           = 60 * time.Second
	defaultWriteWait          = 30 * time.Second
	defaultHandshakeTimeout   = 20 * time.Second
	defaultTCPKeepAlive       = 15 * time.Second
	defaultAuthFailureBackoff = 60 * time.Second
	defaultRapidKickWindow    = 5 * time.Second
	defaultHealthyConnWindow  = 10 * time.Second
	rapidKickThreshold        = 2
	sendBufferSize            = 512
	maxReadMessageSize        = 16 << 20 // 16 MiB max frame for pasted screenshots
	maxControlEnvelopeBytes   = 12 << 20 // 12 MiB cap for control/sync envelopes (below 16 MiB relay limit)
	maxMediaEnvelopeBytes     = 15 << 20 // 15 MiB cap for chunked file/image envelopes (below 16 MiB relay limit)
)

type Connector struct {
	cfg                *config.NodeConfig
	sendCh             chan []byte
	onMessage          func([]byte)
	onConnect          func()
	onRapidKick        func(reason string)
	mu                 sync.Mutex
	conn               *websocket.Conn
	pingInterval       time.Duration
	pongWait           time.Duration
	writeWait          time.Duration
	handshakeTimeout   time.Duration
	initialBackoff     time.Duration
	maxBackoff         time.Duration
	authFailureBackoff time.Duration
	rapidKickWindow    time.Duration
	healthyConnWindow  time.Duration
	proxyFunc          func(*http.Request) (*url.URL, error)
}

func New(cfg *config.NodeConfig, onConnect func(), onMessage func([]byte)) *Connector {
	return &Connector{
		cfg:                cfg,
		sendCh:             make(chan []byte, sendBufferSize),
		onConnect:          onConnect,
		onMessage:          onMessage,
		pingInterval:       defaultPingInterval,
		pongWait:           defaultPongWait,
		writeWait:          defaultWriteWait,
		handshakeTimeout:   defaultHandshakeTimeout,
		initialBackoff:     time.Second,
		maxBackoff:         30 * time.Second,
		authFailureBackoff: defaultAuthFailureBackoff,
		rapidKickWindow:    defaultRapidKickWindow,
		healthyConnWindow:  defaultHealthyConnWindow,
		proxyFunc:          http.ProxyFromEnvironment,
	}
}

// SetOnRapidKick registers an optional callback invoked when the relay kicks
// this connection with WS 1009 (CloseMessageTooBig) or disconnects rapidly
// twice in a row, allowing the orchestrator to drop into emergency light sync.
func (c *Connector) SetOnRapidKick(fn func(reason string)) {
	c.mu.Lock()
	c.onRapidKick = fn
	c.mu.Unlock()
}

func (c *Connector) notifyRapidKick(reason string) {
	c.mu.Lock()
	fn := c.onRapidKick
	c.mu.Unlock()
	if fn != nil {
		fn(reason)
	}
}

type runTimings struct {
	initBackoff   time.Duration
	maxBackoff    time.Duration
	authBackoff   time.Duration
	rapidWindow   time.Duration
	healthyWindow time.Duration
}

func (c *Connector) resolveRunTimings() runTimings {
	t := runTimings{
		initBackoff:   c.initialBackoff,
		maxBackoff:    c.maxBackoff,
		authBackoff:   c.authFailureBackoff,
		rapidWindow:   c.rapidKickWindow,
		healthyWindow: c.healthyConnWindow,
	}
	if t.initBackoff <= 0 {
		t.initBackoff = time.Second
	}
	if t.maxBackoff <= 0 {
		t.maxBackoff = 30 * time.Second
	}
	if t.authBackoff <= 0 {
		t.authBackoff = defaultAuthFailureBackoff
	}
	if t.rapidWindow <= 0 {
		t.rapidWindow = defaultRapidKickWindow
	}
	if t.healthyWindow <= 0 {
		t.healthyWindow = defaultHealthyConnWindow
	}
	return t
}

// Run maintains a resilient outbound WebSocket connection with jittered exponential backoff.
func (c *Connector) Run(ctx context.Context) error {
	t := c.resolveRunTimings()
	backoff := t.initBackoff
	rapidKickCount := 0
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		connected, connectedDuration, err := c.connectOnceTracked(ctx)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if connected {
			switch {
			case isCloseMessageTooBig(err):
				rapidKickCount++
				c.notifyRapidKick("close_1009")
			case connectedDuration < t.rapidWindow:
				rapidKickCount++
				if rapidKickCount >= rapidKickThreshold {
					c.notifyRapidKick("rapid_disconnect")
				}
			case connectedDuration >= t.healthyWindow:
				rapidKickCount = 0
				backoff = t.initBackoff
			}
		}

		wait := backoff
		authFailure := isAuthDialError(err)
		if authFailure {
			wait = t.authBackoff
		}
		sleepFor := jitterDuration(wait)
		log.Printf("relay disconnected (%v); reconnecting in %s...", err, sleepFor)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(sleepFor):
		}
		if !authFailure && backoff < t.maxBackoff {
			backoff = min(backoff*2, t.maxBackoff)
		}
	}
}

func (c *Connector) connectOnce(ctx context.Context) error {
	_, _, err := c.connectOnceTracked(ctx)
	return err
}
