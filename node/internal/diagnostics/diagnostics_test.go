package diagnostics

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestRedactFiveIronRulesAndNegativeSentinels(t *testing.T) {
	sentinels := []string{
		"sk-ant-api03-SUPERSECRET99999999",
		"sk-proj-OpenAISecretToken12345678",
		"AIzaSyDummyGoogleSecretKey1234567890",
		"ghp_GitHubPersonalSecretToken123456",
		"AKIAIOSFODNN7EXAMPLE",
		"Bearer eyJhbGciOiJIUzI1NiJ9.super.secret",
		"devtok_known_runtime_secret_998877",
		"ipctok_known_ipc_secret_554433",
		"/Users/alice_secret_user/Projects/topsecret",
		`/home/bob_secret_user/.musedesk/engines.json`,
		`C:\Users\charlie_win_user\AppData\Roaming\musedesk`,
		"PRIVATE_CHAT_SENTINEL_DO_NOT_EXPORT",
	}

	ring := NewErrorRing(MaxRecentErrors)
	ring.Record("driver", "auth_err",
		"failed with sk-ant-api03-SUPERSECRET99999999 and sk-proj-OpenAISecretToken12345678 at /Users/alice_secret_user/Projects/topsecret",
		"devtok_known_runtime_secret_998877", "ipctok_known_ipc_secret_554433",
	)
	ring.Record("connector", "ws_err",
		"Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.super.secret device_token=devtok_known_runtime_secret_998877 token=ipctok_known_ipc_secret_554433",
		"devtok_known_runtime_secret_998877", "ipctok_known_ipc_secret_554433",
	)
	ring.Record("plugin", "env_err",
		`keys AIzaSyDummyGoogleSecretKey1234567890 ghp_GitHubPersonalSecretToken123456 AKIAIOSFODNN7EXAMPLE in C:\Users\charlie_win_user\AppData\Roaming\musedesk and /home/bob_secret_user/.musedesk/engines.json`,
	)

	// Prepare SQLite with private chat content to confirm CollectSQLiteStats never leaks chat text.
	dataDir := t.TempDir()
	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("storage.Open: %v", err)
	}
	_ = st.SaveAgent(storage.AgentRow{ID: "ag_1", Name: "Dev", Role: "Eng", Engine: "claude", WorkspacePath: dataDir, Status: "idle"})
	_ = st.SaveThread(storage.ThreadRow{ID: "th_1", Type: "group", Name: "SecretGroup", WorkspacePath: dataDir, RelayCheckpointJSON: `{"status":"paused","roundLimit":8,"executedTurns":8,"nextContinueBonus":10,"pausedAt":123}`})
	_ = st.AppendMessage(storage.MessageRow{ThreadID: "th_1", From: "user", Text: "PRIVATE_CHAT_SENTINEL_DO_NOT_EXPORT", TS: 1})
	_ = st.Close()

	dbStats := CollectSQLiteStats(dataDir)
	if dbStats.AgentCount != 1 || dbStats.ThreadCount != 1 || dbStats.PausedRelayCheckpoints != 1 {
		t.Fatalf("unexpected sqlite stats: %+v", dbStats)
	}
	if !dbStats.Writable || dbStats.SizeBytes <= 0 {
		t.Fatalf("expected writable sqlite with size > 0, got %+v", dbStats)
	}

	rep := &Report{
		SchemaVersion: SchemaVersion,
		Source:        "cli_doctor",
		NodeVersion:   "0.6.5",
		OS:            runtime.GOOS,
		Arch:          runtime.GOARCH,
		GoVersion:     runtime.Version(),
		UptimeSec:     42,
		ServerHost:    "https://user:pass@musedesk.cc:443/ws/host?token=devtok_known_runtime_secret_998877",
		Engines: []EngineItem{
			{ID: "deepseek", DisplayName: "DeepSeek", Kind: "api_openai", Installed: true, Ready: true, Enabled: true, Model: "deepseek-chat", APIKeyStatus: "configured"},
		},
		Runtime: Runtime{
			AgentCount:             dbStats.AgentCount,
			ThreadCount:            dbStats.ThreadCount,
			PausedRelayCheckpoints: dbStats.PausedRelayCheckpoints,
			SQLiteSizeBytes:        dbStats.SizeBytes,
			SQLiteWritable:         dbStats.Writable,
		},
		RecentErrors: ring.Snapshot(),
	}

	raw, err := MarshalRedactedJSON(rep, "devtok_known_runtime_secret_998877", "ipctok_known_ipc_secret_554433")
	if err != nil {
		t.Fatalf("MarshalRedactedJSON: %v", err)
	}
	text := string(raw)

	var parsed Report
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("marshaled output is invalid JSON: %v\n%s", err, text)
	}
	if parsed.ServerHost != "musedesk.cc" {
		t.Fatalf("expected ServerHost hostname-only 'musedesk.cc', got %q", parsed.ServerHost)
	}
	if parsed.Engines[0].APIKeyStatus != "configured" {
		t.Fatalf("expected apiKeyStatus preserved as 'configured', got %q", parsed.Engines[0].APIKeyStatus)
	}

	for _, sentinel := range sentinels {
		if strings.Contains(text, sentinel) {
			t.Fatalf("SECURITY VIOLATION: sentinel %q leaked in diagnostic JSON:\n%s", sentinel, text)
		}
	}
	for _, userFrag := range []string{"alice_secret_user", "bob_secret_user", "charlie_win_user"} {
		if strings.Contains(text, userFrag) {
			t.Fatalf("PRIVACY VIOLATION: OS username %q leaked in diagnostic JSON:\n%s", userFrag, text)
		}
	}
	if home, err := os.UserHomeDir(); err == nil && len(home) > 3 && strings.Contains(text, home) {
		t.Fatalf("PRIVACY VIOLATION: local home dir %q leaked in diagnostic JSON:\n%s", home, text)
	}
}

func TestErrorRingCapacityAndTruncationAndAtomic0600(t *testing.T) {
	ring := NewErrorRing(MaxRecentErrors)
	longMsg := strings.Repeat("错", 400)
	for i := 0; i < 25; i++ {
		ring.Record("orchestrator", "err", longMsg)
	}
	snap := ring.Snapshot()
	if len(snap) != MaxRecentErrors {
		t.Fatalf("expected capped ring length %d, got %d", MaxRecentErrors, len(snap))
	}
	for _, e := range snap {
		if rc := utf8.RuneCountInString(e.Message); rc > MaxErrorMessageRunes {
			t.Fatalf("expected error message <= %d runes, got %d", MaxErrorMessageRunes, rc)
		}
	}

	outFile := filepath.Join(t.TempDir(), "sub", "diag.json")
	if err := WriteAtomic0600(outFile, []byte(`{"ok":true}`)); err != nil {
		t.Fatalf("WriteAtomic0600: %v", err)
	}
	info, err := os.Stat(outFile)
	if err != nil {
		t.Fatalf("stat exported file: %v", err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("expected 0600 permissions, got %#o", info.Mode().Perm())
	}
}
