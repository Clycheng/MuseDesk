package storage

import (
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestFTSQueryEscapingTrigramAndScopeMatchers(t *testing.T) {
	if got := quoteFTS5Phrase(`a"b OR *`); got != `"a""b OR *"` {
		t.Fatalf("unexpected quoted FTS5 phrase: %q", got)
	}
	if got := buildUnicodeFTSQuery([]string{"foo", `bar"baz`}); got != `"foo" OR "bar""baz"` {
		t.Fatalf("unexpected unicode FTS query: %q", got)
	}
	if got := buildTrigramFTSQuery([]string{"ab", "中文", "中文词", "abc"}); got != `"中文词" OR "abc"` {
		t.Fatalf("unexpected trigram FTS query: %q", got)
	}
	if trigramBoostForTerms([]string{"hello", "架构"}) != 3.5 || trigramBoostForTerms([]string{"hello", "world"}) != 2.0 {
		t.Fatalf("trigramBoostForTerms CJK weighting mismatch")
	}

	root := filepath.Join(t.TempDir(), "repo")
	if !pathMatchesScopeRoot(root, root) || !pathMatchesScopeRoot(filepath.Join(root, "sub"), root) || pathMatchesScopeRoot(root+"2", root) {
		t.Fatalf("pathMatchesScopeRoot prefix boundary failed")
	}
	if !recordMatchesWorkspaceScope(GeneralWorkspaceID, LegacySharedWSID, "") ||
		recordMatchesWorkspaceScope(GeneralWorkspaceID, "ws_other", "") ||
		!recordMatchesWorkspaceScope("path:"+root, "", filepath.Join(root, "a.go")) ||
		recordMatchesWorkspaceScope("path:"+root, "", root+"2") ||
		!recordMatchesWorkspaceScope("ws_alpha", "ws_alpha", "") ||
		recordMatchesWorkspaceScope("ws_alpha", "ws_beta", "") {
		t.Fatalf("recordMatchesWorkspaceScope isolation check failed")
	}
}

func TestSearchMemoryItemsFallbackScopeAndConcurrentAccess(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()

	unregDir := filepath.Join(t.TempDir(), "unregistered-proj")
	if got := st.ResolveWorkspaceScopeByPath(unregDir); !strings.HasPrefix(got, "path:") {
		t.Fatalf("unregistered real dir must not collapse to __general__, got %q", got)
	}

	items := []MemoryItem{
		{ID: "m_fts", WorkspaceID: "ws_a", ThreadID: "t_a", Slot: "rule", Content: "alpha token encryption policy", Status: MemoryStatusActive},
		{ID: "m_zh", WorkspaceID: "ws_a", ThreadID: "t_a", Slot: "note", Content: "核心熔断阈值", Status: MemoryStatusActive},
		{ID: "m_arch", WorkspaceID: "ws_a", ThreadID: "t_a", Slot: "old", Content: "legacy archived blueprint", Status: MemoryStatusArchived},
		{ID: "m_other", WorkspaceID: "ws_b", ThreadID: "t_b", Slot: "rule", Content: "alpha token secret ws_b", Status: MemoryStatusActive},
	}
	for _, it := range items {
		if _, err := st.UpsertMemoryItem(it); err != nil {
			t.Fatalf("UpsertMemoryItem %s failed: %v", it.ID, err)
		}
	}

	if got, err := st.SearchMemoryItems("ws_a", "alpha", false, 10); err != nil || len(got) != 1 || got[0].ID != "m_fts" {
		t.Fatalf("expected only ws_a FTS hit m_fts, got %+v err=%v", got, err)
	}
	if got, err := st.SearchMemoryItems("ws_a", "熔断", false, 10); err != nil || len(got) != 1 || got[0].ID != "m_zh" {
		t.Fatalf("expected 2-rune Chinese LIKE fallback hit m_zh, got %+v err=%v", got, err)
	}
	if got, err := st.SearchMemoryItems("ws_a", "blueprint", false, 10); err != nil || len(got) != 0 {
		t.Fatalf("archived item must be excluded by default, got %+v err=%v", got, err)
	}
	if got, err := st.SearchMemoryItems("ws_a", "blueprint", true, 10); err != nil || len(got) != 1 || got[0].ID != "m_arch" {
		t.Fatalf("expected archived item when includeArchived=true, got %+v err=%v", got, err)
	}

	var wg sync.WaitGroup
	errCh := make(chan error, 16)
	for i := range 6 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			ws := "ws_a"
			if idx%2 == 1 {
				ws = "ws_b"
			}
			_, _ = st.UpsertMemoryItem(MemoryItem{
				ID: fmt.Sprintf("m_conc_%d", idx), WorkspaceID: ws, ThreadID: "t_" + ws,
				Slot: "fact", Content: fmt.Sprintf("concurrent-%s-item-%d", ws, idx), Status: MemoryStatusActive,
			})
			res, serr := st.SearchMemoryItems(ws, "concurrent", false, 20)
			if serr != nil {
				errCh <- serr
				return
			}
			for _, m := range res {
				if m.WorkspaceID != ws {
					errCh <- fmt.Errorf("cross-workspace leak: wanted %s got %s", ws, m.WorkspaceID)
				}
			}
			if _, aerr := st.ListWorkspaceAttachmentPaths(ws); aerr != nil {
				errCh <- aerr
			}
		}(i)
	}
	wg.Wait()
	close(errCh)
	for e := range errCh {
		t.Fatal(e)
	}
}
