package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestAPIToolsSpillReadableByOwnerIsolatedAcrossSessionsAndCleanedOnClose(t *testing.T) {
	wsA := t.TempDir()
	wsB := t.TempDir()

	makeSess := func(ws string, adminJSON string, skillBody string) *apiSession {
		return &apiSession{
			cfg: config.CustomEngineConfig{
				ID: "custom-api",
			},
			opts: SessionOptions{
				WorkspacePath: ws,
				Permission:    protocol.PermissionAuto,
				SkillRead: func(name string) (string, error) {
					return skillBody, nil
				},
				AdminAuthorized: func() bool { return true },
				AdminListResources: func(_ context.Context, _ []string, _ string) (string, error) {
					return adminJSON, nil
				},
			},
			events:       make(chan protocol.AgentEvent, 32),
			baseCtx:      context.Background(),
			baseCancel:   func() {},
			pendingPerms: map[string]chan bool{},
			alive:        true,
		}
	}

	// Large structured payloads (> 6 KB) for admin_list_resources and skill_read.
	items := make([]map[string]string, 0, 80)
	for i := 0; i < 80; i++ {
		items = append(items, map[string]string{
			"id":   fmt.Sprintf("emp_%03d", i),
			"name": fmt.Sprintf("员工_%03d_%s", i, strings.Repeat("能力描述", 12)),
		})
	}
	adminBytes, _ := json.Marshal(map[string]any{"ok": true, "employees": items})
	if len(adminBytes) <= diagnostics.MaxInlineToolOutputBytes {
		t.Fatalf("admin fixture too small: %d", len(adminBytes))
	}
	bigSkill := "# Full Skill Workflow\n" + strings.Repeat("Step instruction line with detail.\n", 200)

	sessA := makeSess(wsA, string(adminBytes), bigSkill)
	sessB := makeSess(wsB, "{}", "")
	defer func() { _ = sessB.Close() }()

	// 1. Structured admin JSON > 4 KB must remain intact valid JSON (never truncated/spilled).
	adminOut, ok := sessA.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_admin",
		Name:      "musedesk_admin_list_resources",
		Arguments: `{}`,
	})
	if !ok {
		t.Fatalf("musedesk_admin_list_resources failed: %s", adminOut)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(adminOut), &parsed); err != nil {
		t.Fatalf("admin JSON corrupted by truncation: %v\npreview: %s", err, adminOut[:min(len(adminOut), 300)])
	}

	// 2. skill_read > 4 KB must preserve full SKILL.md without spilling/truncating.
	skillOut, ok := sessA.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_skill",
		Name:      "skill_read",
		Arguments: `{"name":"big-skill"}`,
	})
	if !ok || skillOut != bigSkill {
		t.Fatalf("skill_read was unexpectedly altered (ok=%v len=%d want=%d)", ok, len(skillOut), len(bigSkill))
	}

	// 3. run_command > 4 KB spills into sessA's private spillDir; sessA can read it back via fs_read.
	cmdOut, ok := sessA.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_cmd",
		Name:      "run_command",
		Arguments: `{"command":"python3 -c 'print(\"\\n\".join(f\"row-{i:03d}-\" + \"z\"*60 for i in range(120)))'"}`,
	})
	if !ok || !strings.Contains(cmdOut, "Full output saved to: ") {
		t.Fatalf("expected large run_command output to spill, got ok=%v out=%s", ok, cmdOut)
	}
	var spilledPath string
	for _, line := range strings.Split(cmdOut, "\n") {
		if strings.HasPrefix(line, "Full output saved to: ") {
			spilledPath = strings.TrimSpace(strings.TrimPrefix(line, "Full output saved to: "))
			break
		}
	}
	if spilledPath == "" {
		t.Fatalf("missing spilled path in output: %s", cmdOut)
	}

	// Session A can read its own spilled output via fs_read (even middle line row-060!).
	readArgs, _ := json.Marshal(map[string]any{"path": spilledPath, "start_line": 55, "max_lines": 15})
	readOut, ok := sessA.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_read_own",
		Name:      "fs_read",
		Arguments: string(readArgs),
	})
	if !ok || !strings.Contains(readOut, "row-060-") {
		t.Fatalf("owner session failed to fs_read its own spilled file: ok=%v out=%s", ok, readOut)
	}

	// Session A CANNOT write to its own spill dir via fs_write (read-only).
	writeArgs, _ := json.Marshal(map[string]any{"path": spilledPath, "content": "overwrite"})
	writeOut, ok := sessA.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_write_spill",
		Name:      "fs_write",
		Arguments: string(writeArgs),
	})
	if ok || !strings.Contains(writeOut, "outside workspace boundary") {
		t.Fatalf("expected fs_write to spill dir to be denied, got ok=%v out=%s", ok, writeOut)
	}

	// Session B (different workspace/session) CANNOT read Session A's spilled file!
	readOtherOut, ok := sessB.executeToolCall(context.Background(), "t2", apiToolCall{
		ID:        "c_read_other",
		Name:      "fs_read",
		Arguments: string(readArgs),
	})
	if ok || !strings.Contains(readOtherOut, "outside workspace boundary") {
		t.Fatalf("cross-session fs_read of spill file must be denied, got ok=%v out=%s", ok, readOtherOut)
	}

	// 4. Closing Session A deletes its private spillDir cleanly.
	spillDir := filepath.Dir(spilledPath)
	_ = sessA.Close()
	if _, err := os.Stat(spillDir); !os.IsNotExist(err) {
		t.Fatalf("expected spillDir %q to be deleted on session Close(), stat err=%v", spillDir, err)
	}
}
