package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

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

	execSub := func(args ...string) string {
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

	// 1. status --json
	var statusRep protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execSub("status", "--json")), &statusRep); err != nil {
		t.Fatalf("invalid status JSON: %v", err)
	}
	if statusRep.Mode != "status" || statusRep.ManagedBytes < 4096 || !statusRep.Config.AutoEnabled {
		t.Fatalf("unexpected status report: %+v", statusRep)
	}

	// 2. dry-run --json
	var dryRep protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execSub("dry-run", "--json")), &dryRep); err != nil {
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
	if err := json.Unmarshal([]byte(execSub("clean", "--json")), &cleanRep); err != nil {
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
	if err := json.Unmarshal([]byte(execSub("config", "--auto=false", "--json")), &cfg); err != nil {
		t.Fatalf("invalid config JSON: %v", err)
	}
	if cfg.AutoEnabled {
		t.Fatalf("expected autoEnabled=false after config update")
	}

	// Confirm persisted on subsequent status call.
	var statusAfter protocol.MaintenanceReport
	if err := json.Unmarshal([]byte(execSub("status", "--json")), &statusAfter); err != nil {
		t.Fatal(err)
	}
	if statusAfter.Config.AutoEnabled {
		t.Fatalf("expected autoEnabled=false persisted across CLI invocations")
	}
}
