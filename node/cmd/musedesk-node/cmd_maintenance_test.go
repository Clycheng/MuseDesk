package main

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func execMaintenanceCLI(t *testing.T, args ...string) string {
	t.Helper()
	cmd := newMaintenanceCmd()
	var buf bytes.Buffer
	cmd.SetOut(&buf)
	cmd.SetErr(&buf)
	cmd.SetArgs(args)
	if err := cmd.Execute(); err != nil {
		t.Fatalf("maintenance %v failed: %v\nout=%s", args, err, buf.String())
	}
	return buf.String()
}

func TestMaintenanceCLI_OfflineJSONContract(t *testing.T) {
	home := t.TempDir()
	t.Setenv("MUSEDESK_HOME", home)

	scratchDir := filepath.Join(home, "scratch")
	if err := os.MkdirAll(scratchDir, 0o700); err != nil {
		t.Fatal(err)
	}
	staleFile := filepath.Join(scratchDir, "expired.bin")
	if err := os.WriteFile(staleFile, bytes.Repeat([]byte("z"), 4096), 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-10 * 24 * time.Hour)
	if err := os.Chtimes(staleFile, old, old); err != nil {
		t.Fatal(err)
	}

	// 1. status --json
	var statusRep protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execMaintenanceCLI(t, "status", "--json")), &statusRep); err != nil {
		t.Fatalf("invalid status JSON: %v", err)
	}
	if statusRep.Mode != "status" || statusRep.ManagedBytes < 4096 || !statusRep.Config.AutoEnabled {
		t.Fatalf("unexpected status report: %+v", statusRep)
	}

	// 2. dry-run --json
	var dryRep protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execMaintenanceCLI(t, "dry-run", "--json")), &dryRep); err != nil {
		t.Fatalf("invalid dry-run JSON: %v", err)
	}
	if dryRep.Mode != "dry_run" || dryRep.TotalReclaimableBytes < 4096 {
		t.Fatalf("expected >=4096 reclaimable in dry-run, got %+v", dryRep)
	}
	if _, err := os.Stat(staleFile); err != nil {
		t.Fatalf("dry-run must not delete files: %v", err)
	}

	// 3. clean --json
	var cleanRep protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execMaintenanceCLI(t, "clean", "--json")), &cleanRep); err != nil {
		t.Fatalf("invalid clean JSON: %v", err)
	}
	if cleanRep.Mode != "clean" || cleanRep.TotalFreedBytes < 4096 {
		t.Fatalf("expected >=4096 freed in clean, got %+v", cleanRep)
	}
	if _, err := os.Stat(staleFile); !os.IsNotExist(err) {
		t.Fatalf("expected stale scratch file deleted by clean")
	}

	// 4. config --auto=false --json
	var cfg protocol.MaintenanceConfig
	if err := json.Unmarshal([]byte(execMaintenanceCLI(t, "config", "--auto=false", "--json")), &cfg); err != nil {
		t.Fatalf("invalid config JSON: %v", err)
	}
	if cfg.AutoEnabled {
		t.Fatalf("expected autoEnabled=false after config update")
	}

	// Confirm persisted on subsequent status call.
	var statusAfter protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execMaintenanceCLI(t, "status", "--json")), &statusAfter); err != nil {
		t.Fatal(err)
	}
	if statusAfter.Config.AutoEnabled {
		t.Fatalf("expected autoEnabled=false persisted across CLI invocations")
	}
}

// Regression test for Wave 6S CR P0-1: when node.db is corrupt/unopenable (e.g. SQLITE_FULL),
// offline CLI MUST fail-closed on attachment refs and preserve all user attachments while still cleaning scratch.
func TestMaintenanceCLI_CorruptDBFailClosedProtectsAttachments(t *testing.T) {
	home := t.TempDir()
	t.Setenv("MUSEDESK_HOME", home)

	dataDir := filepath.Join(home, "data")
	attDir := filepath.Join(dataDir, "attachments")
	scratchDir := filepath.Join(home, "scratch")
	for _, d := range []string{attDir, scratchDir} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	// Corrupt node.db so storage.Open fails.
	if err := os.WriteFile(filepath.Join(dataDir, "node.db"), []byte("NOT_A_VALID_SQLITE_DATABASE_HEADER"), 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-15 * 24 * time.Hour)
	keepAtt := filepath.Join(attDir, "keep-me.png")
	if err := os.WriteFile(keepAtt, []byte("precious-user-photo"), 0o600); err != nil {
		t.Fatal(err)
	}
	_ = os.Chtimes(keepAtt, old, old)

	staleScratch := filepath.Join(scratchDir, "old-temp.bin")
	if err := os.WriteFile(staleScratch, bytes.Repeat([]byte("x"), 2048), 0o600); err != nil {
		t.Fatal(err)
	}
	_ = os.Chtimes(staleScratch, old, old)

	var cleanRep protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execMaintenanceCLI(t, "clean", "--json")), &cleanRep); err != nil {
		t.Fatalf("invalid clean JSON: %v", err)
	}
	if _, err := os.Stat(keepAtt); err != nil {
		t.Fatalf("P0-1 DATA LOSS: user attachment deleted when node.db failed to open: %v", err)
	}
	if _, err := os.Stat(staleScratch); !os.IsNotExist(err) {
		t.Fatalf("expected stale scratch still cleaned while attachment cleanup skipped")
	}

	foundSkip := false
	for _, cat := range cleanRep.Categories {
		if cat.Layer != "L3" {
			continue
		}
		for _, it := range cat.Items {
			if it.Action == "skipped" && it.Reason == "attachment_refs_unavailable" {
				foundSkip = true
			}
		}
	}
	if !foundSkip {
		t.Fatalf("expected L3 skipped(attachment_refs_unavailable) when node.db cannot open, categories=%+v", cleanRep.Categories)
	}
}

func runCLIGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=Clycheng",
		"GIT_AUTHOR_EMAIL=30332511+Clycheng@users.noreply.github.com",
		"GIT_COMMITTER_NAME=Clycheng",
		"GIT_COMMITTER_EMAIL=30332511+Clycheng@users.noreply.github.com",
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
	}
}

// Regression test for Wave 6S CR P1-1: offline CLI MUST load registered agents/threads CWDs
// from node.db and enforce L1 Gate 4 so clean merged worktrees bound to agents/threads are never removed.
func TestMaintenanceCLI_L1ProtectsRegisteredAgentAndThreadWorktrees(t *testing.T) {
	base := t.TempDir()
	home := filepath.Join(base, "musedesk-home")
	dataDir := filepath.Join(home, "data")
	t.Setenv("MUSEDESK_HOME", home)

	mainRepo := filepath.Join(base, "repo-main")
	if err := os.MkdirAll(mainRepo, 0o755); err != nil {
		t.Fatal(err)
	}
	runCLIGit(t, mainRepo, "init", "-b", "main")
	if err := os.WriteFile(filepath.Join(mainRepo, "README.md"), []byte("hello\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runCLIGit(t, mainRepo, "add", "README.md")
	runCLIGit(t, mainRepo, "commit", "-m", "initial")

	wtRegistered := filepath.Join(base, "wt-registered")
	wtUnused := filepath.Join(base, "wt-unused")
	runCLIGit(t, mainRepo, "worktree", "add", "-b", "feat/registered", wtRegistered, "main")
	runCLIGit(t, mainRepo, "worktree", "add", "-b", "feat/unused", wtUnused, "main")

	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_main", Name: "Main", RootPath: mainRepo}); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveAgent(storage.AgentRow{
		ID: "a_1", Name: "Dev", Role: "Engineer", Engine: "codex", WorkspacePath: wtRegistered, Status: "idle",
	}); err != nil {
		t.Fatal(err)
	}
	_ = st.Close()

	var cleanRep protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execMaintenanceCLI(t, "clean", "--json")), &cleanRep); err != nil {
		t.Fatalf("invalid clean JSON: %v", err)
	}
	if _, err := os.Stat(wtRegistered); err != nil {
		t.Fatalf("P1-1 DATA LOSS: registered agent worktree deleted by offline CLI: %v", err)
	}
	if _, err := os.Stat(wtUnused); !os.IsNotExist(err) {
		t.Fatalf("expected unused clean merged worktree removed by offline CLI")
	}

	foundSkip := false
	for _, cat := range cleanRep.Categories {
		if cat.Layer != "L1" {
			continue
		}
		for _, it := range cat.Items {
			if it.Action == "skipped" && it.Reason == "active_session_cwd" {
				foundSkip = true
			}
		}
	}
	if !foundSkip {
		t.Fatalf("expected L1 skipped(active_session_cwd) for registered worktree, categories=%+v", cleanRep.Categories)
	}
}
