package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/syncvault"
)

func TestSyncVaultSanitizeAndResolvePassphrase(t *testing.T) {
	if got := sanitizeDocFilename("../etc/passwd?a=1"); strings.Contains(got, "..") || strings.Contains(got, "/") || got != "___etc_passwd_a_1" {
		t.Fatalf("sanitizeDocFilename traversal failed: %q", got)
	}
	if got := sanitizeDocFilename(""); !strings.HasPrefix(got, "doc_") {
		t.Fatalf("empty sanitizeDocFilename = %q", got)
	}
	if p, err := resolveSyncPassphrase(" override ", SyncLocalConfig{Passphrase: "saved"}); err != nil || p != "override" {
		t.Fatalf("override passphrase failed: %q %v", p, err)
	}
	if p, err := resolveSyncPassphrase("", SyncLocalConfig{Passphrase: " saved "}); err != nil || p != "saved" {
		t.Fatalf("fallback passphrase failed: %q %v", p, err)
	}
	if _, err := resolveSyncPassphrase("  ", SyncLocalConfig{}); !errors.Is(err, syncvault.ErrEmptyPassphrase) {
		t.Fatalf("expected ErrEmptyPassphrase, got %v", err)
	}
}

func TestSyncVaultBuildTruncationAndImportLocalStatePreservation(t *testing.T) {
	wsDir := t.TempDir()
	orch := New("host_v1", t.TempDir(), wsDir, nil, nil, nil)
	defer func() { _ = orch.Close() }()

	_ = orch.Store().SaveAgent(storage.AgentRow{
		ID: "ag_1", Name: "Admin", Role: "lead", Engine: "claude", WorkspacePath: wsDir,
		PermissionMode: "auto", Status: "idle", ProfileJSON: `{"bio":"keep"}`,
		TrustedRelayTargetsJSON: `["ag_2"]`, IsPlatformAdmin: true,
	})
	_ = orch.Store().SaveThread(storage.ThreadRow{
		ID: "th_1", Type: "dm", Name: "Admin", AgentID: "ag_1", WorkspacePath: wsDir,
		NativeRefs: map[string]string{"ag_1": "nat_99"}, SyncedCounts: map[string]int{"ag_1": 3},
		WorkflowJSON: `{"step":"review"}`, RelayMaxTurns: 5,
	})
	bigDoc := filepath.Join(t.TempDir(), "huge.md")
	_ = os.WriteFile(bigDoc, []byte(strings.Repeat("x", maxSyncedDocBytes+256)), 0o600)
	_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_big", WorkspaceID: "ws_shared", SourceEngine: "musedesk", Title: "Big",
		SourcePath: bigDoc, MirrorPath: bigDoc, UpdatedAt: 100,
	})
	payload, err := orch.BuildVaultPayload()
	if err != nil || len(payload.Docs) != 1 || len(payload.Docs[0].Content) != maxSyncedDocBytes {
		t.Fatalf("BuildVaultPayload doc truncation failed: err=%v docs=%d", err, len(payload.Docs))
	}
	payload.Messages = []syncvault.SyncedMessage{
		{ThreadID: "th_1", From: "user", Text: "dup", TS: 20},
		{ThreadID: "th_1", From: "user", Text: "dup", TS: 20},
	}
	rep, err := orch.ImportVaultPayload(context.Background(), &payload)
	if err != nil || rep.MessagesAdded != 1 {
		t.Fatalf("ImportVaultPayload dedup failed: err=%v rep=%+v", err, rep)
	}
	agents, threads, _, _ := orch.Store().LoadAll()
	if len(agents) != 1 || !agents[0].IsPlatformAdmin || agents[0].ProfileJSON != `{"bio":"keep"}` || agents[0].TrustedRelayTargetsJSON != `["ag_2"]` {
		t.Fatalf("agent local metadata lost: %+v", agents)
	}
	if len(threads) != 1 || threads[0].NativeRefs["ag_1"] != "nat_99" || threads[0].WorkflowJSON != `{"step":"review"}` || threads[0].RelayMaxTurns != 5 {
		t.Fatalf("thread local metadata lost: %+v", threads)
	}
}

func TestSyncVaultWSNoPlaintextPassphraseAndAutoGuard(t *testing.T) {
	var mu sync.Mutex
	var sent []protocol.Envelope
	orch := New("host_ws", t.TempDir(), t.TempDir(), nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		sent = append(sent, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	orch.handleSyncSetAuto(context.Background(), true, "")
	if err := orch.saveSyncConfig(SyncLocalConfig{Passphrase: "top-secret-pass-999"}); err != nil {
		t.Fatal(err)
	}
	orch.handleSyncStatus(context.Background())

	raw, _ := json.Marshal(sent)
	if strings.Contains(string(raw), "top-secret-pass-999") {
		t.Fatalf("plaintext passphrase leaked over WS: %s", string(raw))
	}
	if !strings.Contains(string(raw), `"hasPassphrase":true`) || !strings.Contains(string(raw), `"ok":false`) {
		t.Fatalf("expected hasPassphrase=true and autoSync guard rejection, got %s", string(raw))
	}
}

func TestSyncVaultConcurrentMetaAndDirtyRace(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok-1" || r.Header.Get("X-Host-ID") != "host_race" || r.URL.RawQuery != "meta=1" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_ = json.NewEncoder(w).Encode(CloudVaultMeta{Exists: true, SHA256: "abc"})
	}))
	defer ts.Close()

	orch := New("host_race", t.TempDir(), t.TempDir(), nil, nil, nil)
	defer func() { _ = orch.Close() }()
	orch.ConfigureSyncEndpoint(ts.URL, "mac-1", "tok-1")

	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			orch.ConfigureSyncEndpoint(ts.URL, "mac-1", "tok-1")
			orch.MarkSyncDirty()
			if _, _, err := orch.syncEndpointSnapshot(); err != nil {
				t.Errorf("syncEndpointSnapshot: %v", err)
			}
			if meta := orch.FetchCloudVaultMeta(context.Background()); meta.Error != "" || !meta.Exists || meta.SHA256 != "abc" {
				t.Errorf("FetchCloudVaultMeta unexpected: %+v", meta)
			}
		}()
	}
	wg.Wait()
}
