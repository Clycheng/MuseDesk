package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/relay/internal/store"
)

func createRelayPairCode(t *testing.T, baseURL, accessToken string) string {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, baseURL+"/api/hosts/pair-code", strings.NewReader("{}"))
	req.Header.Set("Authorization", "Bearer "+accessToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil || resp.StatusCode != http.StatusCreated {
		t.Fatalf("pair-code failed: err=%v resp=%v", err, resp)
	}
	defer resp.Body.Close()
	var pc struct {
		Code string `json:"code"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&pc)
	return pc.Code
}

func TestRelayFingerprintReuseUnbindAndWSDisconnect(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	const tok = "relay-test-token"
	srv := New(Config{AccessToken: tok}, st, fstest.MapFS{"index.html": {Data: []byte("ok")}})
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	fp1 := strings.Repeat("a1", 32)
	fp2 := strings.Repeat("b2", 32)

	// 1. Invalid fingerprint returns 400 and does NOT consume the pair code.
	code1 := createRelayPairCode(t, ts.URL, tok)
	badBody, _ := json.Marshal(map[string]any{
		"code":                code1,
		"name":                "MacA",
		"instanceFingerprint": "not-a-valid-hex",
	})
	badResp, err := http.Post(ts.URL+"/api/hosts/claim", "application/json", bytes.NewReader(badBody))
	if err != nil || badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for bad fingerprint, got err=%v resp=%v", err, badResp)
	}
	_ = badResp.Body.Close()

	// 2. Same pair code still works with valid uppercase fingerprint (normalized to lowercase).
	claimBody1, _ := json.Marshal(map[string]any{
		"code":                code1,
		"name":                "MacA",
		"kind":                "mac",
		"os":                  "darwin",
		"arch":                "arm64",
		"publicKey":           "ed25519:pub1",
		"instanceFingerprint": strings.ToUpper(fp1),
	})
	resp1, err := http.Post(ts.URL+"/api/hosts/claim", "application/json", bytes.NewReader(claimBody1))
	if err != nil || resp1.StatusCode != http.StatusCreated {
		t.Fatalf("claim 1 failed: err=%v status=%v", err, resp1)
	}
	var c1 struct {
		HostID      string `json:"hostId"`
		DeviceToken string `json:"deviceToken"`
	}
	_ = json.NewDecoder(resp1.Body).Decode(&c1)
	_ = resp1.Body.Close()

	// Verify GET /api/hosts never leaks instanceFingerprint.
	listReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/hosts", nil)
	listReq.Header.Set("Authorization", "Bearer "+tok)
	listResp, err := http.DefaultClient.Do(listReq)
	if err != nil || listResp.StatusCode != http.StatusOK {
		t.Fatalf("list hosts failed: err=%v", err)
	}
	listRaw, _ := io.ReadAll(listResp.Body)
	_ = listResp.Body.Close()
	if strings.Contains(string(listRaw), fp1) || strings.Contains(string(listRaw), "instanceFingerprint") {
		t.Fatalf("GET /api/hosts must not expose instanceFingerprint: %s", string(listRaw))
	}

	// 3. Re-pair with same instanceFingerprint (different key & name) reuses exact same hostId.
	code2 := createRelayPairCode(t, ts.URL, tok)
	claimBody2, _ := json.Marshal(map[string]any{
		"code":                code2,
		"name":                "MacA-Renamed",
		"kind":                "mac",
		"os":                  "darwin",
		"arch":                "arm64",
		"publicKey":           "ed25519:pub2",
		"instanceFingerprint": fp1,
	})
	resp2, err := http.Post(ts.URL+"/api/hosts/claim", "application/json", bytes.NewReader(claimBody2))
	if err != nil || resp2.StatusCode != http.StatusCreated {
		t.Fatalf("claim 2 failed: err=%v status=%v", err, resp2)
	}
	var c2 struct {
		HostID      string `json:"hostId"`
		DeviceToken string `json:"deviceToken"`
	}
	_ = json.NewDecoder(resp2.Body).Decode(&c2)
	_ = resp2.Body.Close()
	if c2.HostID != c1.HostID {
		t.Fatalf("expected same hostId reused by fingerprint: got %q want %q", c2.HostID, c1.HostID)
	}

	// 4. Connect host + client WS, verify bad unbind credentials return 401, valid unbind disconnects WS & deletes host.
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http")
	hConn, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/host?hostId="+c2.HostID, http.Header{
		"Authorization": []string{"Bearer " + c2.DeviceToken},
	})
	if err != nil {
		t.Fatalf("dial host ws: %v", err)
	}
	defer hConn.Close()
	cConn, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/client?hostId="+c2.HostID+"&token="+tok, nil)
	if err != nil {
		t.Fatalf("dial client ws: %v", err)
	}
	defer cConn.Close()
	// Drain initial host.status frame.
	_ = cConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, _, _ = cConn.ReadMessage()

	// Wrong token must return 401 and leave host untouched.
	badUnbind, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/hosts/unbind", strings.NewReader("{}"))
	badUnbind.Header.Set("X-Host-ID", c2.HostID)
	badUnbind.Header.Set("Authorization", "Bearer wrong-token")
	buResp, err := http.DefaultClient.Do(badUnbind)
	if err != nil || buResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong token unbind, got err=%v resp=%v", err, buResp)
	}
	_ = buResp.Body.Close()

	// Valid unbind deletes host and disconnects both WS connections.
	okUnbind, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/hosts/unbind", strings.NewReader("{}"))
	okUnbind.Header.Set("X-Host-ID", c2.HostID)
	okUnbind.Header.Set("Authorization", "Bearer "+c2.DeviceToken)
	ouResp, err := http.DefaultClient.Do(okUnbind)
	if err != nil || ouResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on valid unbind, got err=%v resp=%v", err, ouResp)
	}
	var ouBody map[string]any
	_ = json.NewDecoder(ouResp.Body).Decode(&ouBody)
	_ = ouResp.Body.Close()
	if ouBody["ok"] != true || ouBody["unbound"] != true || ouBody["hostId"] != c2.HostID {
		t.Fatalf("unexpected unbind body: %+v", ouBody)
	}

	_ = hConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, _, rerr := hConn.ReadMessage(); rerr == nil {
		t.Fatalf("expected host WS to be closed immediately after unbind")
	}
	_ = cConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, _, rerr := cConn.ReadMessage(); rerr == nil {
		t.Fatalf("expected client WS to be closed immediately after unbind")
	}

	// Re-using old token after unbind returns 401.
	againUnbind, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/hosts/unbind", strings.NewReader("{}"))
	againUnbind.Header.Set("X-Host-ID", c2.HostID)
	againUnbind.Header.Set("Authorization", "Bearer "+c2.DeviceToken)
	agResp, err := http.DefaultClient.Do(againUnbind)
	if err != nil || agResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 after unbind, got err=%v resp=%v", err, agResp)
	}
	_ = agResp.Body.Close()

	// 5. DELETE /api/hosts/:id also immediately disconnects active WS.
	code3 := createRelayPairCode(t, ts.URL, tok)
	claimBody3, _ := json.Marshal(map[string]any{
		"code":                code3,
		"name":                "MacB",
		"instanceFingerprint": fp2,
	})
	resp3, err := http.Post(ts.URL+"/api/hosts/claim", "application/json", bytes.NewReader(claimBody3))
	if err != nil || resp3.StatusCode != http.StatusCreated {
		t.Fatalf("claim 3 failed: err=%v", err)
	}
	var c3 struct {
		HostID      string `json:"hostId"`
		DeviceToken string `json:"deviceToken"`
	}
	_ = json.NewDecoder(resp3.Body).Decode(&c3)
	_ = resp3.Body.Close()

	hConn3, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/host?hostId="+c3.HostID, http.Header{
		"Authorization": []string{"Bearer " + c3.DeviceToken},
	})
	if err != nil {
		t.Fatalf("dial host3 ws: %v", err)
	}
	defer hConn3.Close()

	delReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/hosts/"+c3.HostID, nil)
	delReq.Header.Set("Authorization", "Bearer "+tok)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil || delResp.StatusCode != http.StatusOK {
		t.Fatalf("delete host failed: err=%v resp=%v", err, delResp)
	}
	_ = delResp.Body.Close()

	_ = hConn3.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, _, rerr := hConn3.ReadMessage(); rerr == nil {
		t.Fatalf("expected host3 WS to be closed immediately after DELETE /api/hosts/:id")
	}
}
