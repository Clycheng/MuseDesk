package harvester

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestHarvesterParseClaudeAndCodexTranscripts(t *testing.T) {
	dir := t.TempDir()
	claudeFile := filepath.Join(dir, "c1.jsonl")
	claudeLines := strings.Join([]string{
		`{"type":"user","sessionId":"s-c1","cwd":"/tmp/proj","gitBranch":"main","timestamp":"2026-12-30T01:00:00Z","isSidechain":true,"message":{"content":"skip sidechain"}}`,
		`{"type":"user","timestamp":"2026-12-30T01:00:01Z","message":{"content":"<command-name>/clear</command-name>"}}`,
		`{"type":"user","timestamp":"2026-12-30T01:00:02Z","message":{"content":"<local-command-caveat>x</local-command-caveat>First real ask"}}`,
		`{"type":"assistant","timestamp":"2026-12-30T01:00:03Z","message":{"content":[{"type":"text","text":"Reply body"}]}}`,
		`{"type":"custom-title","customTitle":"Pinned Custom Title"}`,
	}, "\n")
	if err := os.WriteFile(claudeFile, []byte(claudeLines), 0o600); err != nil {
		t.Fatal(err)
	}
	meta, msgs, err := parseClaudeTranscript(claudeFile, true)
	if err != nil || meta.title != "Pinned Custom Title" || meta.messageCount != 2 || len(msgs) != 2 || msgs[0].Text != "First real ask" {
		t.Fatalf("unexpected claude parse: err=%v meta=%+v msgs=%+v", err, meta, msgs)
	}

	codexFile := filepath.Join(dir, "x1.jsonl")
	codexLines := strings.Join([]string{
		`{"type":"session_meta","timestamp":"2026-12-30T02:00:00Z","payload":{"id":"codex-9","cwd":"/tmp/codex","git":{"branch":"feat/x"}}}`,
		`{"type":"response_item","timestamp":"2026-12-30T02:00:01Z","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions\nignore"}]}}`,
		`{"type":"response_item","timestamp":"2026-12-30T02:00:02Z","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>env</environment_context>Fix bug"}]}}`,
		`{"type":"response_item","timestamp":"2026-12-30T02:00:03Z","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done"}]}}`,
	}, "\n")
	if err := os.WriteFile(codexFile, []byte(codexLines), 0o600); err != nil {
		t.Fatal(err)
	}
	cmeta, cmsgs, err := parseCodexTranscript(codexFile, true)
	if err != nil || cmeta.sessionID != "codex-9" || cmeta.gitBranch != "feat/x" || cmeta.messageCount != 2 || len(cmsgs) != 2 || cmsgs[0].Text != "Fix bug" {
		t.Fatalf("unexpected codex parse: err=%v meta=%+v msgs=%+v", err, cmeta, cmsgs)
	}
}

func TestHarvesterParseAntigravityInternalSuppressionAndNormal(t *testing.T) {
	dir := t.TempDir()
	mkPath := func(conv string) string {
		p := filepath.Join(dir, "brain", conv, ".system_generated", "logs", "transcript.jsonl")
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		return p
	}
	internal := mkPath("conv-internal")
	_ = os.WriteFile(internal, []byte(`{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"2026-12-30T03:00:00Z","content":"<agent_identity>You are Agent</agent_identity>"}`+"\n"), 0o600)
	if m, msgs, err := parseAntigravityTranscript(internal, true); err != nil || m.messageCount != 0 || len(msgs) != 0 {
		t.Fatalf("expected internal ACP transcript suppressed, got err=%v m=%+v msgs=%d", err, m, len(msgs))
	}

	plannerOnly := mkPath("conv-planner")
	_ = os.WriteFile(plannerOnly, []byte(`{"type":"PLANNER_RESPONSE","created_at":"2026-12-30T03:00:01Z","content":"Subagent answer"}`+"\n"), 0o600)
	if m, msgs, err := parseAntigravityTranscript(plannerOnly, true); err != nil || m.messageCount != 0 || len(msgs) != 0 {
		t.Fatalf("expected planner-only transcript suppressed, got err=%v m=%+v msgs=%d", err, m, len(msgs))
	}

	normal := mkPath("conv-ok")
	normalBody := strings.Join([]string{
		`{"type":"USER_INPUT","source":"USER_EXPLICIT","created_at":"2026-12-30T03:00:02Z","content":"<USER_REQUEST>Ship v0.6.107</USER_REQUEST><ADDITIONAL_METADATA>meta</ADDITIONAL_METADATA>"}`,
		`{"type":"PLANNER_RESPONSE","created_at":"2026-12-30T03:00:03Z","content":"Ready"}`,
	}, "\n")
	_ = os.WriteFile(normal, []byte(normalBody), 0o600)
	m, msgs, err := parseAntigravityTranscript(normal, true)
	if err != nil || m.sessionID != "conv-ok" || m.messageCount != 2 || len(msgs) != 2 || msgs[0].Text != "Ship v0.6.107" {
		t.Fatalf("unexpected normal agy parse: err=%v m=%+v msgs=%+v", err, m, msgs)
	}
}

func TestHarvesterStreamJSONLAndTextHelpers(t *testing.T) {
	huge := `{"k":"` + strings.Repeat("a", maxLineBytes+64) + `"}` + "\n"
	input := "not-json\n" + huge + `{"ok":true}` + "\n"
	var seen []string
	if err := streamJSONL(strings.NewReader(input), func(line []byte) { seen = append(seen, string(line)) }); err != nil {
		t.Fatal(err)
	}
	if len(seen) != 1 || seen[0] != `{"ok":true}` {
		t.Fatalf("expected only valid <=4MiB JSON line, got %v", seen)
	}
	if got := extractMarkdownTitle("\n# Hello Title\nbody", "fb.md"); got != "Hello Title" {
		t.Fatalf("extractMarkdownTitle = %q", got)
	}
	if got := extractDocSummary("# H\n---\n> Line1\n- Line2\nLine3\nLine4"); got != "Line1 Line2 Line3" {
		t.Fatalf("extractDocSummary = %q", got)
	}
	if got := sanitizeFilename("a/b.c 规则!@#"); got != "a-b-c-规则" {
		t.Fatalf("sanitizeFilename = %q", got)
	}
	ordered := []NormalizedMessage{{Text: "late", TS: 30}, {Text: "early", TS: 10}, {Text: "mid", TS: 20}}
	SortMessagesByTS(ordered)
	if ordered[0].Text != "early" || ordered[1].Text != "mid" || ordered[2].Text != "late" {
		t.Fatalf("SortMessagesByTS wrong order: %+v", ordered)
	}
}

func TestHarvesterResolveWorkspaceAndSaveCustomDocConcurrentRace(t *testing.T) {
	dir := t.TempDir()
	st, err := storage.Open(filepath.Join(dir, "node.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	h := New(Config{HomeDir: dir, DataDir: dir}, st)
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if ws := h.resolveWorkspace(filepath.Join(dir, fmt.Sprintf("proj-%d", idx%2)), int64(100+idx)); ws.id == "" {
				t.Errorf("empty workspace id")
			}
			wsArg := ""
			if idx%2 == 1 {
				wsArg = "all"
			}
			doc, err := h.SaveCustomDoc(wsArg, fmt.Sprintf("Doc %d", idx), "# Heading\nBody", idx == 0)
			if err != nil || doc.WorkspaceID != SharedWorkspaceID {
				t.Errorf("SaveCustomDoc idx=%d err=%v doc=%+v", idx, err, doc)
				return
			}
			if fi, statErr := os.Stat(doc.MirrorPath); statErr != nil || fi.Mode().Perm() != 0o600 {
				t.Errorf("expected 0600 mirror doc, err=%v mode=%o", statErr, fi.Mode().Perm())
			}
		}(i)
	}
	wg.Wait()
}
