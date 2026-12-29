package connector

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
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

type dialHTTPError struct {
	target     string
	statusCode int
	err        error
}

func (e *dialHTTPError) Error() string {
	return fmt.Sprintf("dial %s: HTTP %d (%v)", e.target, e.statusCode, e.err)
}

func (e *dialHTTPError) Unwrap() error {
	return e.err
}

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

func envelopeSizeLimit(envType string) int {
	switch envType {
	case "fs.readFile.chunk", "fs.readFile.result", "fs.readImage.result":
		return maxMediaEnvelopeBytes
	default:
		return maxControlEnvelopeBytes
	}
}

func (c *Connector) drainSendQueue() int {
	drained := 0
	for {
		select {
		case <-c.sendCh:
			drained++
		default:
			return drained
		}
	}
}

func (c *Connector) SendEnvelope(env protocol.Envelope) {
	b, err := json.Marshal(env)
	if err != nil {
		return
	}
	limit := envelopeSizeLimit(env.Type)
	if len(b) > limit {
		log.Printf("connector blocked oversized %s envelope (%d bytes > %d limit)", env.Type, len(b), limit)
		if env.Type == "envelope.oversized" {
			return
		}
		hostID := env.HostID
		if hostID == "" && c.cfg != nil {
			hostID = c.cfg.HostID
		}
		errEnv := protocol.Envelope{
			V:        protocol.ProtocolVersion,
			ID:       fmt.Sprintf("oversized_%d", time.Now().UnixNano()),
			Type:     "envelope.oversized",
			HostID:   hostID,
			ThreadID: env.ThreadID,
			AgentID:  env.AgentID,
			TS:       time.Now().UnixMilli(),
			Body: map[string]any{
				"originalType": env.Type,
				"sizeBytes":    len(b),
				"limitBytes":   limit,
				"message":      fmt.Sprintf("envelope %s (%d bytes) exceeded limit (%d bytes) and was blocked to protect connection", env.Type, len(b), limit),
			},
		}
		if errBytes, merr := json.Marshal(errEnv); merr == nil {
			select {
			case c.sendCh <- errBytes:
			default:
				log.Printf("connector send buffer full, dropping envelope.oversized for %s", env.Type)
			}
		}
		return
	}
	select {
	case c.sendCh <- b:
	default:
		log.Printf("connector send buffer full, dropping %s", env.Type)
	}
}

func (c *Connector) wsURL() (string, error) {
	u, err := url.Parse(strings.TrimRight(c.cfg.ServerURL, "/"))
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "https":
		u.Scheme = "wss"
	case "http", "":
		u.Scheme = "ws"
	}
	u.Path = "/ws/host"
	q := u.Query()
	q.Set("hostId", c.cfg.HostID)
	u.RawQuery = q.Encode()
	return u.String(), nil
}

func (c *Connector) newDialer(useEnvProxy bool) *websocket.Dialer {
	handshakeTimeout := c.handshakeTimeout
	if handshakeTimeout <= 0 {
		handshakeTimeout = defaultHandshakeTimeout
	}
	netDialer := &net.Dialer{
		Timeout:   handshakeTimeout,
		KeepAlive: defaultTCPKeepAlive,
	}
	d := &websocket.Dialer{
		HandshakeTimeout: handshakeTimeout,
		NetDialContext:   netDialer.DialContext,
	}
	if useEnvProxy {
		pf := c.proxyFunc
		if pf == nil {
			pf = http.ProxyFromEnvironment
		}
		d.Proxy = pf
	}
	return d
}

func (c *Connector) dialRelay(ctx context.Context, target string, hdr http.Header) (*websocket.Conn, *http.Response, error) {
	u, parseErr := url.Parse(target)
	hasEnvProxy := false
	pf := c.proxyFunc
	if pf == nil {
		pf = http.ProxyFromEnvironment
	}
	if parseErr == nil {
		probeReq := &http.Request{URL: &url.URL{Scheme: "https", Host: u.Host}}
		if u.Scheme == "ws" {
			probeReq.URL.Scheme = "http"
		}
		if proxyURL, err := pf(probeReq); err == nil && proxyURL != nil {
			hasEnvProxy = true
		}
	}

	conn, resp, err := c.newDialer(true).DialContext(ctx, target, hdr)
	if err == nil || !hasEnvProxy || ctx.Err() != nil {
		return conn, resp, err
	}
	// If an HTTP proxy returned an auth/HTTP status response from the relay itself, do not mask it.
	if resp != nil && resp.StatusCode >= 400 && resp.StatusCode < 500 && resp.StatusCode != http.StatusProxyAuthRequired {
		return nil, resp, err
	}

	// Fallback to a direct dial (still honoring OS/TUN routing) when local proxy port stalls or drops.
	log.Printf("relay dial via env proxy failed (%v); retrying direct dial...", err)
	directConn, directResp, directErr := c.newDialer(false).DialContext(ctx, target, hdr)
	if directErr == nil {
		return directConn, directResp, nil
	}
	return nil, resp, err
}

func jitterDuration(d time.Duration) time.Duration {
	if d <= 0 {
		return d
	}
	// Apply ±20% jitter (multiplier in [0.8, 1.2)).
	factor := 0.8 + rand.Float64()*0.4
	out := time.Duration(float64(d) * factor)
	if out <= 0 {
		return time.Millisecond
	}
	return out
}

func isCloseMessageTooBig(err error) bool {
	if websocket.IsCloseError(err, websocket.CloseMessageTooBig) {
		return true
	}
	var ce *websocket.CloseError
	return errors.As(err, &ce) && ce.Code == websocket.CloseMessageTooBig
}

func isAuthDialError(err error) bool {
	var he *dialHTTPError
	return errors.As(err, &he) && (he.statusCode == http.StatusUnauthorized || he.statusCode == http.StatusForbidden)
}

// Run maintains a resilient outbound WebSocket connection with jittered exponential backoff.
func (c *Connector) Run(ctx context.Context) error {
	initBackoff := c.initialBackoff
	if initBackoff <= 0 {
		initBackoff = time.Second
	}
	maxBackoff := c.maxBackoff
	if maxBackoff <= 0 {
		maxBackoff = 30 * time.Second
	}
	authBackoff := c.authFailureBackoff
	if authBackoff <= 0 {
		authBackoff = defaultAuthFailureBackoff
	}
	rapidWindow := c.rapidKickWindow
	if rapidWindow <= 0 {
		rapidWindow = defaultRapidKickWindow
	}
	healthyWindow := c.healthyConnWindow
	if healthyWindow <= 0 {
		healthyWindow = defaultHealthyConnWindow
	}
	backoff := initBackoff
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
			if isCloseMessageTooBig(err) {
				rapidKickCount++
				c.notifyRapidKick("close_1009")
			} else if connectedDuration < rapidWindow {
				rapidKickCount++
				if rapidKickCount >= rapidKickThreshold {
					c.notifyRapidKick("rapid_disconnect")
				}
			} else if connectedDuration >= healthyWindow {
				rapidKickCount = 0
				backoff = initBackoff
			}
		}

		wait := backoff
		authFailure := isAuthDialError(err)
		if authFailure {
			wait = authBackoff
		}
		sleepFor := jitterDuration(wait)
		log.Printf("relay disconnected (%v); reconnecting in %s...", err, sleepFor)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(sleepFor):
		}
		if !authFailure && backoff < maxBackoff {
			backoff *= 2
			if backoff > maxBackoff {
				backoff = maxBackoff
			}
		}
	}
}

func (c *Connector) connectOnce(ctx context.Context) error {
	_, _, err := c.connectOnceTracked(ctx)
	return err
}

func (c *Connector) connectOnceTracked(ctx context.Context) (bool, time.Duration, error) {
	target, err := c.wsURL()
	if err != nil {
		return false, 0, err
	}
	hdr := http.Header{
		"Authorization": []string{"Bearer " + c.cfg.DeviceToken},
	}
	conn, resp, err := c.dialRelay(ctx, target, hdr)
	if err != nil {
		if resp != nil {
			return false, 0, &dialHTTPError{target: target, statusCode: resp.StatusCode, err: err}
		}
		return false, 0, err
	}
	connectedAt := time.Now()
	log.Printf("connected to MuseDesk relay: %s", target)

	pingInterval := c.pingInterval
	if pingInterval <= 0 {
		pingInterval = defaultPingInterval
	}
	pongWait := c.pongWait
	if pongWait <= 0 {
		pongWait = defaultPongWait
	}
	writeWait := c.writeWait
	if writeWait <= 0 {
		writeWait = defaultWriteWait
	}

	c.mu.Lock()
	c.conn = conn
	c.mu.Unlock()

	if drained := c.drainSendQueue(); drained > 0 {
		log.Printf("connector drained %d stale queued envelope(s) on fresh connection", drained)
	}

	connDone := make(chan struct{})
	writerDone := make(chan struct{})
	writeErrCh := make(chan error, 1)
	var readDeadlineMu sync.Mutex
	var writeDrainDeadline time.Time

	extendReadDeadline := func() error {
		readDeadlineMu.Lock()
		defer readDeadlineMu.Unlock()
		if !writeDrainDeadline.IsZero() {
			return conn.SetReadDeadline(writeDrainDeadline)
		}
		return conn.SetReadDeadline(time.Now().Add(pongWait))
	}
	armWriteFailureDrain := func() {
		readDeadlineMu.Lock()
		defer readDeadlineMu.Unlock()
		if writeDrainDeadline.IsZero() {
			writeDrainDeadline = time.Now().Add(200 * time.Millisecond)
		}
		_ = conn.SetReadDeadline(writeDrainDeadline)
	}

	defer func() {
		close(connDone)
		_ = conn.Close()
		<-writerDone
		c.mu.Lock()
		if c.conn == conn {
			c.conn = nil
		}
		c.mu.Unlock()
	}()

	if c.onConnect != nil {
		go c.onConnect()
	}

	go func() {
		defer close(writerDone)
		c.runWriterLoop(ctx, conn, connDone, writeErrCh, armWriteFailureDrain, pingInterval, writeWait)
	}()

	conn.SetReadLimit(maxReadMessageSize)
	_ = extendReadDeadline()
	conn.SetPongHandler(func(string) error {
		return extendReadDeadline()
	})

	for {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			dur := time.Since(connectedAt)
			if isCloseMessageTooBig(err) {
				return true, dur, err
			}
			select {
			case werr := <-writeErrCh:
				return true, dur, werr
			default:
				return true, dur, err
			}
		}
		if c.onMessage != nil {
			c.onMessage(msg)
		}
		readDeadlineMu.Lock()
		drainAt := writeDrainDeadline
		readDeadlineMu.Unlock()
		if !drainAt.IsZero() && !time.Now().Before(drainAt) {
			dur := time.Since(connectedAt)
			select {
			case werr := <-writeErrCh:
				return true, dur, werr
			default:
				return true, dur, errors.New("writer failed during drain")
			}
		}
		_ = extendReadDeadline()
	}
}

func (c *Connector) runWriterLoop(
	ctx context.Context,
	conn *websocket.Conn,
	connDone <-chan struct{},
	writeErrCh chan<- error,
	armWriteFailureDrain func(),
	pingInterval time.Duration,
	writeWait time.Duration,
) {
	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()
	failWrite := func(werr error) {
		select {
		case writeErrCh <- werr:
		default:
		}
		// Give the reader loop a brief bounded window to drain any peer Close control frame
		// (e.g. RFC 6455 1009 CloseMessageTooBig) already in the TCP receive buffer instead
		// of aborting ReadMessage immediately with "use of closed network connection".
		armWriteFailureDrain()
	}
	for {
		select {
		case <-ctx.Done():
			_ = conn.Close()
			return
		case <-connDone:
			return
		default:
		}
		select {
		case <-ctx.Done():
			_ = conn.Close()
			return
		case <-connDone:
			return
		case msg := <-c.sendCh:
			_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				failWrite(err)
				return
			}
		case <-ticker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				failWrite(err)
				return
			}
		}
	}
}
