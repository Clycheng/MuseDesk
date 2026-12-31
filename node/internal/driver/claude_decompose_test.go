package driver

import (
	"bytes"
	"context"
	"io"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type claudeTestBufWriter struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (w *claudeTestBufWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.buf.Write(p)
}
func (w *claudeTestBufWriter) Close() error { return nil }
func (w *claudeTestBufWriter) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.buf.String()
}

func TestClaudeBuildSessionArgsAndAuthStatus(t *testing.T) {
	args := strings.Join(buildClaudeSessionArgs(SessionOptions{
		Permission: protocol.PermissionAuto, IsolatedServer: true, ResumeID: "s-1",
		SystemAppend: "sys", ExtraDirs: []string{"/a", "  "},
	}, ""), " ")
	for _, want := range []string{"--permission-mode bypassPermissions", "--tools ", "--no-session-persistence", "--strict-mcp-config", "--resume s-1", "--append-system-prompt sys", "--add-dir /a"} {
		if !strings.Contains(args, want) {
			t.Fatalf("missing %q in %q", want, args)
		}
	}
	withMCP := strings.Join(buildClaudeSessionArgs(SessionOptions{
		Permission: protocol.PermissionReadOnly, IsolatedServer: true, MCPServers: []MCPServerConfig{{Name: "m", Command: "c"}},
	}, "/tmp/m.json"), " ")
	if !strings.Contains(withMCP, "--permission-mode plan") || !strings.Contains(withMCP, "--mcp-config /tmp/m.json") || strings.Contains(withMCP, "--strict-mcp-config") {
		t.Fatalf("unexpected isolated MCP args: %q", withMCP)
	}
	if defArgs := strings.Join(buildClaudeSessionArgs(SessionOptions{}, ""), " "); !strings.Contains(defArgs, "--permission-mode default") {
		t.Fatalf("expected default permission mode: %q", defArgs)
	}
	if li, lbl, ok := parseClaudeAuthStatus([]byte(`{"loggedIn":true,"email":"a@b.com","authMethod":"oauth"}`)); !ok || !li || lbl == nil || *lbl != "a@b.com" {
		t.Fatalf("email priority failed")
	}
	if li, lbl, ok := parseClaudeAuthStatus([]byte(`{"loggedIn":true,"authMethod":"oauth"}`)); !ok || !li || lbl == nil || *lbl != "oauth" {
		t.Fatalf("authMethod fallback failed")
	}
	if li, lbl, ok := parseClaudeAuthStatus([]byte(`{"loggedIn":false,"authMethod":"oauth"}`)); !ok || li || lbl != nil {
		t.Fatalf("loggedOut failed")
	}
	if _, _, ok := parseClaudeAuthStatus([]byte(`{bad`)); ok {
		t.Fatalf("expected invalid JSON ok=false")
	}
}

func TestClaudeFormatToolSummary(t *testing.T) {
	for _, tc := range [][3]string{
		{"Bash", "command", "echo   hi"}, {"Read", "file_path", `C:\Users\dev\main.go`},
		{"Edit", "path", "/a/b/c.ts"}, {"Write", "file_path", "/x/y/z.md"},
		{"Glob", "pattern", "**/*.go"}, {"Grep", "pattern", "foo   bar"},
		{"WebFetch", "url", "https://musedesk.cc"}, {"WebSearch", "query", "golang   race"},
	} {
		if got := formatClaudeToolSummary(tc[0], map[string]any{tc[1]: tc[2]}); !strings.HasPrefix(got, tc[0]+": ") {
			t.Fatalf("formatClaudeToolSummary(%s) = %q", tc[0], got)
		}
	}
	if got := formatClaudeToolSummary("Read", map[string]any{"file_path": `C:\a\b\file.go`}); got != "Read: file.go" {
		t.Fatalf("windows path base failed: %q", got)
	}
	if formatClaudeToolSummary("  ", nil) != "Tool" || truncateRunes("你好世界测试", 4) != "你好世…" {
		t.Fatalf("fallback or truncate failed")
	}
}

func TestClaudePipeSessionEventsSanitizeAndEOF(t *testing.T) {
	pr, pw := io.Pipe()
	stdin := &claudeTestBufWriter{}
	sess := NewClaudePipeSession(nil, stdin, pr, SessionOptions{RedactSecrets: []string{"sk-supersecret123"}}).(*claudeSession)
	sess.stderrBuf = newBoundedTailBuffer(512)
	_, _ = sess.stderrBuf.Write([]byte("fatal auth sk-supersecret123"))

	_, _ = pw.Write([]byte(`{"type":"system","subtype":"auto_compact"}` + "\n" +
		`{"type":"control_request","request_id":"req-1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"ls"}}}` + "\n" +
		`{"type":"result","is_error":true,"result":"failed with sk-supersecret123"}` + "\n"))
	if err := sess.AnswerPermission(context.Background(), "req-1", true); err != nil || sess.AnswerPermission(context.Background(), "req-2", false) != nil {
		t.Fatalf("AnswerPermission failed: %v", err)
	}

	var sawCompact, sawPerm, sawErrRedacted, sawExitRedacted bool
	for ev := range sess.Events() {
		switch {
		case ev.Kind == "context.compacted" && ev.Compacted:
			sawCompact = true
		case ev.Kind == "permission.requested" && ev.RequestID == "req-1":
			sawPerm = true
		case ev.Kind == "error" && ev.Code == "claude_error" && !strings.Contains(ev.Message, "sk-supersecret123"):
			sawErrRedacted = true
		case ev.Kind == "turn.completed":
			sess.turnMu.Lock()
			sess.activeTurnID = "turn-eof"
			sess.turnMu.Unlock()
			_ = pw.Close()
		case ev.Kind == "error" && ev.Code == "claude_process_exit" && !strings.Contains(ev.Message, "sk-supersecret123"):
			sawExitRedacted = true
		}
	}
	if !sawCompact || !sawPerm || !sawErrRedacted || !sawExitRedacted || !strings.Contains(stdin.String(), `"behavior":"allow"`) || !strings.Contains(stdin.String(), `"behavior":"deny"`) {
		t.Fatalf("events/perms failed: compact=%v perm=%v err=%v exit=%v", sawCompact, sawPerm, sawErrRedacted, sawExitRedacted)
	}
}

func TestClaudeSessionConcurrentEmitAliveAndIdempotentClose(t *testing.T) {
	pr, pw := io.Pipe()
	sess := NewClaudePipeSession(nil, &claudeTestBufWriter{}, pr, SessionOptions{}).(*claudeSession)
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			sess.emit(protocol.AgentEvent{Kind: "message.delta", Delta: "x"})
			_, _ = sess.Alive(), sess.NativeID()
			if idx%2 == 0 {
				_ = sess.Close()
				sess.closeEvents()
			}
		}(i)
	}
	_ = pw.Close()
	wg.Wait()
}
