package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/relay/internal/store"
)

func TestSelfHostedRelayAuthPairingAndWebSocket(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	webFS := fstest.MapFS{
		"index.html": {Data: []byte("<html><body>MuseDesk OSS</body></html>")},
	}
	srv := New(Config{
		AccessToken: "secret-self-hosted-token",
	}, st, webFS)
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	// 1. Health reports OSS self-hosted mode
	resp, err := http.Get(ts.URL + "/healthz")
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("healthz failed: %v", err)
	}
	var health map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&health)
	_ = resp.Body.Close()
	if health["edition"] != "oss" || health["authMode"] != "self-hosted" {
		t.Fatalf("unexpected healthz: %+v", health)
	}

	// 2. Protected route rejects unauthenticated access
	unauth, _ := http.Get(ts.URL + "/api/hosts")
	if unauth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauth.StatusCode)
	}
	_ = unauth.Body.Close()

	// 3. Create pair code with Bearer token & claim host
	req, _ := http.NewRequest("POST", ts.URL+"/api/hosts/pair-code", strings.NewReader("{}"))
	req.Header.Set("Authorization", "Bearer secret-self-hosted-token")
	pcResp, err := http.DefaultClient.Do(req)
	if err != nil || pcResp.StatusCode != http.StatusCreated {
		t.Fatalf("pair-code failed: %v", err)
	}
	var pc struct {
		Code string `json:"code"`
	}
	_ = json.NewDecoder(pcResp.Body).Decode(&pc)
	_ = pcResp.Body.Close()

	claimBody, _ := json.Marshal(map[string]any{"code": pc.Code, "name": "My Mac", "kind": "mac", "os": "darwin", "arch": "arm64"})
	clResp, err := http.Post(ts.URL+"/api/hosts/claim", "application/json", bytes.NewReader(claimBody))
	if err != nil || clResp.StatusCode != http.StatusCreated {
		t.Fatalf("claim failed: %v status=%d", err, clResp.StatusCode)
	}
	var claimed struct {
		HostID      string `json:"hostId"`
		DeviceToken string `json:"deviceToken"`
	}
	_ = json.NewDecoder(clResp.Body).Decode(&claimed)
	_ = clResp.Body.Close()

	// 4. Connect host WS and mobile/web client WS using query token, verify relay!
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http")
	hHdr := http.Header{"Authorization": []string{"Bearer " + claimed.DeviceToken}}
	hConn, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/host?hostId="+claimed.HostID, hHdr)
	if err != nil {
		t.Fatalf("host ws dial failed: %v", err)
	}
	defer hConn.Close()

	cConn, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/client?hostId="+claimed.HostID+"&token=secret-self-hosted-token", nil)
	if err != nil {
		t.Fatalf("client ws dial failed: %v", err)
	}
	defer cConn.Close()

	// First client message is host.status online:true
	_, first, err := cConn.ReadMessage()
	if err != nil || !strings.Contains(string(first), `"online":true`) {
		t.Fatalf("expected online status frame, got %q err=%v", string(first), err)
	}

	// Send frame from client -> host
	if err := cConn.WriteMessage(websocket.TextMessage, []byte(`{"v":1,"type":"host.sync"}`)); err != nil {
		t.Fatal(err)
	}
	_, got, err := hConn.ReadMessage()
	if err != nil || !strings.Contains(string(got), `"host.sync"`) {
		t.Fatalf("host did not receive relayed frame: %q err=%v", string(got), err)
	}

	// 5. Cross-site browser Origin MUST be rejected (CSWSH protection)
	evilHdr := http.Header{"Origin": []string{"https://evil.example"}}
	if _, resp, err := websocket.DefaultDialer.Dial(wsURL+"/ws/client?hostId="+claimed.HostID+"&token=secret-self-hosted-token", evilHdr); err == nil {
		t.Fatalf("expected cross-origin WS dial to be rejected, but it succeeded")
	} else if resp != nil && resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 Forbidden for cross-origin WS, got %d", resp.StatusCode)
	}
}
