package connector

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type Connector struct {
	cfg       *config.NodeConfig
	sendCh    chan []byte
	onMessage func([]byte)
	onConnect func()
	mu        sync.Mutex
	conn      *websocket.Conn
}

func New(cfg *config.NodeConfig, onConnect func(), onMessage func([]byte)) *Connector {
	return &Connector{
		cfg:       cfg,
		sendCh:    make(chan []byte, 256),
		onConnect: onConnect,
		onMessage: onMessage,
	}
}

func (c *Connector) SendEnvelope(env protocol.Envelope) {
	b, err := json.Marshal(env)
	if err != nil {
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

// Run maintains a resilient outbound WebSocket connection with exponential backoff.
func (c *Connector) Run(ctx context.Context) error {
	backoff := time.Second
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
			backoff = time.Second
		}
		log.Printf("relay disconnected (%v); reconnecting in %s...", err, backoff)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(backoff):
		}
		if backoff < 30*time.Second {
			backoff *= 2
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
	conn, resp, err := websocket.DefaultDialer.DialContext(ctx, target, hdr)
	if err != nil {
		if resp != nil {
			return fmt.Errorf("dial %s: HTTP %d (%w)", target, resp.StatusCode, err)
		}
		return err
	}
	log.Printf("connected to MuseDesk relay: %s", target)

	c.mu.Lock()
	c.conn = conn
	c.mu.Unlock()

	defer func() {
		_ = conn.Close()
		c.mu.Lock()
		if c.conn == conn {
			c.conn = nil
		}
		c.mu.Unlock()
	}()

	if c.onConnect != nil {
		go c.onConnect()
	}

	writeDone := make(chan error, 1)
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				writeDone <- ctx.Err()
				return
			case msg := <-c.sendCh:
				_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
				if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
					writeDone <- err
					return
				}
			case <-ticker.C:
				_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
				if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
					writeDone <- err
					return
				}
			}
		}
	}()

	conn.SetReadLimit(16 << 20) // 16 MiB max frame for pasted screenshots
	_ = conn.SetReadDeadline(time.Now().Add(45 * time.Second))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(45 * time.Second))
	})

	for {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			return err
		}
		conn.SetReadLimit(16 << 20) // 16 MiB max frame for pasted screenshots
	_ = conn.SetReadDeadline(time.Now().Add(45 * time.Second))
		if c.onMessage != nil {
			c.onMessage(msg)
		}
	}
}
