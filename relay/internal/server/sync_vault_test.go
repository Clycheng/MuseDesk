package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/relay/internal/store"
)

func TestOSSRelaySyncVaultPutGetDelete(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	srv := New(Config{
		DataDir:     dir,
		AccessToken: "oss-token-123",
	}, st, nil)
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	// Claim host to obtain device token
	req, _ := http.NewRequest("POST", ts.URL+"/api/hosts/pair-code", strings.NewReader("{}"))
	req.Header.Set("Authorization", "Bearer oss-token-123")
	pcResp, err := http.DefaultClient.Do(req)
	if err != nil || pcResp.StatusCode != http.StatusCreated {
		t.Fatalf("pair-code failed: %v", err)
	}
	var pc struct{ Code string `json:"code"` }
	_ = json.NewDecoder(pcResp.Body).Decode(&pc)
	_ = pcResp.Body.Close()

	claimBody, _ := json.Marshal(map[string]any{"code": pc.Code, "name": "HostA", "kind": "mac", "os": "darwin", "arch": "arm64"})
	clResp, _ := http.Post(ts.URL+"/api/hosts/claim", "application/json", bytes.NewReader(claimBody))
	var claimed struct {
		HostID      string `json:"hostId"`
		DeviceToken string `json:"deviceToken"`
	}
	_ = json.NewDecoder(clResp.Body).Decode(&claimed)
	_ = clResp.Body.Close()

	// Unauthenticated request rejected
	unauth, _ := http.Get(ts.URL + "/api/sync/vault")
	if unauth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", unauth.StatusCode)
	}
	_ = unauth.Body.Close()

	// PUT ciphertext via host device token
	blob, _ := json.Marshal(map[string]any{
		"v":             1,
		"alg":           "PBKDF2-SHA256+AES-256-GCM+GZIP",
		"saltB64":       "c2FsdA==",
		"nonceB64":      "bm9uY2U=",
		"ciphertextB64": "Y2lwaGVydGV4dA==",
		"sourceHost":    "HostA",
	})
	putReq, _ := http.NewRequest(http.MethodPut, ts.URL+"/api/sync/vault", bytes.NewReader(blob))
	putReq.Header.Set("Authorization", "Bearer "+claimed.DeviceToken)
	putReq.Header.Set("X-Host-ID", claimed.HostID)
	putResp, err := http.DefaultClient.Do(putReq)
	if err != nil || putResp.StatusCode != http.StatusOK {
		t.Fatalf("PUT failed: %v", err)
	}
	_ = putResp.Body.Close()

	// GET meta via self-hosted token
	getReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/sync/vault?meta=1", nil)
	getReq.Header.Set("Authorization", "Bearer oss-token-123")
	getResp, err := http.DefaultClient.Do(getReq)
	if err != nil || getResp.StatusCode != http.StatusOK {
		t.Fatalf("GET meta failed: %v", err)
	}
	var got struct {
		Exists     bool   `json:"exists"`
		SourceHost string `json:"sourceHost"`
	}
	_ = json.NewDecoder(getResp.Body).Decode(&got)
	_ = getResp.Body.Close()
	if !got.Exists || got.SourceHost != "HostA" {
		t.Fatalf("unexpected meta: %+v", got)
	}
}
