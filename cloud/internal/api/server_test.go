package api_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/cloud/internal/api"
	"github.com/musedesk/musedesk/cloud/internal/store"
)

func newTestServer(t *testing.T, allowSignup bool) *httptest.Server {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	srv := api.NewServer(api.Config{
		JWTSecret:   []byte("test-secret-key-32-bytes-minimum!!"),
		AllowSignup: allowSignup,
		Version:     "test",
	}, st)
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return ts
}

func postJSON(t *testing.T, url, bearer string, body any) (*http.Response, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp, out
}

func TestAuthPairingRelayAndIsolation(t *testing.T) {
	ts := newTestServer(t, true)

	// 1. Register User A (first admin) and User B
	respA, bodyA := postJSON(t, ts.URL+"/api/auth/register", "", map[string]string{
		"email": "alice@example.com", "password": "strongpassword123", "displayName": "Alice",
	})
	if respA.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for alice, got %d: %v", respA.StatusCode, bodyA)
	}
	tokenA := bodyA["token"].(string)

	respB, bodyB := postJSON(t, ts.URL+"/api/auth/register", "", map[string]string{
		"email": "bob@example.com", "password": "strongpassword123", "displayName": "Bob",
	})
	if respB.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for bob, got %d: %v", respB.StatusCode, bodyB)
	}
	tokenB := bodyB["token"].(string)

	// 2. Verify login works and wrong password fails
	respBad, _ := postJSON(t, ts.URL+"/api/auth/login", "", map[string]string{
		"email": "alice@example.com", "password": "wrongpassword",
	})
	if respBad.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password, got %d", respBad.StatusCode)
	}

	// 3. Alice creates a pairing code and host claims it
	respCode, bodyCode := postJSON(t, ts.URL+"/api/hosts/pair-code", tokenA, nil)
	if respCode.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for pair code, got %d", respCode.StatusCode)
	}
	code := bodyCode["code"].(string)

	respClaim, bodyClaim := postJSON(t, ts.URL+"/api/hosts/claim", "", map[string]any{
		"code":      code,
		"name":      "Alice Mac mini",
		"kind":      "mac",
		"os":        "macOS 15",
		"arch":      "arm64",
		"publicKey": "ed25519:testpub",
	})
	if respClaim.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for host claim, got %d: %v", respClaim.StatusCode, bodyClaim)
	}
	hostID := bodyClaim["hostId"].(string)
	deviceToken := bodyClaim["deviceToken"].(string)

	// Reusing the same pairing code must fail
	respReuse, _ := postJSON(t, ts.URL+"/api/hosts/claim", "", map[string]any{
		"code": code, "name": "Rogue Host",
	})
	if respReuse.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on pair code reuse, got %d", respReuse.StatusCode)
	}

	// 4. Connect Host WS
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http")
	hostHdr := http.Header{"Authorization": []string{"Bearer " + deviceToken}}
	hostConn, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/host?hostId="+hostID, hostHdr)
	if err != nil {
		t.Fatalf("dial host ws: %v", err)
	}
	defer hostConn.Close()

	// 5. Cross-tenant isolation: Bob MUST NOT connect to Alice's host WS
	bobHdr := http.Header{"Authorization": []string{"Bearer " + tokenB}}
	_, badResp, err := websocket.DefaultDialer.Dial(wsURL+"/ws/client?hostId="+hostID, bobHdr)
	if err == nil || badResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-tenant client ws, got err=%v resp=%v", err, badResp)
	}

	// 6. Alice connects Client WS and receives online status + bidirectional relay
	aliceHdr := http.Header{"Authorization": []string{"Bearer " + tokenA}}
	clientConn, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/client?hostId="+hostID, aliceHdr)
	if err != nil {
		t.Fatalf("dial client ws: %v", err)
	}
	defer clientConn.Close()

	_ = clientConn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, firstMsg, err := clientConn.ReadMessage()
	if err != nil || !strings.Contains(string(firstMsg), `"online":true`) {
		t.Fatalf("expected online status message, got %q err=%v", string(firstMsg), err)
	}

	// Client sends encrypted frame -> Host receives it verbatim
	payload := `{"v":1,"type":"e2ee.frame","body":{"ct":"abc123"}}`
	if err := clientConn.WriteMessage(websocket.TextMessage, []byte(payload)); err != nil {
		t.Fatal(err)
	}
	_ = hostConn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, gotHost, err := hostConn.ReadMessage()
	if err != nil || string(gotHost) != payload {
		t.Fatalf("host expected %q, got %q err=%v", payload, string(gotHost), err)
	}

	// Host replies -> Client receives it verbatim
	reply := `{"v":1,"type":"agent.event","body":{"kind":"message.delta","delta":"PONG"}}`
	if err := hostConn.WriteMessage(websocket.TextMessage, []byte(reply)); err != nil {
		t.Fatal(err)
	}
	_ = clientConn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, gotClient, err := clientConn.ReadMessage()
	if err != nil || string(gotClient) != reply {
		t.Fatalf("client expected %q, got %q err=%v", reply, string(gotClient), err)
	}

	// 7. Installing a Skill broadcasts skill.sync to Alice's online host
	respSkill, _ := postJSON(t, ts.URL+"/api/skills", tokenA, map[string]string{
		"source": "obra/superpowers", "description": "Dev workflow skills",
	})
	if respSkill.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for skill install, got %d", respSkill.StatusCode)
	}
	_ = hostConn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, syncMsg, err := hostConn.ReadMessage()
	if err != nil || !strings.Contains(string(syncMsg), `"skill.sync"`) {
		t.Fatalf("expected skill.sync broadcast on host, got %q err=%v", string(syncMsg), err)
	}
}

func TestSignupGate(t *testing.T) {
	ts := newTestServer(t, false)

	// First admin user is always allowed
	resp1, _ := postJSON(t, ts.URL+"/api/auth/register", "", map[string]string{
		"email": "admin@example.com", "password": "strongpassword123",
	})
	if resp1.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for first admin, got %d", resp1.StatusCode)
	}

	// Second signup must be blocked when AllowSignup=false
	resp2, _ := postJSON(t, ts.URL+"/api/auth/register", "", map[string]string{
		"email": "other@example.com", "password": "strongpassword123",
	})
	if resp2.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for second signup when disabled, got %d", resp2.StatusCode)
	}
}

func TestWebRoutesAndCleanWorkspace(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	webDir := filepath.Join("..", "..", "cmd", "musedesk-server", "webdist")
	srv := api.NewServer(api.Config{
		JWTSecret:   []byte("test-secret-key-32-bytes-minimum!!"),
		AllowSignup: true,
		Version:     "test",
		WebFS:       os.DirFS(webDir),
	}, st)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	check := func(path, mustContain, mustNotContain string) {
		t.Helper()
		resp, err := http.Get(ts.URL + path)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("GET %s expected 200, got %d", path, resp.StatusCode)
		}
		raw, _ := io.ReadAll(resp.Body)
		body := string(raw)
		if mustContain != "" && !strings.Contains(body, mustContain) {
			t.Fatalf("GET %s missing expected text %q", path, mustContain)
		}
		if mustNotContain != "" && strings.Contains(body, mustNotContain) {
			t.Fatalf("GET %s unexpectedly contains %q", path, mustNotContain)
		}
	}

	check("/", "一个面板", "")
	check("/app", "新账号引导", "登录改造小组")
	check("/demo", "登录改造小组", "")
	check("/logo.svg", "<svg", "")
	check("/favicon.svg", "<svg", "")
}
