package syncvault

import (
	"errors"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestSealOpenRoundTripAndWrongPassphrase(t *testing.T) {
	payload := VaultPayload{
		SourceHost: "lucnos-Mac-mini",
		Agents: []SyncedAgent{
			{ID: "a1", Name: "MuseDesk Lead", Role: "Full-Stack", Engine: "antigravity", WorkspacePath: "/Users/lucno/code/musedesk", GitRemote: "github.com/clycheng/musedesk"},
		},
		Threads: []SyncedThread{
			{ID: "dm-a1", Type: "dm", Name: "MuseDesk Lead", AgentID: "a1", WorkspacePath: "/Users/lucno/code/musedesk", GitRemote: "github.com/clycheng/musedesk"},
		},
		Messages: []SyncedMessage{
			{ThreadID: "dm-a1", From: "user", Text: "Keep all secrets local!", TS: 1700000001000},
			{ThreadID: "dm-a1", From: "a1", Engine: "antigravity", Text: "Encrypted with AES-256-GCM.", TS: 1700000002000},
		},
		Docs: []SyncedDoc{
			{ID: "doc1", WorkspaceID: "ws_shared", Title: "Architecture v2", Pinned: true, Content: "# Secret Architecture Plan"},
		},
		Schedules: []storage.ScheduleRow{
			{ID: "sch1", Name: "Daily Patrol", ThreadID: "dm-a1", Prompt: "Check health", Kind: "cron", CronExpr: "0 9 * * *", Enabled: true},
		},
	}

	env, err := Seal(payload, "my-strong-sync-passphrase")
	if err != nil {
		t.Fatalf("Seal failed: %v", err)
	}
	// Verify zero plaintext leakage inside ciphertext
	if strings.Contains(env.CiphertextB64, "Secret Architecture") || strings.Contains(env.CiphertextB64, "MuseDesk Lead") {
		t.Fatalf("plaintext leaked in ciphertext!")
	}
	if env.Stats.Agents != 1 || env.Stats.Messages != 2 || env.Stats.Docs != 1 || env.Stats.Schedules != 1 {
		t.Fatalf("unexpected stats: %+v", env.Stats)
	}

	// Wrong passphrase MUST fail with ErrWrongPassphrase
	if _, err := Open(env, "wrong-password"); !errors.Is(err, ErrWrongPassphrase) {
		t.Fatalf("expected ErrWrongPassphrase, got %v", err)
	}

	// Correct passphrase restores full payload cleanly
	got, err := Open(env, "my-strong-sync-passphrase")
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	if len(got.Agents) != 1 || got.Agents[0].GitRemote != "github.com/clycheng/musedesk" {
		t.Fatalf("unexpected agents: %+v", got.Agents)
	}
	if len(got.Messages) != 2 || got.Messages[1].Text != "Encrypted with AES-256-GCM." {
		t.Fatalf("unexpected messages: %+v", got.Messages)
	}
	if len(got.Docs) != 1 || got.Docs[0].Content != "# Secret Architecture Plan" {
		t.Fatalf("unexpected docs: %+v", got.Docs)
	}
}

func TestNormalizeGitRemote(t *testing.T) {
	cases := map[string]string{
		"git@github.com:Clycheng/MuseDesk.git":        "github.com/clycheng/musedesk",
		"https://github.com/Clycheng/MuseDesk.git":    "github.com/clycheng/musedesk",
		"https://token@github.com/Clycheng/MuseDesk/": "github.com/clycheng/musedesk",
	}
	for in, want := range cases {
		if got := NormalizeGitRemote(in); got != want {
			t.Fatalf("NormalizeGitRemote(%q) = %q, want %q", in, got, want)
		}
	}
}
