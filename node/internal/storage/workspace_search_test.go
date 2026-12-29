package storage

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestSearchWorkspaceMessages_CJK2CharIsolationWildcardEscapeAndDetailsStrip(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	// Seed threads in workspace A and workspace B.
	idA1, err := st.AppendMessageWithID(MessageRow{
		ThreadID: "grp_alpha", From: "ag_pm", TS: 1000,
		Text: "Q1 预算审批已通过\n<!--MUSEDESK_DETAILS-->\n详细财务明细：" + strings.Repeat("条目说明", 50),
	})
	if err != nil || idA1 <= 0 {
		t.Fatalf("seed A1: id=%d err=%v", idA1, err)
	}
	_, _ = st.AppendMessageWithID(MessageRow{
		ThreadID: "grp_alpha", From: "system", TS: 1500,
		Text: "系统日志：预算同步完成",
	})
	idA2, _ := st.AppendMessageWithID(MessageRow{
		ThreadID: "dm-ag_pm", From: "user", TS: 2000,
		Text: "请核对 100% 完成率以及 foo_bar_baz 的最终预算口径",
	})
	_, _ = st.AppendMessageWithID(MessageRow{
		ThreadID: "grp_beta", From: "ag_beta", TS: 3000,
		Text: "绝密空间 B 的预算数据绝不可泄露到空间 A",
	})

	// 1. 2-char Chinese query ("预算") strictly scoped to workspace A threads -> hits A2 then A1, excludes system & grp_beta.
	hits, err := st.SearchWorkspaceMessages([]string{"grp_alpha", "dm-ag_pm", "grp_alpha"}, "预算", 15)
	if err != nil {
		t.Fatalf("SearchWorkspaceMessages: %v", err)
	}
	if len(hits) != 2 {
		t.Fatalf("expected strictly 2 hits in workspace A (no system/beta), got %+v", hits)
	}
	if hits[0].DBID != idA2 || hits[0].ThreadID != "dm-ag_pm" || hits[1].DBID != idA1 || hits[1].ThreadID != "grp_alpha" {
		t.Fatalf("unexpected hit ordering/ids: got %+v want [%d,%d]", hits, idA2, idA1)
	}
	if strings.Contains(hits[1].Snippet, "<!--MUSEDESK_DETAILS-->") {
		t.Fatalf("snippet must strip details fold marker, got %q", hits[1].Snippet)
	}
	if utf8.RuneCountInString(hits[1].Snippet) > 140 {
		t.Fatalf("snippet must be <= 140 runes, got %d: %q", utf8.RuneCountInString(hits[1].Snippet), hits[1].Snippet)
	}

	// 2. Wildcard characters (%) and (_) must be escaped literally and NOT match everything.
	pctHits, err := st.SearchWorkspaceMessages([]string{"grp_alpha", "dm-ag_pm"}, "%", 15)
	if err != nil {
		t.Fatalf("wildcard %% search: %v", err)
	}
	if len(pctHits) != 1 || pctHits[0].DBID != idA2 {
		t.Fatalf("escaped %% must only match literal '100%%', got %+v", pctHits)
	}
	underHits, err := st.SearchWorkspaceMessages([]string{"grp_alpha", "dm-ag_pm"}, "foo_bar", 15)
	if err != nil {
		t.Fatalf("wildcard _ search: %v", err)
	}
	if len(underHits) != 1 || underHits[0].DBID != idA2 {
		t.Fatalf("escaped _ must only match literal 'foo_bar', got %+v", underHits)
	}
	noMatchWildcard, err := st.SearchWorkspaceMessages([]string{"grp_alpha", "dm-ag_pm"}, "___", 15)
	if err != nil {
		t.Fatalf("wildcard ___ search: %v", err)
	}
	if len(noMatchWildcard) != 0 {
		t.Fatalf("literal ___ must match 0 rows (not 3-char wildcard), got %+v", noMatchWildcard)
	}

	// 3. Empty threads / empty query -> empty slice, no error.
	if emptyHits, err := st.SearchWorkspaceMessages(nil, "预算", 15); err != nil || len(emptyHits) != 0 {
		t.Fatalf("expected empty hits for nil threadIDs, got %+v err=%v", emptyHits, err)
	}
	if emptyHits, err := st.SearchWorkspaceMessages([]string{"grp_alpha"}, "   ", 15); err != nil || len(emptyHits) != 0 {
		t.Fatalf("expected empty hits for blank query, got %+v err=%v", emptyHits, err)
	}
}
