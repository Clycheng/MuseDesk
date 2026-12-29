package connector

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestConnector_ReconnectDoesNotLeakWriterOrDropMessages(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}

	var connNum atomic.Int32
	var receivedMu sync.Mutex
	received := map[string]bool{}
	thirdConnReady := make(chan struct{})
	allReceived := make(chan struct{})
	const totalAfterReconnect = 20

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		n := connNum.Add(1)
		if n <= 2 {
			// Force immediate drops to verify previous writer goroutines exit cleanly.
			_ = ws.Close()
			return
		}
		defer ws.Close()
		select {
		case <-thirdConnReady:
		default:
			close(thirdConnReady)
		}
		for {
			_, raw, err := ws.ReadMessage()
			if err != nil {
				return
			}
			var env protocol.Envelope
			if json.Unmarshal(raw, &env) == nil && env.ID != "" {
				receivedMu.Lock()
				received[env.ID] = true
				done := len(received) == totalAfterReconnect
				receivedMu.Unlock()
				if done {
					select {
					case <-allReceived:
					default:
						close(allReceived)
					}
				}
			}
		}
	}))
	defer srv.Close()

	c := New(&config.NodeConfig{
		ServerURL:   srv.URL,
		HostID:      "hst_test",
		DeviceToken: "tok_test",
	}, nil, nil)
	c.initialBackoff = 15 * time.Millisecond
	c.maxBackoff = 30 * time.Millisecond
	c.pingInterval = 500 * time.Millisecond
	c.pongWait = 2 * time.Second
	c.writeWait = time.Second

	ctx, cancel := context.WithCancel(context.Background())
	runDone := make(chan error, 1)
	go func() {
		runDone <- c.Run(ctx)
	}()

	select {
	case <-thirdConnReady:
	case <-time.After(3 * time.Second):
		cancel()
		t.Fatal("timed out waiting for third reconnect")
	}

	// Send 20 messages after two prior drops; if any old writer leaked, it would steal from sendCh.
	for i := 0; i < totalAfterReconnect; i++ {
		c.SendEnvelope(protocol.Envelope{
			V:    1,
			ID:   fmt.Sprintf("msg-%d", i),
			Type: "test.msg",
			TS:   time.Now().UnixMilli(),
		})
	}

	select {
	case <-allReceived:
	case <-time.After(3 * time.Second):
		cancel()
		receivedMu.Lock()
		got := len(received)
		receivedMu.Unlock()
		t.Fatalf("expected all %d messages delivered after reconnect, got %d", totalAfterReconnect, got)
	}

	cancel()
	select {
	case <-runDone:
	case <-time.After(2 * time.Second):
		t.Fatal("Run did not exit cleanly after context cancel")
	}
}

func TestConnector_WriteFailureTriggersImmediateDisconnect(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer ws.Close()
		// Intentionally never close from server side while refusing reads.
		<-r.Context().Done()
	}))
	defer srv.Close()

	c := New(&config.NodeConfig{
		ServerURL:   srv.URL,
		HostID:      "hst_write_fail",
		DeviceToken: "tok_test",
	}, nil, nil)
	// Tiny writeWait vs long pongWait: if writer did not close conn on write error,
	// connectOnce would hang for pongWait (10s) instead of returning immediately.
	c.pingInterval = 25 * time.Millisecond
	c.writeWait = time.Nanosecond
	c.pongWait = 10 * time.Second

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	started := time.Now()
	err := c.connectOnce(ctx)
	elapsed := time.Since(started)
	if err == nil {
		t.Fatal("expected write timeout error, got nil")
	}
	if elapsed > 2*time.Second {
		t.Fatalf("expected immediate disconnect on write error, took %s (hung waiting for pongWait)", elapsed)
	}
}

func TestConnector_DirectFallbackWhenProxyUnreachable(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	connected := make(chan struct{})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer ws.Close()
		select {
		case <-connected:
		default:
			close(connected)
		}
		for {
			if _, _, err := ws.ReadMessage(); err != nil {
				return
			}
		}
	}))
	defer srv.Close()

	// Allocate an unused local TCP port to simulate a dead HTTP proxy.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to bind temp listener: %v", err)
	}
	deadProxyAddr := ln.Addr().String()
	_ = ln.Close()

	deadProxyURL, err := url.Parse("http://" + deadProxyAddr)
	if err != nil {
		t.Fatalf("parse proxy url: %v", err)
	}
	var proxyCalled atomic.Bool

	c := New(&config.NodeConfig{
		ServerURL:   srv.URL,
		HostID:      "hst_fallback",
		DeviceToken: "tok_test",
	}, nil, nil)
	c.handshakeTimeout = 500 * time.Millisecond
	c.proxyFunc = func(*http.Request) (*url.URL, error) {
		proxyCalled.Store(true)
		return deadProxyURL, nil
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- c.connectOnce(ctx)
	}()

	select {
	case <-connected:
	case err := <-done:
		t.Fatalf("expected direct fallback to succeed, got early exit: %v", err)
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for direct fallback connection")
	}
	if !proxyCalled.Load() {
		t.Fatal("expected proxyFunc to be invoked before direct fallback")
	}

	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("connectOnce did not return after cancel")
	}
}

func TestConnector_DropsOversizedEnvelope(t *testing.T) {
	c := New(&config.NodeConfig{
		ServerURL:   "https://example.invalid",
		HostID:      "hst_oversized",
		DeviceToken: "tok_test",
	}, nil, nil)

	c.SendEnvelope(protocol.Envelope{
		V:    1,
		Type: "host.state",
		Body: map[string]any{
			"blob": strings.Repeat("a", maxReadMessageSize+1024),
		},
	})
	if got := len(c.sendCh); got != 0 {
		t.Fatalf("expected oversized envelope to be dropped, sendCh len=%d", got)
	}

	c.SendEnvelope(protocol.Envelope{
		V:    1,
		Type: "host.state",
		Body: map[string]any{"ok": true},
	})
	if got := len(c.sendCh); got != 1 {
		t.Fatalf("expected normal envelope to be enqueued, sendCh len=%d", got)
	}
}
