package connector

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestConnectorSplit_WSURLAndDialErrors(t *testing.T) {
	cases := []struct {
		serverURL string
		hostID    string
		want      string
	}{
		{"https://relay.musedesk.cc/", "hst_1", "wss://relay.musedesk.cc/ws/host?hostId=hst_1"},
		{"http://127.0.0.1:8787///", "hst_local", "ws://127.0.0.1:8787/ws/host?hostId=hst_local"},
		{"wss://relay.musedesk.cc", "hst_ws", "wss://relay.musedesk.cc/ws/host?hostId=hst_ws"},
	}
	for _, tc := range cases {
		c := New(&config.NodeConfig{ServerURL: tc.serverURL, HostID: tc.hostID}, nil, nil)
		got, err := c.wsURL()
		if err != nil {
			t.Fatalf("wsURL(%q) unexpected error: %v", tc.serverURL, err)
		}
		if got != tc.want {
			t.Fatalf("wsURL(%q) = %q, want %q", tc.serverURL, got, tc.want)
		}
	}

	cBad := New(&config.NodeConfig{ServerURL: "://bad-url", HostID: "hst"}, nil, nil)
	if _, err := cBad.wsURL(); err == nil {
		t.Fatal("expected error for malformed ServerURL")
	}

	baseErr := errors.New("handshake rejected")
	dErr := &dialHTTPError{target: "wss://relay/ws/host", statusCode: http.StatusUnauthorized, err: baseErr}
	if !errors.Is(dErr, baseErr) {
		t.Fatal("dialHTTPError.Unwrap did not preserve base error")
	}
	if !strings.Contains(dErr.Error(), "HTTP 401") {
		t.Fatalf("dialHTTPError.Error() = %q, want HTTP 401", dErr.Error())
	}
	if !isAuthDialError(fmt.Errorf("wrapped: %w", dErr)) {
		t.Fatal("expected wrapped 401 dialHTTPError to be auth error")
	}
	if !isAuthDialError(&dialHTTPError{statusCode: http.StatusForbidden, err: baseErr}) {
		t.Fatal("expected 403 dialHTTPError to be auth error")
	}
	if isAuthDialError(&dialHTTPError{statusCode: http.StatusBadGateway, err: baseErr}) {
		t.Fatal("expected 502 dialHTTPError not to be auth error")
	}
}

func TestConnectorSplit_Close1009AndJitter(t *testing.T) {
	ce1009 := &websocket.CloseError{Code: websocket.CloseMessageTooBig, Text: "too big"}
	if !isCloseMessageTooBig(ce1009) {
		t.Fatal("expected direct CloseMessageTooBig to match")
	}
	if !isCloseMessageTooBig(fmt.Errorf("read failed: %w", ce1009)) {
		t.Fatal("expected wrapped CloseMessageTooBig to match")
	}
	if isCloseMessageTooBig(&websocket.CloseError{Code: websocket.CloseNormalClosure}) {
		t.Fatal("expected normal closure not to match 1009")
	}
	if isCloseMessageTooBig(nil) {
		t.Fatal("expected nil error not to match 1009")
	}

	if got := jitterDuration(0); got != 0 {
		t.Fatalf("jitterDuration(0) = %v, want 0", got)
	}
	if got := jitterDuration(-time.Second); got != -time.Second {
		t.Fatalf("jitterDuration(-1s) = %v, want -1s", got)
	}
	for i := 0; i < 64; i++ {
		if got := jitterDuration(time.Nanosecond); got != time.Nanosecond && got != time.Millisecond {
			t.Fatalf("jitterDuration(1ns) = %v, want 1ns or 1ms floor", got)
		}
	}
	base := time.Second
	for i := 0; i < 64; i++ {
		got := jitterDuration(base)
		if got < 800*time.Millisecond || got >= 1200*time.Millisecond {
			t.Fatalf("jitterDuration(1s) = %v outside [800ms, 1200ms)", got)
		}
	}
}

func TestConnectorSplit_EnvelopeLimitsDrainAndFullBuffer(t *testing.T) {
	for _, mediaType := range []string{"fs.readFile.chunk", "fs.readFile.result", "fs.readImage.result"} {
		if got := envelopeSizeLimit(mediaType); got != maxMediaEnvelopeBytes {
			t.Fatalf("envelopeSizeLimit(%q) = %d, want %d", mediaType, got, maxMediaEnvelopeBytes)
		}
	}
	if got := envelopeSizeLimit("host.state"); got != maxControlEnvelopeBytes {
		t.Fatalf("envelopeSizeLimit(host.state) = %d, want %d", got, maxControlEnvelopeBytes)
	}

	c := New(&config.NodeConfig{HostID: "hst_buf"}, nil, nil)
	c.sendCh = make(chan []byte, 2)
	c.SendEnvelope(protocol.Envelope{V: 1, ID: "1", Type: "host.state"})
	c.SendEnvelope(protocol.Envelope{V: 1, ID: "2", Type: "host.state"})
	// Third send must drop non-blockingly when buffer is full.
	c.SendEnvelope(protocol.Envelope{V: 1, ID: "3", Type: "host.state"})
	if drained := c.drainSendQueue(); drained != 2 {
		t.Fatalf("drainSendQueue() = %d, want 2", drained)
	}
	if drained := c.drainSendQueue(); drained != 0 {
		t.Fatalf("second drainSendQueue() = %d, want 0", drained)
	}
}

func TestConnectorSplit_RapidKickConcurrentSafety(t *testing.T) {
	c := New(&config.NodeConfig{HostID: "hst_race"}, nil, nil)
	var mu sync.Mutex
	seen := 0
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			c.SetOnRapidKick(func(string) {
				mu.Lock()
				seen++
				mu.Unlock()
			})
		}()
		go func() {
			defer wg.Done()
			c.notifyRapidKick("close_1009")
		}()
	}
	wg.Wait()
	c.SetOnRapidKick(func(string) {
		mu.Lock()
		seen++
		mu.Unlock()
	})
	c.notifyRapidKick("rapid_disconnect")
	mu.Lock()
	defer mu.Unlock()
	if seen == 0 {
		t.Fatal("expected rapid-kick callback to fire")
	}
}
