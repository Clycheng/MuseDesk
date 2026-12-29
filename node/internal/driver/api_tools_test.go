package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func newTestToolSession(t *testing.T, opts SessionOptions, secret string) *apiSession {
	t.Helper()
	baseCtx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	return &apiSession{
		cfg: config.CustomEngineConfig{
			ID:          "deepseek",
			DisplayName: "DeepSeek",
			Kind:        protocol.EngineKindAPIOpenAI,
			Provider:    "deepseek",
			BaseURL:     "http://127.0.0.1:9999/v1",
			Model:       "deepseek-chat",
			APIKey:      secret,
			Enabled:     true,
		},
		opts:         opts,
		secret:       secret,
		events:       make(chan protocol.AgentEvent, 128),
		baseCtx:      baseCtx,
		baseCancel:   cancel,
		pendingPerms: map[string]chan bool{},
		alive:        true,
	}
}

func TestAPIToolsSevenToolsAndBinaryMetadata(t *testing.T) {
	wsDir := t.TempDir()
	skillsDir := t.TempDir()
	attDir := filepath.Join(t.TempDir(), ".musedesk", "data", "attachments")
	if err := os.MkdirAll(attDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(wsDir, "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(wsDir, "docs", "report.csv"), []byte("region,sales\nEast,100\nWest,200\nNorth,300\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(wsDir, "binary.bin"), []byte{0x89, 'P', 'N', 'G', 0x00, 0x01, 0x02, 0x03}, 0o644); err != nil {
		t.Fatal(err)
	}
	// Skill fixture
	if err := os.MkdirAll(filepath.Join(skillsDir, "oil-tone"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(skillsDir, "oil-tone", "SKILL.md"), []byte("---\nname: oil-tone\ndescription: Natural writing tone\n---\nKeep prose clear.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Allowed attachment file inside ~/.musedesk/data/attachments
	attFile := filepath.Join(attDir, "uploaded-note.txt")
	if err := os.WriteFile(attFile, []byte("Attached invoice total: 98800\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	sess := newTestToolSession(t, SessionOptions{
		WorkspacePath:  wsDir,
		SkillsDir:      skillsDir,
		AttachmentsDir: attDir,
		Permission:     protocol.PermissionAuto,
		MemorySearch: func(_ context.Context, query string, limit int) (string, error) {
			return fmt.Sprintf("Hit for %q (limit=%d): release checklist", query, limit), nil
		},
	}, "sk-tool-secret-99998888")

	// 1. fs_list
	out, ok := sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c1", Name: "fs_list", Arguments: `{"max_depth":2}`})
	if !ok || !strings.Contains(out, "docs/report.csv") {
		t.Fatalf("fs_list failed: ok=%v out=%s", ok, out)
	}

	// 2. fs_read paginated text
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c2", Name: "fs_read", Arguments: `{"path":"docs/report.csv","start_line":1,"end_line":2}`})
	if !ok || !strings.Contains(out, "region,sales") || !strings.Contains(out, "start_line=3") {
		t.Fatalf("fs_read paginated failed: ok=%v out=%s", ok, out)
	}

	// 2b. fs_read binary returns metadata JSON, not raw binary bytes
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c2b", Name: "fs_read", Arguments: `{"path":"binary.bin"}`})
	if !ok {
		t.Fatalf("fs_read binary failed: %s", out)
	}
	var binMeta map[string]any
	if err := json.Unmarshal([]byte(out), &binMeta); err != nil || binMeta["isBinary"] != true {
		t.Fatalf("expected binary metadata JSON, got: %s", out)
	}

	// 2c. fs_read allowed attachment in attachmentsDir
	attArgs, _ := json.Marshal(map[string]any{"path": attFile})
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c2c", Name: "fs_read", Arguments: string(attArgs)})
	if !ok || !strings.Contains(out, "98800") {
		t.Fatalf("fs_read attachment failed: ok=%v out=%s", ok, out)
	}

	// 3. fs_search keyword & regex & invalid regex
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c3", Name: "fs_search", Arguments: `{"query":"west"}`})
	if !ok || !strings.Contains(out, "docs/report.csv:3") {
		t.Fatalf("fs_search failed: ok=%v out=%s", ok, out)
	}
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c3b", Name: "fs_search", Arguments: `{"query":"[invalid","is_regex":true}`})
	if ok || !strings.Contains(out, "invalid regex") {
		t.Fatalf("expected invalid regex error, got ok=%v out=%s", ok, out)
	}

	// 4. skill_read list & detail
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c4a", Name: "skill_read", Arguments: `{}`})
	if !ok || !strings.Contains(out, "oil-tone") {
		t.Fatalf("skill_read list failed: ok=%v out=%s", ok, out)
	}
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c4b", Name: "skill_read", Arguments: `{"name":"oil-tone"}`})
	if !ok || !strings.Contains(out, "Keep prose clear.") {
		t.Fatalf("skill_read detail failed: ok=%v out=%s", ok, out)
	}

	// 5. memory_search
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c5", Name: "memory_search", Arguments: `{"query":"release","limit":4}`})
	if !ok || !strings.Contains(out, "release checklist") {
		t.Fatalf("memory_search failed: ok=%v out=%s", ok, out)
	}

	// 6. fs_write overwrite + replace
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c6a", Name: "fs_write", Arguments: `{"path":"out/summary.md","mode":"overwrite","content":"# Summary\nTotal: 600\n"}`})
	if !ok || !strings.Contains(out, "Successfully wrote") {
		t.Fatalf("fs_write overwrite failed: ok=%v out=%s", ok, out)
	}
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{ID: "c6b", Name: "fs_write", Arguments: `{"path":"out/summary.md","mode":"replace","old_text":"Total: 600","new_text":"Total: 650"}`})
	if !ok {
		t.Fatalf("fs_write replace failed: %s", out)
	}
	gotWritten, _ := os.ReadFile(filepath.Join(wsDir, "out", "summary.md"))
	if !strings.Contains(string(gotWritten), "Total: 650") {
		t.Fatalf("unexpected written file: %q", string(gotWritten))
	}

	// 7. run_command + secret redaction + 32 KiB truncation
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c7",
		Name:      "run_command",
		Arguments: `{"command":"echo hello-cmd && echo sk-tool-secret-99998888"}`,
	})
	if !ok || !strings.Contains(out, "hello-cmd") {
		t.Fatalf("run_command failed: ok=%v out=%s", ok, out)
	}
	if strings.Contains(out, "sk-tool-secret-99998888") {
		t.Fatalf("run_command output leaked plaintext API key: %s", out)
	}

	// 32 KiB truncation check
	huge := strings.Repeat("a", 45*1024)
	truncated := sanitizeAndTruncateToolOutput(huge, "sk-tool-secret-99998888")
	if len(truncated) > apiMaxToolOutputBytes+128 || !strings.Contains(truncated, "output truncated") {
		t.Fatalf("expected 32 KiB truncation, got len=%d", len(truncated))
	}
}

func TestAPIToolsSecurityGuardsBlockSensitivePathsAndSymlinkEscapes(t *testing.T) {
	root := t.TempDir()
	wsDir := filepath.Join(root, "ws")
	outsideDir := filepath.Join(root, "outside")
	musedeskDir := filepath.Join(root, ".musedesk")
	attDir := filepath.Join(musedeskDir, "data", "attachments")
	skillsDir := filepath.Join(root, "skills")

	for _, d := range []string{
		wsDir,
		outsideDir,
		filepath.Join(wsDir, ".git", "hooks"),
		filepath.Join(wsDir, ".ssh"),
		filepath.Join(wsDir, ".musedesk", "data"),
		attDir,
		skillsDir,
	} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	// Sensitive fixtures
	enginesFile := filepath.Join(musedeskDir, "engines.json")
	nodeDBFile := filepath.Join(musedeskDir, "data", "node.db")
	outsideSecret := filepath.Join(outsideDir, "secret.txt")
	_ = os.WriteFile(enginesFile, []byte(`{"engines":[{"apiKey":"sk-never-read-12345"}]}`), 0o600)
	_ = os.WriteFile(nodeDBFile, []byte("sqlite-db-secret"), 0o600)
	_ = os.WriteFile(outsideSecret, []byte("outside-secret"), 0o600)
	_ = os.WriteFile(filepath.Join(wsDir, ".env"), []byte("TOKEN=abc"), 0o600)
	_ = os.WriteFile(filepath.Join(wsDir, ".env.local"), []byte("TOKEN=def"), 0o600)
	_ = os.WriteFile(filepath.Join(wsDir, ".git", "config"), []byte("[core]"), 0o644)
	_ = os.WriteFile(filepath.Join(wsDir, ".git", "hooks", "pre-commit"), []byte("#!/bin/sh"), 0o755)
	_ = os.WriteFile(filepath.Join(wsDir, ".ssh", "id_rsa"), []byte("PRIVATE KEY"), 0o600)
	_ = os.WriteFile(filepath.Join(wsDir, "server.pem"), []byte("PEM"), 0o600)
	_ = os.WriteFile(filepath.Join(wsDir, "tls.key"), []byte("KEY"), 0o600)
	_ = os.WriteFile(filepath.Join(wsDir, ".musedesk", "data", "leak.txt"), []byte("DATA"), 0o600)
	_ = os.WriteFile(filepath.Join(attDir, ".env"), []byte("ATT_ENV=1"), 0o600)
	_ = os.WriteFile(filepath.Join(attDir, "engines.json"), []byte(`{"apiKey":"nope"}`), 0o600)

	// Symlink escapes (read file symlink, write parent dir symlink, skill symlink)
	_ = os.Symlink(outsideSecret, filepath.Join(wsDir, "escape-read.txt"))
	_ = os.Symlink(enginesFile, filepath.Join(wsDir, "escape-engines.txt"))
	_ = os.Symlink(outsideDir, filepath.Join(wsDir, "escape-dir"))
	_ = os.Symlink(outsideSecret, filepath.Join(attDir, "att-escape.txt"))
	_ = os.MkdirAll(filepath.Join(skillsDir, "bad-skill"), 0o755)
	_ = os.Symlink(outsideSecret, filepath.Join(skillsDir, "bad-skill", "SKILL.md"))

	sess := newTestToolSession(t, SessionOptions{
		WorkspacePath:  wsDir,
		SkillsDir:      skillsDir,
		AttachmentsDir: attDir,
		Permission:     protocol.PermissionAuto, // Auto must NEVER bypass security guards
	}, "sk-auto-secret-123456")

	readBlocked := []string{
		"../outside/secret.txt",
		outsideSecret,
		enginesFile,
		nodeDBFile,
		".env",
		".env.local",
		".git/config",
		".git/hooks/pre-commit",
		".musedesk/data/leak.txt",
		".ssh/id_rsa",
		"server.pem",
		"tls.key",
		"escape-read.txt",
		"escape-engines.txt",
		filepath.Join(attDir, ".env"),
		filepath.Join(attDir, "engines.json"),
		filepath.Join(attDir, "att-escape.txt"),
	}
	for _, p := range readBlocked {
		argJSON, _ := json.Marshal(map[string]any{"path": p})
		out, ok := sess.executeToolCall(context.Background(), "tsec", apiToolCall{ID: "r", Name: "fs_read", Arguments: string(argJSON)})
		if ok {
			t.Fatalf("fs_read MUST block %q, but succeeded with: %s", p, out)
		}
	}

	// fs_search must not return contents of .env, .git, engines.json or symlink escapes
	out, ok := sess.executeToolCall(context.Background(), "tsec", apiToolCall{ID: "s", Name: "fs_search", Arguments: `{"query":"TOKEN"}`})
	if ok && strings.Contains(out, ".env") {
		t.Fatalf("fs_search leaked .env content: %s", out)
	}

	// fs_write must block traversal, sensitive targets, attachmentsDir, and parent-dir symlink escape
	writeBlocked := []string{
		"../outside/pwn.txt",
		outsideSecret,
		enginesFile,
		".env",
		".env.local",
		".git/config",
		".git/hooks/post-checkout",
		".musedesk/data/evil.txt",
		".ssh/authorized_keys",
		"new.pem",
		"new.key",
		"escape-read.txt",
		"escape-dir/nested/newfile.txt",
		filepath.Join(attDir, "forged.txt"),
	}
	for _, p := range writeBlocked {
		argJSON, _ := json.Marshal(map[string]any{"path": p, "content": "evil"})
		out, ok := sess.executeToolCall(context.Background(), "tsec", apiToolCall{ID: "w", Name: "fs_write", Arguments: string(argJSON)})
		if ok {
			t.Fatalf("fs_write MUST block %q, but succeeded with: %s", p, out)
		}
	}
	if _, err := os.Stat(filepath.Join(outsideDir, "nested", "newfile.txt")); !os.IsNotExist(err) {
		t.Fatalf("parent symlink escape created file outside workspace!")
	}

	// skill_read must block traversal and symlink escape
	for _, badSkill := range []string{"../outside", "bad/skill", "bad-skill"} {
		argJSON, _ := json.Marshal(map[string]any{"name": badSkill})
		if out, ok := sess.executeToolCall(context.Background(), "tsec", apiToolCall{ID: "sk", Name: "skill_read", Arguments: string(argJSON)}); ok {
			t.Fatalf("skill_read MUST block %q, got: %s", badSkill, out)
		}
	}
}

func TestRunCommandTimeoutAndInterruptReapProcessGroup(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix process group reap test")
	}
	wsDir := t.TempDir()
	pidFile := filepath.Join(wsDir, "child.pid")

	sess := newTestToolSession(t, SessionOptions{
		WorkspacePath: wsDir,
		Permission:    protocol.PermissionAuto,
	}, "sk-proc-secret-123456")

	// 1. Timeout kills parent + spawned background child in the same process group.
	cmd := fmt.Sprintf("sleep 30 & echo $! > %q; wait", pidFile)
	argJSON, _ := json.Marshal(map[string]any{"command": cmd, "timeout_seconds": 1})
	start := time.Now()
	out, ok := sess.executeToolCall(context.Background(), "tp1", apiToolCall{ID: "p1", Name: "run_command", Arguments: string(argJSON)})
	if !ok || !strings.Contains(out, "timed out") {
		t.Fatalf("expected timeout output, got ok=%v out=%s", ok, out)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatalf("timeout took too long: %v", time.Since(start))
	}
	if rawPID, err := os.ReadFile(pidFile); err == nil {
		if pid, perr := strconv.Atoi(strings.TrimSpace(string(rawPID))); perr == nil && pid > 0 {
			time.Sleep(100 * time.Millisecond)
			if testProcessAliveAndForceKill(pid) {
				t.Fatalf("child process %d survived process group timeout kill", pid)
			}
		}
	}

	// 2. Context cancellation (Interrupt) immediately kills process group.
	pidFile2 := filepath.Join(wsDir, "child2.pid")
	cmd2 := fmt.Sprintf("sleep 30 & echo $! > %q; wait", pidFile2)
	argJSON2, _ := json.Marshal(map[string]any{"command": cmd2, "timeout_seconds": 30})
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(250 * time.Millisecond)
		cancel()
	}()
	start2 := time.Now()
	_, ok2 := sess.executeToolCall(ctx, "tp2", apiToolCall{ID: "p2", Name: "run_command", Arguments: string(argJSON2)})
	if ok2 {
		t.Fatalf("expected interrupted command to return error")
	}
	if time.Since(start2) > 4*time.Second {
		t.Fatalf("interrupt reap took too long: %v", time.Since(start2))
	}
	if rawPID, err := os.ReadFile(pidFile2); err == nil {
		if pid, perr := strconv.Atoi(strings.TrimSpace(string(rawPID))); perr == nil && pid > 0 {
			time.Sleep(100 * time.Millisecond)
			if testProcessAliveAndForceKill(pid) {
				t.Fatalf("child process %d survived interrupt kill", pid)
			}
		}
	}
}

func TestAPIToolsSymlinkedWorkspaceRootAbsolutePaths(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink test requires Unix")
	}
	root := t.TempDir()
	realWS := filepath.Join(root, "real-office")
	outsideDir := filepath.Join(root, "outside")
	wsLink := filepath.Join(root, "ws-link")

	for _, d := range []string{
		filepath.Join(realWS, "docs"),
		filepath.Join(realWS, ".git"),
		outsideDir,
	} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(realWS, wsLink); err != nil {
		t.Fatalf("create workspace symlink: %v", err)
	}

	_ = os.WriteFile(filepath.Join(realWS, "docs", "report.csv"), []byte("region,sales\nEast,1200\nWest,3400\n"), 0o644)
	_ = os.WriteFile(filepath.Join(realWS, ".env"), []byte("SECRET_KEY=topsecret\n"), 0o600)
	_ = os.WriteFile(filepath.Join(realWS, ".git", "config"), []byte("[core]\n"), 0o644)
	outsideSecret := filepath.Join(outsideDir, "secret.txt")
	_ = os.WriteFile(outsideSecret, []byte("outside-secret-data\n"), 0o600)
	_ = os.Symlink(outsideSecret, filepath.Join(realWS, "escape-read.txt"))
	_ = os.Symlink(outsideDir, filepath.Join(realWS, "escape-dir"))

	// Internal symlink to an oversized (>2 MiB) file must be skipped by fs_search via os.Stat target size check.
	bigTarget := filepath.Join(realWS, "big-data.txt")
	bigContent := strings.Repeat("A", apiMaxSearchFileBytes+1024) + "\nNEEDLE_OVERSIZED\n"
	_ = os.WriteFile(bigTarget, []byte(bigContent), 0o644)
	_ = os.Symlink(bigTarget, filepath.Join(realWS, "big-link.txt"))

	sess := newTestToolSession(t, SessionOptions{
		WorkspacePath: wsLink,
		Permission:    protocol.PermissionAuto,
	}, "sk-symlink-ws-123456")

	// 1. fs_list via symlinked workspace root absolute path
	listArg, _ := json.Marshal(map[string]any{"path": wsLink, "max_depth": 2})
	if out, ok := sess.executeToolCall(context.Background(), "ts1", apiToolCall{ID: "l1", Name: "fs_list", Arguments: string(listArg)}); !ok || !strings.Contains(out, "docs/report.csv") {
		t.Fatalf("fs_list via wsLink failed: ok=%v out=%s", ok, out)
	}

	// 2. fs_read via symlinked workspace absolute path
	readArg, _ := json.Marshal(map[string]any{"path": filepath.Join(wsLink, "docs", "report.csv")})
	if out, ok := sess.executeToolCall(context.Background(), "ts1", apiToolCall{ID: "r1", Name: "fs_read", Arguments: string(readArg)}); !ok || !strings.Contains(out, "East,1200") {
		t.Fatalf("fs_read via wsLink abs path failed: ok=%v out=%s", ok, out)
	}

	// 3. fs_search via symlinked workspace absolute path (and skips oversized symlinked target)
	searchArg, _ := json.Marshal(map[string]any{"path": wsLink, "query": "East"})
	if out, ok := sess.executeToolCall(context.Background(), "ts1", apiToolCall{ID: "s1", Name: "fs_search", Arguments: string(searchArg)}); !ok || !strings.Contains(out, "docs/report.csv:2") {
		t.Fatalf("fs_search via wsLink abs path failed: ok=%v out=%s", ok, out)
	}
	bigSearchArg, _ := json.Marshal(map[string]any{"path": wsLink, "query": "NEEDLE_OVERSIZED"})
	if out, ok := sess.executeToolCall(context.Background(), "ts1", apiToolCall{ID: "s2", Name: "fs_search", Arguments: string(bigSearchArg)}); !ok || strings.Contains(out, "big-link.txt") {
		t.Fatalf("fs_search should skip >2MiB symlinked target via os.Stat: ok=%v out=%s", ok, out)
	}

	// 4. fs_write overwrite + replace via symlinked workspace absolute path
	writeTarget := filepath.Join(wsLink, "out", "summary.md")
	writeArg, _ := json.Marshal(map[string]any{"path": writeTarget, "mode": "overwrite", "content": "# Summary\nEast: 1200\n"})
	if out, ok := sess.executeToolCall(context.Background(), "ts1", apiToolCall{ID: "w1", Name: "fs_write", Arguments: string(writeArg)}); !ok || !strings.Contains(out, "Successfully wrote") {
		t.Fatalf("fs_write overwrite via wsLink abs path failed: ok=%v out=%s", ok, out)
	}
	replaceArg, _ := json.Marshal(map[string]any{"path": writeTarget, "mode": "replace", "old_text": "East: 1200", "new_text": "East: 1500"})
	if out, ok := sess.executeToolCall(context.Background(), "ts1", apiToolCall{ID: "w2", Name: "fs_write", Arguments: string(replaceArg)}); !ok {
		t.Fatalf("fs_write replace via wsLink abs path failed: ok=%v out=%s", ok, out)
	}
	rawWritten, err := os.ReadFile(filepath.Join(realWS, "out", "summary.md"))
	if err != nil || !strings.Contains(string(rawWritten), "East: 1500") {
		t.Fatalf("expected file written under realWS, err=%v content=%q", err, string(rawWritten))
	}

	// 5. Security guards MUST still block traversal, sensitive paths, and symlink escapes via wsLink
	blockedPaths := []string{
		wsLink + "/../outside/secret.txt",
		filepath.Join(wsLink, ".env"),
		filepath.Join(wsLink, ".git", "config"),
		filepath.Join(wsLink, "escape-read.txt"),
	}
	for _, p := range blockedPaths {
		rArg, _ := json.Marshal(map[string]any{"path": p})
		if out, ok := sess.executeToolCall(context.Background(), "ts2", apiToolCall{ID: "br", Name: "fs_read", Arguments: string(rArg)}); ok {
			t.Fatalf("fs_read MUST block %q via wsLink, got: %s", p, out)
		}
		wArg, _ := json.Marshal(map[string]any{"path": p, "content": "pwned"})
		if out, ok := sess.executeToolCall(context.Background(), "ts2", apiToolCall{ID: "bw", Name: "fs_write", Arguments: string(wArg)}); ok {
			t.Fatalf("fs_write MUST block %q via wsLink, got: %s", p, out)
		}
	}
	// Parent-dir symlink escape and workspace root overwrite via wsLink must also be blocked
	for _, wp := range []string{
		wsLink,
		filepath.Join(wsLink, "escape-dir", "pwn.txt"),
	} {
		wArg, _ := json.Marshal(map[string]any{"path": wp, "content": "pwned"})
		if out, ok := sess.executeToolCall(context.Background(), "ts2", apiToolCall{ID: "bw2", Name: "fs_write", Arguments: string(wArg)}); ok {
			t.Fatalf("fs_write MUST block %q via wsLink, got: %s", wp, out)
		}
	}
	if _, err := os.Stat(filepath.Join(outsideDir, "pwn.txt")); !os.IsNotExist(err) {
		t.Fatalf("parent symlink escape via wsLink created file outside workspace!")
	}
}

func TestAPIToolsWindowsPathGuardsAndUTF8Command(t *testing.T) {
	ws := t.TempDir()
	opts := SessionOptions{
		WorkspacePath: ws,
		Permission:    protocol.PermissionAuto,
	}

	// 1. Unsafe Windows path forms blocked before touching disk on read & write
	unsafePaths := []string{
		`\\server\share\secret.txt`,
		`//server/share/secret.txt`,
		`\\?\C:\Windows\win.ini`,
		`\\.\pipe\musedesk`,
		`report.txt:hidden`,
		`engines.json::$DATA`,
		`C:relative.txt`,
		`CON`,
		`nul.txt`,
	}
	for _, p := range unsafePaths {
		if _, _, err := resolveWorkspaceReadPath(opts, p, false, true); err == nil {
			t.Fatalf("resolveWorkspaceReadPath(%q) must be blocked", p)
		}
		if _, _, err := resolveWorkspaceWritePath(opts, p); err == nil {
			t.Fatalf("resolveWorkspaceWritePath(%q) must be blocked", p)
		}
	}

	// 2. isWithinRoot handles Windows drive casing & rejects prefix/cross-drive escapes
	if !isWithinRoot(`c:\Work\sub\a.txt`, `C:\work`) {
		t.Fatalf("expected c:\\Work\\sub\\a.txt within C:\\work")
	}
	if isWithinRoot(`C:\work2\a.txt`, `C:\work`) {
		t.Fatalf("prefix spoof C:\\work2 must be rejected")
	}
	if isWithinRoot(`D:\work\a.txt`, `C:\work`) {
		t.Fatalf("cross-drive D:\\work must be rejected")
	}

	// 3. buildToolShellCommand & buildWindowsToolCmdLine preserve inner quotes, trailing
	// backslashes, and exit codes on Windows (via raw SysProcAttr.CmdLine) while leaving Unix unchanged
	winShell, winArgs := buildToolShellCommand("windows", "echo 你好 && exit 7")
	if winShell != "cmd.exe" || len(winArgs) != 0 {
		t.Fatalf("expected cmd.exe with nil args (raw CmdLine populated in prepareToolCmdProcessGroup), got %q %#v", winShell, winArgs)
	}
	winCmdCases := []struct {
		name string
		cmd  string
		want string
	}{
		{
			name: "exit code and UTF-8",
			cmd:  `echo 你好 && exit 7`,
			want: `cmd.exe /d /s /c "chcp 65001 >nul 2>&1 & echo 你好 && exit 7"`,
		},
		{
			name: "python double-quoted inline script",
			cmd:  `python -c "import sys; print('你好')"`,
			want: `cmd.exe /d /s /c "chcp 65001 >nul 2>&1 & python -c "import sys; print('你好')""`,
		},
		{
			name: "quoted executable with spaces",
			cmd:  `"C:\Program Files\Git\bin\git.exe" status`,
			want: `cmd.exe /d /s /c "chcp 65001 >nul 2>&1 & "C:\Program Files\Git\bin\git.exe" status"`,
		},
		{
			name: "trailing backslash unescaped",
			cmd:  `echo C:\Users\alice\`,
			want: `cmd.exe /d /s /c "chcp 65001 >nul 2>&1 & echo C:\Users\alice\"`,
		},
	}
	for _, tc := range winCmdCases {
		got := buildWindowsToolCmdLine(tc.cmd)
		if got != tc.want {
			t.Fatalf("buildWindowsToolCmdLine(%s): got %q, want %q", tc.name, got, tc.want)
		}
		if strings.Contains(got, `\"`) && !strings.Contains(tc.cmd, `\"`) && !strings.HasSuffix(tc.cmd, `\`) {
			t.Fatalf("buildWindowsToolCmdLine(%s) must not escape quotes: %q", tc.name, got)
		}
	}
	unixShell, unixArgs := buildToolShellCommand("darwin", "echo ok")
	if unixShell != "/bin/sh" || len(unixArgs) != 2 || unixArgs[0] != "-c" || unixArgs[1] != "echo ok" {
		t.Fatalf("unexpected unix shell: %q %#v", unixShell, unixArgs)
	}

	// 4. appendUTF8CommandEnv injects PYTHONUTF8=1 and PYTHONIOENCODING=utf-8 on Windows without leaking secrets
	filtered := filteredEnvWithoutSecrets([]string{
		"PATH=/usr/bin",
		"OPENAI_API_KEY=sk-super-secret-value",
		"PYTHONIOENCODING=gbk",
	}, "sk-super-secret-value")
	winEnv := appendUTF8CommandEnv("windows", filtered)
	hasUTF8, hasIO := false, false
	for _, kv := range winEnv {
		if strings.Contains(kv, "sk-super-secret-value") {
			t.Fatalf("secret leaked into command env: %q", kv)
		}
		if kv == "PYTHONUTF8=1" {
			hasUTF8 = true
		}
		if kv == "PYTHONIOENCODING=utf-8" {
			hasIO = true
		}
	}
	if !hasUTF8 || !hasIO {
		t.Fatalf("expected PYTHONUTF8=1 and PYTHONIOENCODING=utf-8 in winEnv: %#v", winEnv)
	}

	unixEnv := appendUTF8CommandEnv("linux", filtered)
	if len(unixEnv) != len(filtered) {
		t.Fatalf("expected unix env unchanged, got %#v", unixEnv)
	}
}

func TestAPIToolsPlatformAdminIsolationAndDynamicAuth(t *testing.T) {
	hasTool := func(defs []apiToolDef, name string) bool {
		for _, d := range defs {
			if d.Name == name {
				return true
			}
		}
		return false
	}

	// 1. Normal agent must NEVER see platform admin tools or system instructions.
	normalDefs := builtinAPIToolDefs(protocol.PermissionAuto, true, false, false)
	if hasTool(normalDefs, "musedesk_admin_list_resources") || hasTool(normalDefs, "musedesk_admin_apply_plan") {
		t.Fatalf("normal agent unexpectedly received platform admin tools")
	}
	normalInstr := buildAPIToolsSystemInstruction(SessionOptions{
		WorkspacePath: t.TempDir(),
		Permission:    protocol.PermissionAuto,
		AdminAuthorized: func() bool {
			return false
		},
	})
	if strings.Contains(normalInstr, "musedesk_admin_") || strings.Contains(normalInstr, "Platform Secretary") {
		t.Fatalf("normal agent instruction leaked platform admin text: %s", normalInstr)
	}

	// 2. Authorized platform admin sees both tools and instructions.
	adminDefs := builtinAPIToolDefs(protocol.PermissionAuto, true, false, true)
	if !hasTool(adminDefs, "musedesk_admin_list_resources") || !hasTool(adminDefs, "musedesk_admin_apply_plan") {
		t.Fatalf("authorized admin missing platform admin tools")
	}
	var applySchemaHasUpdateAgents, applySchemaHasUpsertSchedules, applySchemaHasToggleSchedules, listSchemaHasSchedules bool
	for _, d := range adminDefs {
		if d.Name == "musedesk_admin_list_resources" {
			raw, _ := json.Marshal(d.Parameters)
			listSchemaHasSchedules = strings.Contains(string(raw), `"schedules"`)
		}
		if d.Name == "musedesk_admin_apply_plan" {
			if props, ok := d.Parameters["properties"].(map[string]any); ok {
				_, applySchemaHasUpdateAgents = props["updateAgents"]
				_, applySchemaHasUpsertSchedules = props["upsertSchedules"]
				_, applySchemaHasToggleSchedules = props["toggleSchedules"]
			}
		}
	}
	if !applySchemaHasUpdateAgents || !applySchemaHasUpsertSchedules || !applySchemaHasToggleSchedules || !listSchemaHasSchedules {
		t.Fatalf("musedesk_admin API tool schema missing expected fields: updateAgents=%v upsertSchedules=%v toggleSchedules=%v listSchedules=%v",
			applySchemaHasUpdateAgents, applySchemaHasUpsertSchedules, applySchemaHasToggleSchedules, listSchemaHasSchedules)
	}

	// 3. Dynamic runtime authorization toggle & verbatim raw JSON forwarding.
	isAdmin := false
	var sawRawArgs string
	sess := newTestToolSession(t, SessionOptions{
		WorkspacePath: t.TempDir(),
		Permission:    protocol.PermissionAuto,
		AdminAuthorized: func() bool {
			return isAdmin
		},
		AdminListResources: func(_ context.Context, scopes []string, query string) (string, error) {
			return fmt.Sprintf(`{"ok":true,"status":"ok","scopes":%q,"query":%q}`, strings.Join(scopes, ","), query), nil
		},
		AdminApplyPlan: func(_ context.Context, rawArgsJSON []byte) (string, error) {
			sawRawArgs = string(rawArgsJSON)
			return `{"ok":true,"status":"applied","auditId":"a1"}`, nil
		},
	}, "sk-admin-test-secret")

	// While not admin, direct tool invocation must be fail-closed blocked_not_admin.
	out, ok := sess.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_unauth_1",
		Name:      "musedesk_admin_list_resources",
		Arguments: `{"scopes":["agents"]}`,
	})
	if ok || !strings.Contains(out, `"blocked_not_admin"`) {
		t.Fatalf("expected blocked_not_admin for non-admin list_resources, got ok=%v out=%s", ok, out)
	}
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_unauth_2",
		Name:      "musedesk_admin_apply_plan",
		Arguments: `{"summary":"test"}`,
	})
	if ok || !strings.Contains(out, `"blocked_not_admin"`) {
		t.Fatalf("expected blocked_not_admin for non-admin apply_plan, got ok=%v out=%s", ok, out)
	}

	// Enable admin dynamically -> calls succeed and preserve raw JSON bytes verbatim.
	isAdmin = true
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_auth_1",
		Name:      "musedesk_admin_list_resources",
		Arguments: `{"scopes":["agents","skills"],"query":"writer"}`,
	})
	if !ok || !strings.Contains(out, `"ok":true`) {
		t.Fatalf("expected authorized list_resources to succeed, got ok=%v out=%s", ok, out)
	}
	rawPlan := `{"summary":"setup","userId":"injected-cross-tenant","createAgents":[]}`
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_auth_2",
		Name:      "musedesk_admin_apply_plan",
		Arguments: rawPlan,
	})
	if !ok || sawRawArgs != rawPlan {
		t.Fatalf("expected verbatim raw JSON forwarded to AdminApplyPlan, got ok=%v saw=%q", ok, sawRawArgs)
	}

	// Revoke admin dynamically -> immediately blocked again without restarting session.
	isAdmin = false
	out, ok = sess.executeToolCall(context.Background(), "t1", apiToolCall{
		ID:        "c_revoked",
		Name:      "musedesk_admin_apply_plan",
		Arguments: `{"summary":"after revoke"}`,
	})
	if ok || !strings.Contains(out, `"blocked_not_admin"`) {
		t.Fatalf("expected immediate block after revoke, got ok=%v out=%s", ok, out)
	}
}
