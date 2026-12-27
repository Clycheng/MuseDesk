package orchestrator

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/syncvault"
)

func initFakeGitRepo(t *testing.T, dir, remoteURL string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{
		{"init"},
		{"remote", "add", "origin", remoteURL},
	} {
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v failed: %v (%s)", args, err, string(out))
		}
	}
}

func TestOrchestratorVaultCrossHostRoundTripAndGitRemap(t *testing.T) {
	// 1. Mock Zero-Knowledge Relay Server storing ONLY ciphertext
	var mu sync.Mutex
	var storedRaw []byte
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer dev_tok" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		switch r.Method {
		case http.MethodPut:
			var env syncvault.VaultEnvelope
			if err := json.NewDecoder(r.Body).Decode(&env); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			storedRaw, _ = json.Marshal(env)
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "sha256": env.SHA256})
		case http.MethodGet:
			if len(storedRaw) == 0 {
				_ = json.NewEncoder(w).Encode(map[string]any{"exists": false})
				return
			}
			var env syncvault.VaultEnvelope
			_ = json.Unmarshal(storedRaw, &env)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"exists":     true,
				"sha256":     env.SHA256,
				"sourceHost": env.SourceHost,
				"sizeBytes":  len(storedRaw),
				"updatedAt":  env.UpdatedAt,
				"stats":      env.Stats,
				"envelope":   env,
			})
		}
	}))
	defer ts.Close()

	// 2. Host A (Mac mini) with repo at /tmp/.../macmini/MuseDesk
	repoA := filepath.Join(t.TempDir(), "macmini-musedesk")
	initFakeGitRepo(t, repoA, "git@github.com:Clycheng/MuseDesk.git")

	orchA := New("host_macmini", t.TempDir(), repoA, nil, nil, nil)
	defer orchA.Close()
	orchA.ConfigureSyncEndpoint(ts.URL, "lucnos-Mac-mini", "dev_tok")

	agent := orchA.CreateAgent("MuseDesk 负责人", "全栈开发", protocol.EngineAntigravity, repoA)
	dmID := "dm-" + agent.ID
	_ = orchA.Store().AppendMessage(storage.MessageRow{
		ThreadID: dmID, From: "user", Text: "把 E2EE 跨电脑同步做完", TS: 1700000001000,
	})
	_ = orchA.Store().AppendMessage(storage.MessageRow{
		ThreadID: dmID, From: agent.ID, Engine: "antigravity", Text: "没问题，立刻落地零明文加密同步", TS: 1700000002000,
	})
	_, _ = orchA.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: dmID, Slot: "decision", Content: "服务器只存 AES-256-GCM 密文", Source: "user_locked", Locked: true,
	})
	docFile := filepath.Join(t.TempDir(), "arch.md")
	_ = os.WriteFile(docFile, []byte("# MuseDesk Architecture\nZero-Knowledge Vault."), 0o600)
	_ = orchA.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_arch", WorkspaceID: "ws_shared", SourceEngine: "antigravity",
		Title: "MuseDesk Architecture", SourcePath: docFile, MirrorPath: docFile,
		Pinned: true, Summary: "Zero-Knowledge Vault", UpdatedAt: 1700000003000,
	})

	// Push encrypted vault from Host A
	pass := "my-secret-passphrase-2026"
	env, size, err := orchA.PushVaultToCloud(context.Background(), pass, true, nil)
	if err != nil {
		t.Fatalf("PushVaultToCloud failed: %v", err)
	}
	if size == 0 || env.Stats.Agents != 1 || env.Stats.Messages != 3 || env.Stats.Docs != 1 || env.Stats.MemoryItems != 1 {
		t.Fatalf("unexpected vault stats: %+v (size=%d)", env.Stats, size)
	}

	// Delete Host A's repo dir so Host B MUST resolve via Git remote instead of same path!
	_ = os.RemoveAll(repoA)

	// 3. Host B (Brand-new MacBook Pro) with DIFFERENT local path for the same GitHub repo
	repoB := filepath.Join(t.TempDir(), "mbp-code", "musedesk")
	initFakeGitRepo(t, repoB, "https://github.com/clycheng/musedesk.git") // HTTPS + lowercase!

	orchB := New("host_mbp", t.TempDir(), repoB, nil, nil, nil)
	defer orchB.Close()
	orchB.ConfigureSyncEndpoint(ts.URL, "MacBook-Pro", "dev_tok")

	// Wrong passphrase MUST fail
	if _, _, err := orchB.PullVaultFromCloud(context.Background(), "wrong-pass", false); err == nil {
		t.Fatalf("expected error with wrong passphrase")
	}

	// Correct passphrase pulls, decrypts, remaps workspace via Git remote, and restores everything
	rep, _, err := orchB.PullVaultFromCloud(context.Background(), pass, true)
	if err != nil {
		t.Fatalf("PullVaultFromCloud failed: %v", err)
	}
	if rep.AgentsMerged != 1 || rep.ThreadsMerged != 1 || rep.MessagesAdded != 3 || rep.DocsMerged != 1 || rep.MemoryItemsMerged != 1 {
		t.Fatalf("unexpected import report: %+v", rep)
	}

	// Verify automatic Git-remote workspace remap on Host B!
	agentsB, threadsB, msgsB, _ := orchB.Store().LoadAll()
	if len(agentsB) != 1 || agentsB[0].WorkspacePath != repoB {
		t.Fatalf("expected agent workspace remapped to %q, got %+v", repoB, agentsB)
	}
	if len(threadsB) != 1 || threadsB[0].WorkspacePath != repoB {
		t.Fatalf("expected thread workspace remapped to %q, got %+v", repoB, threadsB)
	}
	if len(msgsB[dmID]) != 3 {
		t.Fatalf("expected 3 messages, got %d", len(msgsB[dmID]))
	}
	// Verify NativeRefs cleared so Host B triggers 4-layer Bootstrap on first message
	if len(threadsB[0].NativeRefs) != 0 {
		t.Fatalf("expected empty NativeRefs on target host, got %+v", threadsB[0].NativeRefs)
	}
	// Verify Working Memory restored
	memsB, _ := orchB.Store().ListMemoryItems(dmID)
	if len(memsB) != 1 || !memsB[0].Locked {
		t.Fatalf("expected 1 locked memory item restored, got %+v", memsB)
	}
	// Verify idempotency: pulling a second time MUST NOT duplicate messages!
	rep2, _, err := orchB.PullVaultFromCloud(context.Background(), pass, false)
	if err != nil {
		t.Fatalf("second PullVaultFromCloud failed: %v", err)
	}
	if rep2.MessagesAdded != 0 {
		t.Fatalf("expected 0 duplicate messages on second pull, got %d", rep2.MessagesAdded)
	}
}
