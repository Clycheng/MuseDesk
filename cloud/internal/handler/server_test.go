package handler_test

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
	"testing/fstest"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/cloud/internal/auth"
	"github.com/musedesk/musedesk/cloud/internal/config"
	"github.com/musedesk/musedesk/cloud/internal/handler"
	"github.com/musedesk/musedesk/cloud/internal/repo"
)

func newTestServer(t *testing.T, allowSignup bool) *httptest.Server {
	t.Helper()
	store, err := repo.Open(t.TempDir(), "")
	if err != nil {
		t.Fatalf("open repo: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	webFS := fstest.MapFS{
		"index.html":  {Data: []byte("<!doctype html><html><title>MuseDesk SPA</title><div id=root></div></html>")},
		"logo.svg":    {Data: []byte("<svg viewBox='0 0 128 128'></svg>")},
		"favicon.svg": {Data: []byte("<svg viewBox='0 0 128 128'></svg>")},
	}
	srv := handler.New(config.Config{
		JWTSecret:   []byte("test-secret-key-32-bytes-minimum!!"),
		AllowSignup: allowSignup,
		Version:     "test",
		GinMode:     gin.TestMode,
	}, store, webFS)
	ts := httptest.NewServer(srv.Engine())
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

	// 1. Register User A & User B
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

	// 2. Wrong password returns 401
	respBad, _ := postJSON(t, ts.URL+"/api/auth/login", "", map[string]string{
		"email": "alice@example.com", "password": "wrongpassword",
	})
	if respBad.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password, got %d", respBad.StatusCode)
	}

	// 3. Pair code creation and single-use claim
	respCode, bodyCode := postJSON(t, ts.URL+"/api/hosts/pair-code", tokenA, nil)
	if respCode.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for pair code, got %d", respCode.StatusCode)
	}
	code := bodyCode["code"].(string)

	respClaim, bodyClaim := postJSON(t, ts.URL+"/api/hosts/claim", "", map[string]any{
		"code":      code,
		"name":      "Alice Mac mini",
		"kind":      "mac",
		"os":        "darwin",
		"arch":      "arm64",
		"publicKey": "ed25519:testpub",
	})
	if respClaim.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for host claim, got %d: %v", respClaim.StatusCode, bodyClaim)
	}
	hostID := bodyClaim["hostId"].(string)
	deviceToken := bodyClaim["deviceToken"].(string)

	respReuse, _ := postJSON(t, ts.URL+"/api/hosts/claim", "", map[string]any{
		"code": code, "name": "Rogue Host",
	})
	if respReuse.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on pair code reuse, got %d", respReuse.StatusCode)
	}

	// 4. Connect Host WS & enforce cross-tenant isolation
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http")
	hostHdr := http.Header{"Authorization": []string{"Bearer " + deviceToken}}
	hostConn, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/host?hostId="+hostID, hostHdr)
	if err != nil {
		t.Fatalf("dial host ws: %v", err)
	}
	defer hostConn.Close()

	bobHdr := http.Header{"Authorization": []string{"Bearer " + tokenB}}
	_, badResp, err := websocket.DefaultDialer.Dial(wsURL+"/ws/client?hostId="+hostID, bobHdr)
	if err == nil || badResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-tenant client ws, got err=%v resp=%v", err, badResp)
	}

	// 5. Alice Client WS relay + skill broadcast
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

	payload := `{"v":1,"type":"thread.send","body":{"text":"hello"}}`
	if err := clientConn.WriteMessage(websocket.TextMessage, []byte(payload)); err != nil {
		t.Fatal(err)
	}
	_ = hostConn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, gotHost, err := hostConn.ReadMessage()
	if err != nil || string(gotHost) != payload {
		t.Fatalf("host expected %q, got %q err=%v", payload, string(gotHost), err)
	}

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

func TestSignupGateAndSPACatchAll(t *testing.T) {
	ts := newTestServer(t, false)

	resp1, _ := postJSON(t, ts.URL+"/api/auth/register", "", map[string]string{
		"email": "admin@example.com", "password": "strongpassword123",
	})
	if resp1.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for first admin, got %d", resp1.StatusCode)
	}
	resp2, _ := postJSON(t, ts.URL+"/api/auth/register", "", map[string]string{
		"email": "other@example.com", "password": "strongpassword123",
	})
	if resp2.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for second signup when disabled, got %d", resp2.StatusCode)
	}

	for _, p := range []string{"/", "/app", "/demo", "/logo.svg", "/favicon.svg"} {
		resp, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatalf("GET %s: %v", p, err)
		}
		raw, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK || len(raw) == 0 {
			t.Fatalf("GET %s expected 200 non-empty, got %d", p, resp.StatusCode)
		}
	}

	resp404, err := http.Get(ts.URL + "/api/nonexistent")
	if err != nil {
		t.Fatal(err)
	}
	resp404.Body.Close()
	if resp404.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 on unknown /api route, got %d", resp404.StatusCode)
	}
}

func TestLegacyStateJSONMigration(t *testing.T) {
	dir := t.TempDir()
	hash, err := auth.HashPassword("migratedpass123")
	if err != nil {
		t.Fatal(err)
	}
	legacy := map[string]any{
		"users": map[string]any{
			"usr_legacy": map[string]any{
				"id":           "usr_legacy",
				"email":        "legacy@musedesk.cc",
				"displayName":  "LegacyUser",
				"passwordHash": hash,
				"plan":         map[string]any{"tier": "personal", "maxHosts": 5},
				"createdAt":    time.Now().UnixMilli(),
			},
		},
		"hosts":     map[string]any{},
		"pairCodes": map[string]any{},
		"skills":    map[string]any{},
	}
	raw, _ := json.Marshal(legacy)
	if err := os.WriteFile(filepath.Join(dir, "state.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}

	store, err := repo.Open(dir, "")
	if err != nil {
		t.Fatalf("open migrated repo: %v", err)
	}
	defer store.Close()

	u, err := store.GetUserByEmail("legacy@musedesk.cc")
	if err != nil || u.DisplayName != "LegacyUser" {
		t.Fatalf("expected migrated user, got u=%v err=%v", u, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "state.json.migrated.bak")); err != nil {
		t.Fatalf("expected backup state.json.migrated.bak, got %v", err)
	}
}
