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
		defer func() { _ = ws.Close() }()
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

	var onConnCount atomic.Int32
	thirdClientReady := make(chan struct{})
	c := New(&config.NodeConfig{
		ServerURL:   srv.URL,
		HostID:      "hst_test",
		DeviceToken: "tok_test",
	}, func() {
		if onConnCount.Add(1) == 3 {
			select {
			case <-thirdClientReady:
			default:
				close(thirdClientReady)
			}
		}
	}, nil)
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
	select {
	case <-thirdClientReady:
	case <-time.After(3 * time.Second):
		cancel()
		t.Fatal("timed out waiting for client onConnect on third reconnect")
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
		defer func() { _ = ws.Close() }()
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
		defer func() { _ = ws.Close() }()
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

	// Control envelope exceeding 12 MiB must NOT enqueue original frame; instead
	// it enqueues a tiny <1 KB structured envelope.oversized diagnostic frame.
	c.SendEnvelope(protocol.Envelope{
		V:    1,
		Type: "host.state",
		Body: map[string]any{
			"blob": strings.Repeat("a", maxControlEnvelopeBytes+1024),
		},
	})
	if got := len(c.sendCh); got != 1 {
		t.Fatalf("expected 1 envelope.oversized frame in sendCh, got %d", got)
	}
	raw := <-c.sendCh
	if len(raw) >= 1024 {
		t.Fatalf("expected envelope.oversized frame < 1 KiB, got %d bytes", len(raw))
	}
	var errEnv protocol.Envelope
	if err := json.Unmarshal(raw, &errEnv); err != nil {
		t.Fatalf("unmarshal envelope.oversized: %v", err)
	}
	if errEnv.Type != "envelope.oversized" {
		t.Fatalf("expected type envelope.oversized, got %q", errEnv.Type)
	}
	if orig, _ := errEnv.Body["originalType"].(string); orig != "host.state" {
		t.Fatalf("expected originalType=host.state, got %q", orig)
	}
	if lim, _ := errEnv.Body["limitBytes"].(float64); int(lim) != maxControlEnvelopeBytes {
		t.Fatalf("expected limitBytes=%d, got %v", maxControlEnvelopeBytes, errEnv.Body["limitBytes"])
	}

	// Media envelope between 12 MiB and 15 MiB is allowed.
	c.SendEnvelope(protocol.Envelope{
		V:    1,
		Type: "fs.readImage.result",
		Body: map[string]any{
			"data": strings.Repeat("b", maxControlEnvelopeBytes+256<<10),
		},
	})
	if got := len(c.sendCh); got != 1 {
		t.Fatalf("expected 12.25 MiB media envelope to pass, sendCh len=%d", got)
	}
	<-c.sendCh

	// Media envelope above 15 MiB is blocked with limitBytes == maxMediaEnvelopeBytes.
	c.SendEnvelope(protocol.Envelope{
		V:    1,
		Type: "fs.readFile.chunk",
		Body: map[string]any{
			"data": strings.Repeat("c", maxMediaEnvelopeBytes+1024),
		},
	})
	if got := len(c.sendCh); got != 1 {
		t.Fatalf("expected envelope.oversized for oversized media chunk, sendCh len=%d", got)
	}
	rawMediaErr := <-c.sendCh
	var mediaErrEnv protocol.Envelope
	if err := json.Unmarshal(rawMediaErr, &mediaErrEnv); err != nil {
		t.Fatalf("unmarshal media envelope.oversized: %v", err)
	}
	if mediaErrEnv.Type != "envelope.oversized" {
		t.Fatalf("expected type envelope.oversized, got %q", mediaErrEnv.Type)
	}
	if lim, _ := mediaErrEnv.Body["limitBytes"].(float64); int(lim) != maxMediaEnvelopeBytes {
		t.Fatalf("expected limitBytes=%d, got %v", maxMediaEnvelopeBytes, mediaErrEnv.Body["limitBytes"])
	}

	// Oversized envelope.oversized itself must NEVER recurse.
	c.SendEnvelope(protocol.Envelope{
		V:    1,
		Type: "envelope.oversized",
		Body: map[string]any{
			"blob": strings.Repeat("d", maxControlEnvelopeBytes+1024),
		},
	})
	if got := len(c.sendCh); got != 0 {
		t.Fatalf("expected oversized envelope.oversized not to recurse, sendCh len=%d", got)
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

func TestConnector_DrainsStaleSendQueueOnFreshConnect(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	received := make(chan string, 16)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer func() { _ = ws.Close() }()
		for {
			_, raw, err := ws.ReadMessage()
			if err != nil {
				return
			}
			var env protocol.Envelope
			if json.Unmarshal(raw, &env) == nil {
				received <- env.ID
			}
		}
	}))
	defer srv.Close()

	connected := make(chan struct{})
	var c *Connector
	c = New(&config.NodeConfig{
		ServerURL:   srv.URL,
		HostID:      "hst_drain",
		DeviceToken: "tok_test",
	}, func() {
		c.SendEnvelope(protocol.Envelope{V: 1, ID: "fresh-1", Type: "host.state"})
		close(connected)
	}, nil)

	// Queue stale messages BEFORE establishing connection.
	for i := 0; i < 5; i++ {
		c.SendEnvelope(protocol.Envelope{V: 1, ID: fmt.Sprintf("stale-%d", i), Type: "host.state"})
	}
	if len(c.sendCh) != 5 {
		t.Fatalf("expected 5 stale messages pre-queued, got %d", len(c.sendCh))
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- c.connectOnce(ctx)
	}()

	select {
	case <-connected:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for connect")
	}

	select {
	case id := <-received:
		if id != "fresh-1" {
			t.Fatalf("expected first received message to be fresh-1 (stale drained), got %q", id)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for fresh-1")
	}

	cancel()
	if err := <-done; err != nil {
		t.Logf("connectOnce exited after cancel: %v", err)
	}
}

func TestConnector_AuthFailureClampsBackoff(t *testing.T) {
	for _, status := range []int{http.StatusUnauthorized, http.StatusForbidden} {
		t.Run(fmt.Sprintf("HTTP_%d", status), func(t *testing.T) {
			var attempts atomic.Int32
			attemptTimes := make(chan time.Time, 4)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				attempts.Add(1)
				select {
				case attemptTimes <- time.Now():
				default:
				}
				w.WriteHeader(status)
			}))
			defer srv.Close()

			c := New(&config.NodeConfig{
				ServerURL:   srv.URL,
				HostID:      "hst_auth",
				DeviceToken: "revoked",
			}, nil, nil)
			c.initialBackoff = 5 * time.Millisecond
			c.maxBackoff = 10 * time.Millisecond
			c.authFailureBackoff = 120 * time.Millisecond

			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			go func() {
				_ = c.Run(ctx)
			}()

			var t1, t2 time.Time
			select {
			case t1 = <-attemptTimes:
			case <-time.After(2 * time.Second):
				t.Fatal("timed out waiting for first dial attempt")
			}
			select {
			case t2 = <-attemptTimes:
			case <-time.After(2 * time.Second):
				t.Fatal("timed out waiting for second dial attempt")
			}
			cancel()

			gap := t2.Sub(t1)
			// With ±20% jitter around 120ms, gap should be >= 85ms (far above 5ms initialBackoff).
			if gap < 85*time.Millisecond {
				t.Fatalf("expected auth failure backoff clamped near 120ms, got %s", gap)
			}
		})
	}
}

func TestConnector_RapidKickAndClose1009Callbacks(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}

	t.Run("Close1009TriggersImmediately", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ws, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			_ = ws.WriteControl(
				websocket.CloseMessage,
				websocket.FormatCloseMessage(websocket.CloseMessageTooBig, "frame_limit_exceeded"),
				time.Now().Add(time.Second),
			)
			_ = ws.Close()
		}))
		defer srv.Close()

		reasons := make(chan string, 4)
		c := New(&config.NodeConfig{
			ServerURL:   srv.URL,
			HostID:      "hst_1009",
			DeviceToken: "tok_test",
		}, nil, nil)
		c.initialBackoff = 15 * time.Millisecond
		c.maxBackoff = 30 * time.Millisecond
		c.SetOnRapidKick(func(reason string) {
			select {
			case reasons <- reason:
			default:
			}
		})

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go func() { _ = c.Run(ctx) }()

		select {
		case got := <-reasons:
			if got != "close_1009" {
				t.Fatalf("expected close_1009 reason, got %q", got)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for close_1009 rapid-kick callback")
		}
		cancel()
	})

	t.Run("TwoRapidDisconnectsTriggerAfterHealthyReset", func(t *testing.T) {
		var connCount atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ws, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			n := connCount.Add(1)
			// Conn 1: rapid drop; Conn 2: stays healthy long enough to reset counter;
			// Conn 3 & 4: two consecutive rapid drops -> must trigger rapid_disconnect.
			if n == 2 {
				time.Sleep(110 * time.Millisecond)
			}
			_ = ws.Close()
		}))
		defer srv.Close()

		reasons := make(chan string, 8)
		c := New(&config.NodeConfig{
			ServerURL:   srv.URL,
			HostID:      "hst_rapid",
			DeviceToken: "tok_test",
		}, nil, nil)
		c.initialBackoff = 10 * time.Millisecond
		c.maxBackoff = 20 * time.Millisecond
		c.rapidKickWindow = 60 * time.Millisecond
		c.healthyConnWindow = 80 * time.Millisecond
		c.SetOnRapidKick(func(reason string) {
			select {
			case reasons <- reason:
			default:
			}
		})

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go func() { _ = c.Run(ctx) }()

		select {
		case got := <-reasons:
			if got != "rapid_disconnect" {
				t.Fatalf("expected rapid_disconnect reason, got %q", got)
			}
			if connCount.Load() < 4 {
				t.Fatalf("expected rapid_disconnect only after healthy reset + 2 consecutive drops (>=4 conns), got %d", connCount.Load())
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for rapid_disconnect callback")
		}
		cancel()
	})
}

func TestConnector_WriteFailureDoesNotBecomeZombieUnderActiveReads(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	stopServer := make(chan struct{})
	defer close(stopServer)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer func() { _ = ws.Close() }()
		// Keep sending text frames and unsolicited Pongs continuously so any broken
		// read-deadline reset would trap the client in a write-dead/read-alive zombie state.
		ticker := time.NewTicker(15 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stopServer:
				return
			case <-ticker.C:
				if err := ws.WriteControl(websocket.PongMessage, []byte("alive"), time.Now().Add(time.Second)); err != nil {
					return
				}
				if err := ws.WriteMessage(websocket.TextMessage, []byte(`{"type":"ping.tick"}`)); err != nil {
					return
				}
			}
		}
	}))
	defer srv.Close()

	var received atomic.Int32
	c := New(&config.NodeConfig{
		ServerURL:   srv.URL,
		HostID:      "hst_zombie",
		DeviceToken: "tok_test",
	}, nil, func([]byte) {
		received.Add(1)
	})
	c.pingInterval = 10 * time.Second
	c.pongWait = 10 * time.Second
	// Force deterministic WriteMessage timeout on first outgoing envelope.
	c.writeWait = time.Nanosecond

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	done := make(chan error, 1)
	start := time.Now()
	go func() {
		_, _, err := c.connectOnceTracked(ctx)
		done <- err
	}()

	// Trigger a write once connected while the server continuously streams frames & Pongs.
	time.Sleep(40 * time.Millisecond)
	c.SendEnvelope(protocol.Envelope{V: 1, ID: "trigger-write-fail", Type: "host.state"})

	select {
	case err := <-done:
		elapsed := time.Since(start)
		if err == nil {
			t.Fatal("expected non-nil error after write failure")
		}
		if elapsed > time.Second {
			t.Fatalf("connector became zombie after write failure under active reads: took %s", elapsed)
		}
		if received.Load() == 0 {
			t.Fatalf("expected server to have delivered active read frames during test")
		}
	case <-time.After(1500 * time.Millisecond):
		t.Fatalf("timed out (>1.5s): connector hung in write-dead/read-alive zombie state (received=%d)", received.Load())
	}
}
