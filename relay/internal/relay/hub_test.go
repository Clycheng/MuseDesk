package relay

import (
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
