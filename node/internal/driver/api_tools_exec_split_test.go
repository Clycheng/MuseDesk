package driver

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestAPIToolsExecSplitArgHelpers(t *testing.T) {
	if !argBoolDefault(nil, "k", true) || argBoolDefault(map[string]any{"k": "bad"}, "k", false) {
		t.Fatal("argBoolDefault fallback mismatch")
	}
	if !argBoolDefault(map[string]any{"k": true}, "k", false) || argBoolDefault(map[string]any{"k": false}, "k", true) {
		t.Fatal("argBoolDefault bool parse mismatch")
	}
	if argStringSlice(nil, "a") != nil || argStringSlice(map[string]any{"a": 123}, "a") != nil {
		t.Fatal("expected nil for missing/non-slice")
	}
	if got := argStringSlice(map[string]any{"a": []string{" x ", "", "y"}}, "a"); !reflect.DeepEqual(got, []string{"x", "y"}) {
		t.Fatalf("[]string parse got %v", got)
	}
	if got := argStringSlice(map[string]any{"a": []any{" a ", 42, "  ", "b"}}, "a"); !reflect.DeepEqual(got, []string{"a", "b"}) {
		t.Fatalf("[]any parse got %v", got)
	}
}

func TestAPIToolsExecSplitSummaryRefiners(t *testing.T) {
	if _, _, matched := refineRelaySendToolSummary("{bad", nil); matched {
		t.Fatal("invalid json must not match")
	}
	s, ok, matched := refineRelaySendToolSummary(`{"ok":true,"targetName":"QA","mode":"handoff"}`, nil)
	if !matched || !ok || !strings.Contains(s, "转交 QA") {
		t.Fatalf("unexpected relay handoff summary: %q ok=%v matched=%v", s, ok, matched)
	}
	for _, st := range []string{"blocked_hop_limit", "blocked_notify_terminal", "blocked_rate_limit", "rejected_by_user", "other"} {
		msg, rok, rmatched := refineRelaySendToolSummary(`{"ok":false,"status":"`+st+`"}`, nil)
		if !rmatched || rok || msg == "" {
			t.Fatalf("unexpected relay blocked summary for %s: %q", st, msg)
		}
	}

	if _, _, matched := refineAdminToolSummary("musedesk_admin_apply_plan", "{bad"); matched {
		t.Fatal("invalid admin json must not match")
	}
	if msg, ok, m := refineAdminToolSummary("musedesk_admin_list_resources", `{"ok":true}`); !m || !ok || !strings.Contains(msg, "已获取") {
		t.Fatalf("unexpected admin list ok: %q", msg)
	}
	for _, st := range []string{"rejected_by_user", "partial_failed", "blocked_not_admin"} {
		msg, ok, m := refineAdminToolSummary("musedesk_admin_apply_plan", `{"ok":false,"status":"`+st+`"}`)
		if !m || ok || msg == "" {
			t.Fatalf("unexpected admin apply err for %s: %q", st, msg)
		}
	}
}

func TestAPIToolsExecSplitFSWriteAtomicAndPrepare(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "sub", "note.txt")
	content, err := prepareFSWriteContent("overwrite", target, "sub/note.txt", map[string]any{"content": "hello world"})
	if err != nil || content != "hello world" {
		t.Fatalf("prepare overwrite failed: %v %q", err, content)
	}
	if err := commitAtomicFileWrite(target, content); err != nil {
		t.Fatalf("commitAtomicFileWrite failed: %v", err)
	}
	replaced, err := prepareFSWriteContent("replace", target, "sub/note.txt", map[string]any{"old_text": "world", "new_text": "musedesk"})
	if err != nil || replaced != "hello musedesk" {
		t.Fatalf("prepare replace failed: %v %q", err, replaced)
	}
	if err := commitAtomicFileWrite(target, replaced); err != nil {
		t.Fatalf("commit overwrite failed: %v", err)
	}
	raw, err := os.ReadFile(target)
	if err != nil || string(raw) != "hello musedesk" {
		t.Fatalf("unexpected file content: %q err=%v", string(raw), err)
	}
	if _, err := prepareFSWriteContent("replace", target, "sub/note.txt", map[string]any{"old_text": "missing"}); err == nil {
		t.Fatal("expected error when old_text missing")
	}
	if _, err := prepareFSWriteContent("invalid", target, "sub/note.txt", nil); err == nil {
		t.Fatal("expected error on invalid mode")
	}
}

func TestAPIToolsExecSplitCmdHelpersAndOutput(t *testing.T) {
	if cmd := buildWindowsToolCmdLine("echo hi"); !strings.Contains(cmd, "chcp 65001") || !strings.Contains(cmd, "echo hi") {
		t.Fatalf("unexpected win cmd: %q", cmd)
	}
	if sh, args := buildToolShellCommand("windows", "dir"); sh != "cmd.exe" || args != nil {
		t.Fatalf("unexpected windows shell: %q %v", sh, args)
	}
	if sh, args := buildToolShellCommand("linux", "ls"); sh != "/bin/sh" || !reflect.DeepEqual(args, []string{"-c", "ls"}) {
		t.Fatalf("unexpected unix shell: %q %v", sh, args)
	}
	base := []string{"FOO=bar", "pythonutf8=0"}
	if got := appendUTF8CommandEnv("linux", base); !reflect.DeepEqual(got, base) {
		t.Fatalf("unix env should pass through: %v", got)
	}
	winEnv := appendUTF8CommandEnv("windows", base)
	joined := strings.Join(winEnv, ";")
	if !strings.Contains(joined, "PYTHONUTF8=1") || !strings.Contains(joined, "PYTHONIOENCODING=utf-8") {
		t.Fatalf("windows env missing utf8 vars: %v", winEnv)
	}
	maxSec := int(apiMaxCmdTimeout.Seconds())
	if clampToolCommandTimeout(map[string]any{"timeout_seconds": 0}) != maxSec || clampToolCommandTimeout(map[string]any{"timeout_seconds": maxSec + 99}) != maxSec {
		t.Fatal("clampToolCommandTimeout out-of-range mismatch")
	}
	if out := formatToolCommandOutput(true, 10, nil, "", true); !strings.Contains(out, "timed out after 10s") || !strings.Contains(out, "(no output)") || !strings.Contains(out, "truncated") {
		t.Fatalf("unexpected timeout output: %q", out)
	}
	if out := formatToolCommandOutput(false, 10, errors.New("boom"), "partial", false); !strings.Contains(out, "Command failed: boom") || !strings.Contains(out, "partial\n") {
		t.Fatalf("unexpected error output: %q", out)
	}
	if out := formatToolCommandOutput(false, 10, nil, "ok\n", false); !strings.HasPrefix(out, "Exit code: 0\nok\n") {
		t.Fatalf("unexpected ok output: %q", out)
	}
}
