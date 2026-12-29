package relay

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestHub_ServePeerUnregistersOnDisconnect(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	hub := NewHub(nil)
	servedDone := make(chan struct{})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		peer := NewPeer("host-peer-1", "hst_1", true, ws)
		hub.RegisterHost(peer)
		hub.ServePeer(peer, nil)
		close(servedDone)
	}))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")
	clientConn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial failed: %v", err)
	}

	deadline := time.Now().Add(2 * time.Second)
	for !hub.IsHostOnline("hst_1") && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !hub.IsHostOnline("hst_1") {
		t.Fatal("expected host hst_1 to be registered online")
	}

	_ = clientConn.Close()
	select {
	case <-servedDone:
	case <-time.After(2 * time.Second):
		t.Fatal("ServePeer did not exit after disconnect")
	}
	if hub.IsHostOnline("hst_1") {
		t.Fatal("expected host hst_1 to be unregistered after disconnect")
	}
}

func TestHub_ReadLimitExceededSendsClose1009AndBroadcastsDisconnectCode(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	hub := NewHub(nil)
	hub.readLimit = 1024
	hostDone := make(chan struct{})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		if r.URL.Path == "/host" {
			peer := NewPeer("host-limit-1", "hst_limit", true, ws)
			hub.RegisterHost(peer)
			hub.ServePeer(peer, nil)
			close(hostDone)
			return
		}
		peer := NewPeer("client-limit-1", "hst_limit", false, ws)
		hub.RegisterClient(peer)
		hub.ServePeer(peer, nil)
	}))
	defer srv.Close()

	wsBase := "ws" + strings.TrimPrefix(srv.URL, "http")
	hostConn, _, err := websocket.DefaultDialer.Dial(wsBase+"/host", nil)
	if err != nil {
		t.Fatalf("dial host failed: %v", err)
	}
	defer func() { _ = hostConn.Close() }()

	deadline := time.Now().Add(2 * time.Second)
	for !hub.IsHostOnline("hst_limit") && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !hub.IsHostOnline("hst_limit") {
		t.Fatal("expected hst_limit online")
	}

	clientConn, _, err := websocket.DefaultDialer.Dial(wsBase+"/client", nil)
	if err != nil {
		t.Fatalf("dial client failed: %v", err)
	}
	defer func() { _ = clientConn.Close() }()

	// Drain initial online status delivered on client registration.
	_ = clientConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, initialRaw, err := clientConn.ReadMessage()
	if err != nil {
		t.Fatalf("read initial client status: %v", err)
	}
	var initialEnv struct {
		Type string         `json:"type"`
		Body map[string]any `json:"body"`
	}
	if err := json.Unmarshal(initialRaw, &initialEnv); err != nil || initialEnv.Type != "host.status" || initialEnv.Body["online"] != true {
		t.Fatalf("unexpected initial status: %s (err=%v)", string(initialRaw), err)
	}

	// Send oversized frame from host to trigger ErrReadLimit on relay.
	if err := hostConn.WriteMessage(websocket.TextMessage, []byte(strings.Repeat("x", 4096))); err != nil {
		t.Fatalf("write oversized frame: %v", err)
	}

	// Host must receive explicit 1009 CloseMessageTooBig frame.
	_ = hostConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, _, readErr := hostConn.ReadMessage()
	if !websocket.IsCloseError(readErr, websocket.CloseMessageTooBig) {
		t.Fatalf("expected WS 1009 CloseMessageTooBig, got %v", readErr)
	}

	select {
	case <-hostDone:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for host ServePeer to exit")
	}

	// Client must receive host.status offline with disconnectCode="frame_too_large".
	_ = clientConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, offlineRaw, err := clientConn.ReadMessage()
	if err != nil {
		t.Fatalf("read offline host.status: %v", err)
	}
	var offlineEnv struct {
		Type string         `json:"type"`
		Body map[string]any `json:"body"`
	}
	if err := json.Unmarshal(offlineRaw, &offlineEnv); err != nil {
		t.Fatalf("unmarshal offline status: %v", err)
	}
	if offlineEnv.Type != "host.status" || offlineEnv.Body["online"] != false {
		t.Fatalf("expected offline host.status, got %s", string(offlineRaw))
	}
	if code, _ := offlineEnv.Body["disconnectCode"].(string); code != "frame_too_large" {
		t.Fatalf("expected disconnectCode=frame_too_large, got %q (raw=%s)", code, string(offlineRaw))
	}
	if reason, _ := offlineEnv.Body["disconnectReason"].(string); reason != "frame_limit_exceeded" {
		t.Fatalf("expected disconnectReason=frame_limit_exceeded, got %q", reason)
	}
}
