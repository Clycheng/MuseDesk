package driver

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type codexTestBufWriter struct{ bytes.Buffer }

func (w *codexTestBufWriter) Close() error { return nil }

func TestCodexRateLimitBucketAndToolMeta(t *testing.T) {
	b5h := parseCodexRateLimitBucket(42.5, 300, 1700000000)
	if b5h.Window != "5h" || b5h.Label != "5h 额度" || b5h.ResetsAt == nil || !strings.HasSuffix(*b5h.ResetsAt, "Z") {
		t.Fatalf("unexpected 5h bucket: %+v", b5h)
	}
	if b := parseCodexRateLimitBucket(10, 1440, 0); b.Window != "daily" || b.Label != "日额度" || b.ResetsAt != nil {
		t.Fatalf("unexpected daily bucket: %+v", b)
	}
	if b := parseCodexRateLimitBucket(80, 10080, 0); b.Window != "weekly" || b.Label != "周额度" {
		t.Fatalf("unexpected weekly bucket: %+v", b)
	}
	if n, s, ok := resolveCodexToolMeta("mcpToolCall", "", "search_docs", "musedesk"); !ok || n != "search_docs" || s != "musedesk.search_docs" {
		t.Fatalf("mcp with server = (%q, %q, %v)", n, s, ok)
	}
	if n, s, ok := resolveCodexToolMeta("mcpToolCall", "", "ping", ""); !ok || n != "ping" || s != "ping" {
		t.Fatalf("mcp without server = (%q, %q, %v)", n, s, ok)
	}
	if n, s, ok := resolveCodexToolMeta("commandExecution", "git status", "", ""); !ok || n != "commandExecution" || s != "git status" {
		t.Fatalf("commandExecution = (%q, %q, %v)", n, s, ok)
	}
	if n, s, ok := resolveCodexToolMeta("fileChange", "", "", ""); !ok || n != "fileChange" || s != "fileChange" {
		t.Fatalf("fileChange = (%q, %q, %v)", n, s, ok)
	}
	if _, _, ok := resolveCodexToolMeta("agentMessage", "", "", ""); ok {
		t.Fatalf("unknown item type should return ok=false")
	}
}

func TestCodexAppServerArgsAndGeneratedImage(t *testing.T) {
	args := buildCodexAppServerArgs([]MCPServerConfig{
		{Name: "", Command: "ignored"}, {Name: "emptyCmd", Command: ""},
		{Name: "musedesk", Command: "/usr/local/bin/node", Args: []string{"-e", "ok"}},
	})
	joined := strings.Join(args, " ")
	if args[0] != "app-server" || !strings.Contains(joined, `mcp_servers.musedesk.command="/usr/local/bin/node"`) ||
		!strings.Contains(joined, `mcp_servers.musedesk.args=["-e","ok"]`) {
		t.Fatalf("unexpected codex args: %v", args)
	}
	if !isCodexImageGenItem("imageGeneration", "") || !isCodexImageGenItem("other", "tool_image_gen") || isCodexImageGenItem("text", "") {
		t.Fatalf("unexpected isCodexImageGenItem behavior")
	}
	tmp := filepath.Join(t.TempDir(), "img.png")
	if err := os.WriteFile(tmp, []byte("pngbytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	if att := resolveCodexGeneratedImage("t1", "i1", tmp, "", "data:image/png;base64,AAA", ""); att == nil || att.Path != tmp || att.PreviewURL != "" {
		t.Fatalf("expected local file priority over data URI, got %+v", att)
	}
	if att := resolveCodexGeneratedImage("t1", "i1", filepath.Join(t.TempDir(), "missing.png"), "", "data:image/png;base64,BBB", ""); att == nil || att.PreviewURL != "data:image/png;base64,BBB" {
		t.Fatalf("expected data:image fallback, got %+v", att)
	}
}

func TestCodexReadLoopTimedOutSuppressAndPermissionAnswer(t *testing.T) {
	stdin := &codexTestBufWriter{}
	s := &codexSession{driver: NewCodexDriver(), stdin: stdin, events: make(chan protocol.AgentEvent, 16), done: make(chan struct{}), activeTurn: "t-late", timedOutTurn: "t-late"}
	lines := "{\"method\":\"turn/completed\",\"params\":{\"turn\":{\"id\":\"t-late\",\"status\":\"completed\"}}}\n" +
		"{\"id\":99,\"method\":\"item/commandExecution/requestApproval\",\"params\":{\"command\":\"rm -rf tmp\",\"reason\":\"cleanup\"}}\n"
	s.readLoop(strings.NewReader(lines))

	var reqID string
	for ev := range s.events {
		if ev.Kind == "turn.completed" {
			t.Fatalf("timedOutTurn duplicate turn.completed must be suppressed, got %+v", ev)
		}
		if ev.Kind == "permission.requested" {
			reqID = ev.RequestID
		}
	}
	if s.timedOutTurn != "" || reqID == "" {
		t.Fatalf("expected timedOutTurn cleared and permission requested, timedOut=%q reqID=%q", s.timedOutTurn, reqID)
	}
	if err := s.AnswerPermission(context.Background(), reqID, true); err != nil || !strings.Contains(stdin.String(), `"decision":"accept"`) {
		t.Fatalf("AnswerPermission accept failed: err=%v stdin=%s", err, stdin.String())
	}
	s.pendingPerm.Store("cdx_decline", json.RawMessage(`100`))
	if err := s.AnswerPermission(context.Background(), "cdx_decline", false); err != nil || !strings.Contains(stdin.String(), `"decision":"decline"`) {
		t.Fatalf("AnswerPermission decline failed: err=%v stdin=%s", err, stdin.String())
	}
	if err := s.AnswerPermission(context.Background(), reqID, false); err == nil {
		t.Fatalf("expected unknown request error on second AnswerPermission")
	}
}

func TestCodexEmitAliveCallCloseEventsRace(t *testing.T) {
	s := &codexSession{stdin: &codexTestBufWriter{}, events: make(chan protocol.AgentEvent, 8), done: make(chan struct{})}
	callErrCh := make(chan error, 1)
	go func() {
		_, err := s.call(context.Background(), "account/read", map[string]any{})
		callErrCh <- err
	}()
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				_ = s.Alive()
				s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: "x"})
				s.emit(protocol.AgentEvent{Kind: "error", Message: "e"})
			}
		}()
	}
	for {
		hasPending := false
		s.pendingResp.Range(func(_, _ any) bool { hasPending = true; return false })
		if hasPending {
			break
		}
	}
	s.closeEvents()
	wg.Wait()
	if s.Alive() || (<-callErrCh) == nil {
		t.Fatalf("expected Alive()==false and blocked call to fail promptly when closeEvents fires")
	}
}
