package storage

import (
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"
)

func TestEvolutionMetricsWorkspaceIsolationWindowAndPrune(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	now := time.Now().UnixMilli()
	longErr := strings.Repeat("rate_limit_429_错误详情_", 10)
	events := []EvolutionTelemetryEvent{
		{WorkspaceID: "ws_a", Kind: EvolutionKindEngineTurn, SubjectID: "claude", Outcome: "ok", DurationMs: 1200, CreatedAt: now - 5000},
		{WorkspaceID: "ws_a", Kind: EvolutionKindEngineTurn, SubjectID: "claude", Outcome: "rate_limit", DurationMs: 300, ErrorCode: longErr, CreatedAt: now - 3000},
		{WorkspaceID: "ws_a", Kind: EvolutionKindAgentStep, SubjectID: "ag_a", Outcome: "first_pass", CreatedAt: now - 2000},
		{WorkspaceID: "ws_a", Kind: EvolutionKindAgentStep, SubjectID: "ag_a", Outcome: "rejected", CreatedAt: now - 1500},
		{WorkspaceID: "ws_a", Kind: EvolutionKindSkillRead, SubjectID: "oil-tone", Outcome: "read", CreatedAt: now - 1000},
		{WorkspaceID: "ws_b", Kind: EvolutionKindEngineTurn, SubjectID: "codex", Outcome: "timeout", DurationMs: 9000, ErrorCode: "timeout_exceeded", CreatedAt: now - 2000},
		{WorkspaceID: "ws_b", Kind: EvolutionKindAgentStep, SubjectID: "ag_b", Outcome: "rework_pass", CreatedAt: now - 1000},
		{WorkspaceID: "", Kind: EvolutionKindSkillRead, SubjectID: "default-sk", Outcome: "read", CreatedAt: now - 500},
		{WorkspaceID: "ws_a", Kind: EvolutionKindEngineTurn, SubjectID: "claude", Outcome: "error", DurationMs: 100, CreatedAt: now - 30*24*3600*1000},
	}
	for _, ev := range events {
		if err := st.RecordEvolutionTelemetry(ev); err != nil {
			t.Fatalf("record event: %v", err)
		}
	}

	// 1. Strict workspace isolation (ws_a never sees ws_b or ws_general)
	rowsA, err := st.QueryEvolutionAggregates("ws_a", now-24*3600*1000)
	if err != nil {
		t.Fatalf("query ws_a: %v", err)
	}
	if len(rowsA) != 3 {
		t.Fatalf("expected 3 isolated rows in ws_a, got %d: %+v", len(rowsA), rowsA)
	}
	for _, r := range rowsA {
		if r.SubjectID == "codex" || r.SubjectID == "ag_b" || r.SubjectID == "default-sk" {
			t.Fatalf("cross-workspace leak in ws_a: %+v", r)
		}
	}

	// 2. Empty workspace normalizes to GeneralWorkspaceID
	rowsGen, err := st.QueryEvolutionAggregates("", now-24*3600*1000)
	if err != nil || len(rowsGen) != 1 || rowsGen[0].SubjectID != "default-sk" {
		t.Fatalf("expected general workspace row for empty wsID, got err=%v rows=%+v", err, rowsGen)
	}

	// 3. Sliding window + error_code truncation <= 64 runes
	win, err := st.QueryRecentEngineWindow("claude", now-15*60*1000)
	if err != nil || win.Total != 2 || win.Failures != 1 || win.RateLimits != 1 {
		t.Fatalf("unexpected claude recent window: err=%v win=%+v", err, win)
	}
	if utf8.RuneCountInString(win.LastErrorCode) != 64 {
		t.Fatalf("expected error_code truncated to 64 runes, got %d (%q)", utf8.RuneCountInString(win.LastErrorCode), win.LastErrorCode)
	}

	// 4. Prune deletes only old rows
	pruned, err := st.PruneOldEvolutionTelemetry(now - 7*24*3600*1000)
	if err != nil || pruned != 1 {
		t.Fatalf("expected 1 pruned old row, got pruned=%d err=%v", pruned, err)
	}

	// 5. Concurrent writes & reads (-race)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = st.RecordEvolutionTelemetry(EvolutionTelemetryEvent{
				WorkspaceID: "ws_race", Kind: EvolutionKindEngineTurn, SubjectID: "codex", Outcome: "ok", DurationMs: 50,
			})
			_, _ = st.QueryEvolutionAggregates("ws_race", now-60*1000)
			_, _ = st.QueryRecentEngineWindow("codex", now-60*1000)
		}()
	}
	wg.Wait()
}
