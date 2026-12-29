package connector

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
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
	defaultPingInterval     = 20 * time.Second
	defaultPongWait         = 60 * time.Second
	defaultWriteWait        = 30 * time.Second
	defaultHandshakeTimeout = 20 * time.Second
	defaultTCPKeepAlive     = 15 * time.Second
	sendBufferSize          = 512
	maxReadMessageSize      = 16 << 20 // 16 MiB max frame for pasted screenshots
)

type Connector struct {
	cfg              *config.NodeConfig
	sendCh           chan []byte
	onMessage        func([]byte)
	onConnect        func()
	mu               sync.Mutex
	conn             *websocket.Conn
	pingInterval     time.Duration
	pongWait         time.Duration
	writeWait        time.Duration
	handshakeTimeout time.Duration
	initialBackoff   time.Duration
	maxBackoff       time.Duration
	proxyFunc        func(*http.Request) (*url.URL, error)
}

func New(cfg *config.NodeConfig, onConnect func(), onMessage func([]byte)) *Connector {
	return &Connector{
		cfg:              cfg,
		sendCh:           make(chan []byte, sendBufferSize),
		onConnect:        onConnect,
		onMessage:        onMessage,
		pingInterval:     defaultPingInterval,
		pongWait:         defaultPongWait,
		writeWait:        defaultWriteWait,
		handshakeTimeout: defaultHandshakeTimeout,
		initialBackoff:   time.Second,
		maxBackoff:       30 * time.Second,
		proxyFunc:        http.ProxyFromEnvironment,
	}
}

func (c *Connector) SendEnvelope(env protocol.Envelope) {
	b, err := json.Marshal(env)
	if err != nil {
		return
	}
	if len(b) > maxReadMessageSize {
		log.Printf("connector dropping oversized %s envelope (%d bytes > %d limit)", env.Type, len(b), maxReadMessageSize)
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

// Run maintains a resilient outbound WebSocket connection with exponential backoff.
func (c *Connector) Run(ctx context.Context) error {
	initBackoff := c.initialBackoff
	if initBackoff <= 0 {
		initBackoff = time.Second
	}
	maxBackoff := c.maxBackoff
	if maxBackoff <= 0 {
		maxBackoff = 30 * time.Second
	}
	backoff := initBackoff
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		started := time.Now()
		err := c.connectOnce(ctx)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if time.Since(started) > 10*time.Second {
			backoff = initBackoff
		}
		log.Printf("relay disconnected (%v); reconnecting in %s...", err, backoff)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(backoff):
		}
		if backoff < maxBackoff {
			backoff *= 2
			if backoff > maxBackoff {
				backoff = maxBackoff
			}
		}
	}
}

func (c *Connector) connectOnce(ctx context.Context) error {
	target, err := c.wsURL()
	if err != nil {
		return err
	}
	hdr := http.Header{
		"Authorization": []string{"Bearer " + c.cfg.DeviceToken},
	}
	conn, resp, err := c.dialRelay(ctx, target, hdr)
	if err != nil {
		if resp != nil {
			return fmt.Errorf("dial %s: HTTP %d (%w)", target, resp.StatusCode, err)
		}
		return err
	}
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

	connDone := make(chan struct{})
	writerDone := make(chan struct{})
	writeErrCh := make(chan error, 1)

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
		ticker := time.NewTicker(pingInterval)
		defer ticker.Stop()
		failWrite := func(werr error) {
			select {
			case writeErrCh <- werr:
			default:
			}
			// Wake up ReadMessage immediately so we reconnect instead of hanging until pongWait.
			_ = conn.Close()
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
	}()

	conn.SetReadLimit(maxReadMessageSize)
	_ = conn.SetReadDeadline(time.Now().Add(pongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(pongWait))
	})

	for {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			select {
			case werr := <-writeErrCh:
				return werr
			default:
				return err
			}
		}
		_ = conn.SetReadDeadline(time.Now().Add(pongWait))
		if c.onMessage != nil {
			c.onMessage(msg)
		}
	}
}
