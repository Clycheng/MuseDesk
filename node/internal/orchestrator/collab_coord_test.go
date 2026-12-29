package orchestrator

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestMultiMentionCoordPromptFormattingAndNoOp(t *testing.T) {
	if got := BuildMultiMentionCoordPrompt(nil, "前端"); got != "" {
		t.Fatalf("expected empty prompt for nil targets, got %q", got)
	}
	if got := BuildMultiMentionCoordPrompt([]string{"前端"}, "前端"); got != "" {
		t.Fatalf("expected empty prompt for single agent, got %q", got)
	}
	if got := BuildMultiMentionCoordPrompt([]string{"前端", " 前端 "}, "前端"); got != "" {
		t.Fatalf("expected empty prompt when duplicate names collapse to 1 agent, got %q", got)
	}

	got := BuildMultiMentionCoordPrompt([]string{"前端", "后端", "测试", "后端"}, "前端")
	if !strings.Contains(got, "<multi_mention_coordination>") {
		t.Fatalf("expected coordination wrapper tag, got %q", got)
	}
	if !strings.Contains(got, "You (前端)") {
		t.Fatalf("expected self name in prompt, got %q", got)
	}
	if !strings.Contains(got, "@后端, @测试") {
		t.Fatalf("expected deduplicated peer list in deterministic order, got %q", got)
	}
	if strings.Contains(got, "@前端") {
		t.Fatalf("expected self name excluded from peers list, got %q", got)
	}
	if !strings.Contains(got, "domain responsibility") || !strings.Contains(got, "git diff") {
		t.Fatalf("expected domain focus and shared file coordination guidance, got %q", got)
	}

	// Deterministic across repeated calls
	got2 := BuildMultiMentionCoordPrompt([]string{"前端", "后端", "测试", "后端"}, "前端")
	if got != got2 {
		t.Fatalf("expected deterministic output, got %q vs %q", got, got2)
	}
}

func TestCollabPrepareDispatchQueueMultiMentionNoticeAndDedup(t *testing.T) {
	var emitted []protocol.Envelope
	o := &Orchestrator{
		agents: map[string]*AgentRecord{
			"a_fe": {ID: "a_fe", Name: "前端"},
			"a_be": {ID: "a_be", Name: "后端"},
			"a_qa": {ID: "a_qa", Name: "测试"},
		},
		threads: map[string]*ThreadRecord{
			"g_dev": {
				ID:      "g_dev",
				Type:    "group",
				Members: []string{"a_fe", "a_be", "a_qa"},
				Messages: []MessageRecord{
					{From: "user", Text: "@前端 @后端 评审接口"},
				},
			},
			"dm_fe": {
				ID:      "dm_fe",
				Type:    "dm",
				AgentID: "a_fe",
			},
		},
		emit: func(env protocol.Envelope) {
			emitted = append(emitted, env)
		},
	}

	// Multi-mention in group thread appends coordination suffix and emits 1 notice
	steps := o.prepareDispatchQueue("g_dev", "@前端 @后端 评审接口", []string{"a_fe", "a_be"}, 0, nil, nil, a2aTurnMeta{TriggerMode: "user"})
	if len(steps) != 2 {
		t.Fatalf("expected 2 steps, got %d", len(steps))
	}
	if !strings.Contains(steps[0].prompt, "You (前端)") || !strings.Contains(steps[0].prompt, "@后端") {
		t.Fatalf("step 0 missing frontend coordination suffix: %q", steps[0].prompt)
	}
	if !strings.Contains(steps[1].prompt, "You (后端)") || !strings.Contains(steps[1].prompt, "@前端") {
		t.Fatalf("step 1 missing backend coordination suffix: %q", steps[1].prompt)
	}

	sysCount := 0
	for _, m := range o.threads["g_dev"].Messages {
		if m.From == "system" && strings.HasPrefix(m.Text, multiMentionNoticePrefix) {
			sysCount++
		}
	}
	if sysCount != 1 {
		t.Fatalf("expected 1 persisted multi-mention system notice, got %d", sysCount)
	}

	// Calling again in the same user turn must deduplicate the system notice
	_ = o.prepareDispatchQueue("g_dev", "@前端 @后端 评审接口", []string{"a_fe", "a_be"}, 0, nil, nil, a2aTurnMeta{TriggerMode: "user"})
	sysCount = 0
	for _, m := range o.threads["g_dev"].Messages {
		if m.From == "system" && strings.HasPrefix(m.Text, multiMentionNoticePrefix) {
			sysCount++
		}
	}
	if sysCount != 1 {
		t.Fatalf("expected deduplicated multi-mention notice (still 1), got %d", sysCount)
	}

	// Single-agent dispatch must NOT emit coordination suffix
	single := o.prepareDispatchQueue("g_dev", "@前端 看下按钮", []string{"a_fe"}, 0, nil, nil, a2aTurnMeta{TriggerMode: "user"})
	if strings.Contains(single[0].prompt, "<multi_mention_coordination>") {
		t.Fatalf("single-agent dispatch should not inject multi-mention prompt: %q", single[0].prompt)
	}

	// Verify both system.notice and collab.multi_mention events were emitted
	var sawSysNotice, sawCollabEvent bool
	for _, env := range emitted {
		if env.Type != "agent.event" || env.Body == nil {
			continue
		}
		switch env.Body["kind"] {
		case "system.notice":
			sawSysNotice = true
		case "collab.multi_mention":
			sawCollabEvent = true
		}
	}
	if !sawSysNotice || !sawCollabEvent {
		t.Fatalf("expected system.notice (%v) and collab.multi_mention (%v) events", sawSysNotice, sawCollabEvent)
	}
}

func TestWriteConflictTrackerLifecycleAndDedup(t *testing.T) {
	tr := newWorkspaceWriteTracker()
	base := time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC)

	// Fail-closed on empty scope or empty path
	if ev := tr.RecordFileWrite("", "README.md", "a1", "前端", "g1", base); ev != nil {
		t.Fatalf("empty workspace scope must fail closed, got %+v", ev)
	}
	if ev := tr.RecordFileWrite("ws_1", "", "a1", "前端", "g1", base); ev != nil {
		t.Fatalf("empty path must fail closed, got %+v", ev)
	}
	if ev := tr.RecordFileWrite("ws_1", "../escape.txt", "a1", "前端", "g1", base); ev != nil {
		t.Fatalf("escaping path must fail closed, got %+v", ev)
	}

	// First write by agent A -> no conflict
	if ev := tr.RecordFileWrite("ws_1", "./src//app.ts", "a1", "前端", "g1", base); ev != nil {
		t.Fatalf("first write should not conflict, got %+v", ev)
	}

	// Same agent consecutive edits -> no conflict
	if ev := tr.RecordFileWrite("ws_1", "src/app.ts", "a1", "前端", "g1", base.Add(10*time.Second)); ev != nil {
		t.Fatalf("same-agent consecutive write should not conflict, got %+v", ev)
	}

	// Different agent same file same workspace within TTL -> conflict emitted
	conflict := tr.RecordFileWrite("ws_1", "src/app.ts", "a2", "后端", "g1", base.Add(20*time.Second))
	if conflict == nil {
		t.Fatal("expected write conflict for different agent in same workspace")
	}
	if conflict.Path != "src/app.ts" || conflict.PreviousAgentID != "a1" || conflict.CurrentAgentID != "a2" {
		t.Fatalf("unexpected conflict details: %+v", conflict)
	}
	notice := FormatWriteConflictNotice(conflict)
	if !strings.HasPrefix(notice, writeConflictNoticePrefix) || !strings.Contains(notice, "src/app.ts") || !strings.Contains(notice, "前端") || !strings.Contains(notice, "后端") {
		t.Fatalf("unexpected conflict notice format: %q", notice)
	}

	// Reverse pair (a2 -> a1) fires once, then repeat (a1 -> a2) within 60s is deduplicated
	if ev := tr.RecordFileWrite("ws_1", "src/app.ts", "a1", "前端", "g1", base.Add(30*time.Second)); ev == nil {
		t.Fatal("expected conflict for reverse pair a2 -> a1")
	}
	if ev := tr.RecordFileWrite("ws_1", "src/app.ts", "a2", "后端", "g1", base.Add(40*time.Second)); ev != nil {
		t.Fatalf("expected 60s dedup to suppress repeated a1 -> a2 conflict, got %+v", ev)
	}

	// After 60s dedup window passes (while still inside 5m TTL), a1 -> a2 emits again
	_ = tr.RecordFileWrite("ws_1", "src/app.ts", "a1", "前端", "g1", base.Add(95*time.Second))
	if ev := tr.RecordFileWrite("ws_1", "src/app.ts", "a2", "后端", "g1", base.Add(100*time.Second)); ev == nil {
		t.Fatal("expected conflict to emit again after 60s dedup window")
	}

	// After 5m TTL expiry -> no conflict
	if ev := tr.RecordFileWrite("ws_1", "src/app.ts", "a1", "前端", "g1", base.Add(100*time.Second+writeConflictTTL+time.Second)); ev != nil {
		t.Fatalf("expected no conflict after TTL expiry, got %+v", ev)
	}
}

func TestWriteConflictCrossWorkspaceHardIsolation(t *testing.T) {
	tr := newWorkspaceWriteTracker()
	base := time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC)

	wsA := filepath.Join(t.TempDir(), "workspace-alpha")
	wsB := filepath.Join(t.TempDir(), "workspace-beta")

	// Agent A writes README.md in Workspace 1 (ID-scoped)
	if ev := tr.RecordFileWrite("ws_alpha", "README.md", "a1", "前端", "t_alpha", base); ev != nil {
		t.Fatalf("unexpected conflict on first write: %+v", ev)
	}
	// Agent B writes README.md in Workspace 2 (ID-scoped) -> ZERO conflict & ZERO leakage
	if ev := tr.RecordFileWrite("ws_beta", "README.md", "a2", "后端", "t_beta", base.Add(5*time.Second)); ev != nil {
		t.Fatalf("cross-workspace isolation violated (ID scope): got %+v", ev)
	}

	// Path-scoped workspaces with identical relative file paths -> ZERO conflict
	if ev := tr.RecordFileWrite(wsA, filepath.Join(wsA, "README.md"), "a1", "前端", "t_alpha", base.Add(10*time.Second)); ev != nil {
		t.Fatalf("unexpected conflict on first path-scoped write: %+v", ev)
	}
	if ev := tr.RecordFileWrite(wsB, filepath.Join(wsB, "README.md"), "a2", "后端", "t_beta", base.Add(15*time.Second)); ev != nil {
		t.Fatalf("cross-workspace isolation violated (path scope): got %+v", ev)
	}

	// Absolute path outside workspace root must be rejected (fail-closed)
	if ev := tr.RecordFileWrite(wsA, filepath.Join(wsB, "README.md"), "a2", "后端", "t_alpha", base.Add(20*time.Second)); ev != nil {
		t.Fatalf("path outside workspace root must be ignored, got %+v", ev)
	}
}

func TestWriteConflictRelativeSymlinkAliasAndEscapeDefense(t *testing.T) {
	wsDir := t.TempDir()
	outsideDir := t.TempDir()
	realSub := filepath.Join(wsDir, "real_pkg")
	if err := os.MkdirAll(realSub, 0o755); err != nil {
		t.Fatalf("mkdir real_pkg: %v", err)
	}
	aliasSub := filepath.Join(wsDir, "alias_pkg")
	if err := os.Symlink(realSub, aliasSub); err != nil {
		t.Skipf("symlink unsupported on this platform: %v", err)
	}
	escapeLink := filepath.Join(wsDir, "escape_link")
	if err := os.Symlink(outsideDir, escapeLink); err != nil {
		t.Skipf("symlink unsupported on this platform: %v", err)
	}

	tr := newWorkspaceWriteTracker()
	base := time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC)

	// Agent A writes via relative symlink alias, Agent B writes via real relative path -> MUST detect conflict
	if ev := tr.RecordFileWrite(wsDir, "alias_pkg/service.go", "a1", "前端", "g1", base); ev != nil {
		t.Fatalf("first symlink-alias write should not conflict: %+v", ev)
	}
	conflict := tr.RecordFileWrite(wsDir, "real_pkg/service.go", "a2", "后端", "g1", base.Add(5*time.Second))
	if conflict == nil {
		t.Fatal("expected write conflict between relative symlink alias and real path inside workspace")
	}
	if conflict.Path != "real_pkg/service.go" {
		t.Fatalf("expected canonical conflict path real_pkg/service.go, got %q", conflict.Path)
	}

	// Relative symlink pointing outside workspace root must be rejected (fail-closed)
	if got := normalizeTrackedPath("escape_link/secret.txt", wsDir); got != "" {
		t.Fatalf("expected symlink escape path to be rejected, got %q", got)
	}
}

func TestWriteConflictTrackerBoundedMemoryAndRaceStress(t *testing.T) {
	tr := newWorkspaceWriteTracker()
	base := time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC)

	// Insert > 512 distinct files and verify strict cap at maxTrackedWriteEntries
	for i := 0; i < maxTrackedWriteEntries+120; i++ {
		tr.RecordFileWrite("ws_cap", fmt.Sprintf("dir/file_%d.go", i), "a1", "Dev", "g1", base.Add(time.Duration(i)*time.Millisecond))
	}
	tr.mu.Lock()
	entryCount := len(tr.entries)
	tr.mu.Unlock()
	if entryCount > maxTrackedWriteEntries {
		t.Fatalf("expected entries <= %d, got %d", maxTrackedWriteEntries, entryCount)
	}

	// Concurrent -race stress test across 20 goroutines
	var wg sync.WaitGroup
	for g := 0; g < 20; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			agentID := fmt.Sprintf("agent_%d", id%4)
			agentName := fmt.Sprintf("成员%d", id%4)
			ws := fmt.Sprintf("ws_%d", id%2)
			for i := 0; i < 40; i++ {
				path := fmt.Sprintf("pkg/mod_%d.go", i%8)
				tr.RecordFileWrite(ws, path, agentID, agentName, "g_stress", base.Add(time.Duration(i)*time.Second))
			}
		}(g)
	}
	wg.Wait()
}

func TestCollabExtractWriteFilePathsFromToolEvent(t *testing.T) {
	cases := []struct {
		name    string
		tool    string
		summary string
		want    []string
	}{
		{name: "claude_edit", tool: "Edit", summary: "Edit: README.md", want: []string{"README.md"}},
		{name: "claude_write", tool: "Write", summary: "Write: src/features/chat/CollabNoticeBanner.tsx", want: []string{"src/features/chat/CollabNoticeBanner.tsx"}},
		{name: "api_fs_write", tool: "fs_write", summary: "fs_write · node/internal/orchestrator/collab_coord.go", want: []string{"node/internal/orchestrator/collab_coord.go"}},
		{name: "edit_file_kv", tool: "edit_file", summary: `edit_file file_path="/repo/src/index.ts"`, want: []string{"/repo/src/index.ts"}},
		{name: "write_file_json", tool: "write_file", summary: `{"path":"docs/spec.md","overwrite":true}`, want: []string{"docs/spec.md"}},
		{name: "replace_file_content", tool: "replace_file_content", summary: `replace_file_content TargetFile=/ws/Makefile`, want: []string{"/ws/Makefile"}},
		{name: "notebook_edit", tool: "NotebookEdit", summary: "NotebookEdit: analysis/demo.ipynb", want: []string{"analysis/demo.ipynb"}},
		{name: "multi_edit", tool: "MultiEdit", summary: "MultiEdit: web/src/App.tsx", want: []string{"web/src/App.tsx"}},
		{name: "read_only_ignored", tool: "Read", summary: "Read: README.md", want: nil},
		{name: "grep_ignored", tool: "Grep", summary: "Grep: TODO in README.md", want: nil},
		{name: "bash_ignored", tool: "Bash", summary: "Bash: git status README.md", want: nil},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := extractWriteFilePathsFromToolEvent(tc.tool, tc.summary)
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("extractWriteFilePathsFromToolEvent(%q, %q) = %v, want %v", tc.tool, tc.summary, got, tc.want)
			}
		})
	}
}

func TestWriteConflictEndToEndTrackToolFileWrite(t *testing.T) {
	wsDir := t.TempDir()
	var emitted []protocol.Envelope
	o := &Orchestrator{
		writeTracker: newWorkspaceWriteTracker(),
		agents: map[string]*AgentRecord{
			"a_fe": {ID: "a_fe", Name: "前端"},
			"a_be": {ID: "a_be", Name: "后端"},
		},
		threads: map[string]*ThreadRecord{
			"g_dev": {ID: "g_dev", Type: "group", WorkspaceID: "ws_1", WorkspacePath: wsDir},
		},
		emit: func(env protocol.Envelope) {
			emitted = append(emitted, env)
		},
	}

	o.trackToolFileWrite("g_dev", "ws_1", wsDir, "a_fe", protocol.AgentEvent{
		Kind: "tool.started", Name: "Edit", Summary: "Edit: src/shared.ts",
	})
	o.trackToolFileWrite("g_dev", "ws_1", wsDir, "a_be", protocol.AgentEvent{
		Kind: "tool.started", Name: "write_file", Summary: "write_file: " + filepath.Join(wsDir, "src/shared.ts"),
	})

	if len(o.threads["g_dev"].Messages) != 1 {
		t.Fatalf("expected 1 persisted conflict system notice, got %d", len(o.threads["g_dev"].Messages))
	}
	msg := o.threads["g_dev"].Messages[0]
	if msg.From != "system" || !strings.HasPrefix(msg.Text, writeConflictNoticePrefix) || !strings.Contains(msg.Text, "src/shared.ts") {
		t.Fatalf("unexpected persisted conflict message: %+v", msg)
	}

	var sawSys, sawConflictEvent bool
	for _, env := range emitted {
		if env.Type != "agent.event" || env.Body == nil {
			continue
		}
		if env.Body["kind"] == "system.notice" {
			sawSys = true
		}
		if env.Body["kind"] == "collab.write_conflict" && env.Body["path"] == "src/shared.ts" && env.Body["previousAgentName"] == "前端" && env.Body["currentAgentName"] == "后端" {
			sawConflictEvent = true
		}
	}
	if !sawSys || !sawConflictEvent {
		t.Fatalf("expected system.notice (%v) and collab.write_conflict (%v) broadcasts", sawSys, sawConflictEvent)
	}
}
