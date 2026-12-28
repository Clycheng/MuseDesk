package storage

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDualChannelFTS5ChineseEnglishLongHistoryAndMemoryItems(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open store: %v", err)
	}
	defer st.Close()

	if !st.hasFTS || !st.hasTrigramFTS {
		t.Fatalf("expected both unicode61 and trigram FTS5 tables to be active: hasFTS=%v hasTrigram=%v", st.hasFTS, st.hasTrigramFTS)
	}

	now := time.Now().UnixMilli()
	_ = st.UpsertWorkspace(WorkspaceRow{
		ID: "ws_alpha", Name: "AlphaSpace", RootPath: "/tmp/alpha", LastActiveAt: now,
	})

	// Create 1 target long thread with >65 messages where key terms appear only in messages #1 and #2.
	_ = st.SaveThread(ThreadRow{
		ID: "t_old_long", Type: "dm", Name: "历史架构长会话", AgentID: "a1",
		WorkspaceID: "ws_alpha", WorkspacePath: "/tmp/alpha",
	})
	_ = st.AppendMessage(MessageRow{
		ThreadID: "t_old_long", From: "user", Text: "请务必遵循风控熔断阈值校验规则，绝不跳过风控门禁", TS: now - 100000,
	})
	_ = st.AppendMessage(MessageRow{
		ThreadID: "t_old_long", From: "a1", Engine: "claude", Text: "已配置 RetryBackoffMultiplier 参数为 2.5 并在网关生效", TS: now - 99000,
	})
	for i := 0; i < 65; i++ {
		_ = st.AppendMessage(MessageRow{
			ThreadID: "t_old_long", From: "user", Text: fmt.Sprintf("常规进度同步消息 #%d", i), TS: now - 90000 + int64(i*10),
		})
	}

	// Create 68 newer filler threads so t_old_long would have been dropped by the old LIMIT 60 cap.
	for i := 0; i < 68; i++ {
		tid := fmt.Sprintf("t_filler_%02d", i)
		_ = st.SaveThread(ThreadRow{
			ID: tid, Type: "dm", Name: fmt.Sprintf("日常讨论 %d", i), AgentID: "a1",
			WorkspaceID: "ws_alpha", WorkspacePath: "/tmp/alpha",
		})
		_ = st.AppendMessage(MessageRow{
			ThreadID: tid, From: "user", Text: "普通日常占位内容", TS: now + int64(i*100),
		})
	}

	// 1. Chinese trigram search on message #1 of the 69th oldest thread (proves LIMIT 12 & LIMIT 60 gone)
	cnHits, err := st.SearchGlobalSessionsScoped("ws_alpha", "风控熔断阈值", "", "all", 20)
	if err != nil {
		t.Fatalf("SearchGlobalSessionsScoped CN: %v", err)
	}
	foundOld := false
	for _, h := range cnHits {
		if h.ID == "t_old_long" {
			foundOld = true
		}
	}
	if !foundOld {
		t.Fatalf("expected trigram FTS5 to find t_old_long (beyond 60 threads & 65 messages), got %+v", cnHits)
	}

	// 2. English unicode61 identifier search on message #2
	enHits, err := st.SearchGlobalSessionsScoped("ws_alpha", "RetryBackoffMultiplier", "", "all", 20)
	if err != nil {
		t.Fatalf("SearchGlobalSessionsScoped EN: %v", err)
	}
	foundEN := false
	for _, h := range enHits {
		if h.ID == "t_old_long" {
			foundEN = true
		}
	}
	if !foundEN {
		t.Fatalf("expected unicode61 FTS5 to find RetryBackoffMultiplier in t_old_long, got %+v", enHits)
	}

	// 3. memory_items indexed in FTS5 + two-state active/archived lifecycle
	mem, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID:    "t_old_long",
		WorkspaceID: "ws_alpha",
		Slot:        "constraint",
		Content:     "严禁泄露财务审计留痕规则给外部接口",
		Source:      "user_locked",
		Locked:      true,
		Status:      MemoryStatusActive,
	})
	if err != nil {
		t.Fatalf("UpsertMemoryItem: %v", err)
	}
	memSearch, err := st.SearchMemoryItems("ws_alpha", "财务审计留痕", false, 10)
	if err != nil || len(memSearch) != 1 || memSearch[0].ID != mem.ID {
		t.Fatalf("expected active memory item searchable via FTS5, got %+v err=%v", memSearch, err)
	}
	sessByMem, err := st.SearchGlobalSessionsScoped("ws_alpha", "财务审计留痕", "", "all", 10)
	if err != nil || len(sessByMem) == 0 || sessByMem[0].ID != "t_old_long" {
		t.Fatalf("expected SearchGlobalSessionsScoped to recall thread via memory_item FTS5, got %+v err=%v", sessByMem, err)
	}

	// Archive the memory item -> must disappear from active list & search
	if err := st.SetMemoryItemStatus("t_old_long", mem.ID, MemoryStatusArchived); err != nil {
		t.Fatalf("SetMemoryItemStatus archived: %v", err)
	}
	activeOnly, err := st.ListActiveMemoryItems("t_old_long")
	if err != nil || len(activeOnly) != 0 {
		t.Fatalf("archived item must NOT appear in ListActiveMemoryItems, got %+v", activeOnly)
	}
	archivedSearch, err := st.SearchMemoryItems("ws_alpha", "财务审计留痕", false, 10)
	if err != nil || len(archivedSearch) != 0 {
		t.Fatalf("archived item must NOT appear in active SearchMemoryItems, got %+v", archivedSearch)
	}
	// Restore -> searchable again
	if err := st.SetMemoryItemStatus("t_old_long", mem.ID, MemoryStatusActive); err != nil {
		t.Fatalf("SetMemoryItemStatus active: %v", err)
	}
	restoredSearch, err := st.SearchMemoryItems("ws_alpha", "财务审计留痕", false, 10)
	if err != nil || len(restoredSearch) != 1 {
		t.Fatalf("restored item must reappear in SearchMemoryItems, got %+v", restoredSearch)
	}
}

func TestWorkspaceSharedDocIsolationGate1(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open store: %v", err)
	}
	defer st.Close()

	now := time.Now().UnixMilli()
	_ = st.UpsertSharedDoc(SharedDocRow{
		ID: "doc_shared", WorkspaceID: "ws_shared", SourceEngine: "antigravity",
		Title: "历史共享文档", SourcePath: "/tmp/shared.md", Summary: "老共享摘要", UpdatedAt: now,
	})
	_ = st.UpsertSharedDoc(SharedDocRow{
		ID: "doc_comp", WorkspaceID: "ws_company", SourceEngine: "claude",
		Title: "公司机密架构", SourcePath: "/tmp/company/arch.md", Summary: "公司核心密钥规范", UpdatedAt: now,
	})
	_ = st.UpsertSharedDoc(SharedDocRow{
		ID: "doc_pers", WorkspaceID: "ws_personal", SourceEngine: "codex",
		Title: "个人独立计划", SourcePath: "/tmp/personal/plan.md", Summary: "个人副业路线", UpdatedAt: now,
	})

	// Independent workspace MUST NOT bleed ws_shared or another workspace's docs.
	compDocs, err := st.ListSharedDocs("ws_company", "")
	if err != nil {
		t.Fatalf("ListSharedDocs company: %v", err)
	}
	if len(compDocs) != 1 || compDocs[0].ID != "doc_comp" {
		t.Fatalf("Gate 1 violation: ws_company saw unexpected docs: %+v", compDocs)
	}
	persDocs, err := st.ListSharedDocs("ws_personal", "")
	if err != nil {
		t.Fatalf("ListSharedDocs personal: %v", err)
	}
	if len(persDocs) != 1 || persDocs[0].ID != "doc_pers" {
		t.Fatalf("Gate 1 violation: ws_personal saw unexpected docs: %+v", persDocs)
	}
	// General workspace retains compatibility with legacy ws_shared docs.
	genDocs, err := st.ListSharedDocs(GeneralWorkspaceID, "")
	if err != nil || len(genDocs) != 1 || genDocs[0].ID != "doc_shared" {
		t.Fatalf("expected __general__ to retain legacy ws_shared compatibility, got %+v err=%v", genDocs, err)
	}
}

func TestWorkspaceConfigAndOneWayStyleSnapshotCopy(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open store: %v", err)
	}
	defer st.Close()

	now := time.Now().UnixMilli()
	rootA := filepath.Join(t.TempDir(), "corp")
	rootB := filepath.Join(t.TempDir(), "side")
	_ = st.UpsertWorkspace(WorkspaceRow{
		ID: "ws_a", Name: "公司空间", RootPath: rootA,
		AllowedRoots: []string{rootA + "/docs"}, DefaultEngine: "claude",
		GitAuthorName: "CorpDev", GitAuthorEmail: "dev@company.internal",
		AccentColor: "#DC2626", LastActiveAt: now,
	})
	_ = st.UpsertWorkspace(WorkspaceRow{
		ID: "ws_b", Name: "个人空间", RootPath: rootB, AccentColor: "#16A34A", LastActiveAt: now,
	})

	loadedA, err := st.GetWorkspace("ws_a")
	if err != nil || loadedA == nil {
		t.Fatalf("GetWorkspace ws_a: %v", err)
	}
	if loadedA.DefaultEngine != "claude" || loadedA.GitAuthorEmail != "dev@company.internal" || loadedA.AccentColor != "#DC2626" || len(loadedA.AllowedRoots) != 1 {
		t.Fatalf("workspace config fields not persisted properly: %+v", loadedA)
	}

	// Seed a style constraint in ws_a, copy one-way snapshot to ws_b, then archive ws_a's copy -> ws_b stays active (zero live link).
	srcMem, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t_a", WorkspaceID: "ws_a", Slot: "constraint",
		Content: "回复永远结论先行，不写空话", Source: "user_locked", Locked: true, Status: MemoryStatusActive,
	})
	if err != nil {
		t.Fatalf("UpsertMemoryItem ws_a: %v", err)
	}
	copied, err := st.CopyWorkspaceStyleSnapshot("ws_a", "ws_b", "t_b")
	if err != nil || copied != 1 {
		t.Fatalf("expected 1 style rule copied, got copied=%d err=%v", copied, err)
	}
	// Mutating/archiving ws_a MUST NOT affect ws_b.
	_ = st.SetMemoryItemStatus("t_a", srcMem.ID, MemoryStatusArchived)
	bItems, err := st.ListActiveMemoryItems("t_b")
	if err != nil || len(bItems) != 1 || !strings.Contains(bItems[0].Content, "结论先行") || bItems[0].WorkspaceID != "ws_b" {
		t.Fatalf("expected one-way independent snapshot in ws_b, got %+v err=%v", bItems, err)
	}

	// CopyWorkspaceStyleSnapshot must reject "all" or empty workspace IDs rather than building invalid SQL.
	if _, err := st.CopyWorkspaceStyleSnapshot("all", "ws_b", ""); err == nil {
		t.Fatalf("expected CopyWorkspaceStyleSnapshot(\"all\", ...) to return an error")
	}
	if _, err := st.CopyWorkspaceStyleSnapshot("ws_a", "all", ""); err == nil {
		t.Fatalf("expected CopyWorkspaceStyleSnapshot(..., \"all\") to return an error")
	}
	if _, err := st.CopyWorkspaceStyleSnapshot("ws_a", LegacySharedWSID, ""); err == nil {
		t.Fatalf("expected CopyWorkspaceStyleSnapshot(..., ws_shared, \"\") to fail")
	}
	// Copying into __general__ writes to ws-style-__general__ and stays isolated to __general__.
	genCopied, err := st.CopyWorkspaceStyleSnapshot("ws_a", GeneralWorkspaceID, "")
	if err != nil || genCopied != 0 {
		// srcMem in ws_a was archived above, so 0 active rules copied without error.
		t.Fatalf("expected CopyWorkspaceStyleSnapshot(..., __general__, \"\") to succeed cleanly, got copied=%d err=%v", genCopied, err)
	}
}

func TestSearchGlobalSessionsChinesePreviewNoPanicAndGeneralExcludesLegacyProjectThreads(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open store: %v", err)
	}
	defer st.Close()

	now := time.Now().UnixMilli()
	// 70 Chinese characters = 210 UTF-8 bytes (> 180 bytes, < 180 runes).
	// Previously len(preview) > 180 followed by []rune(preview)[:180] panicked!
	cn70 := strings.Repeat("风控校验规则", 11) + "核心结论" // 70 runes, 210 bytes
	if len(cn70) <= 180 || len([]rune(cn70)) >= 180 {
		t.Fatalf("test fixture must have byteLen>180 and runeLen<180, got bytes=%d runes=%d", len(cn70), len([]rune(cn70)))
	}

	_ = st.SaveThread(ThreadRow{
		ID: "t_cn_preview", Type: "dm", Name: "中文预览截断回归", AgentID: "a1",
		WorkspaceID: "ws_cn", WorkspacePath: "/tmp/cn-proj",
	})
	_ = st.AppendMessage(MessageRow{
		ThreadID: "t_cn_preview", From: "user", Text: cn70, TS: now,
	})

	hits, err := st.SearchGlobalSessionsScoped("ws_cn", "风控校验", "", "all", 10)
	if err != nil {
		t.Fatalf("SearchGlobalSessionsScoped CN 70-rune preview: %v", err)
	}
	if len(hits) != 1 || hits[0].ID != "t_cn_preview" || hits[0].Preview != cn70 {
		t.Fatalf("expected intact 70-rune Chinese preview without panic, got %+v", hits)
	}

	// Legacy real project thread with empty workspace_id="" MUST NOT leak into __general__ search or attachments.
	_ = st.SaveThread(ThreadRow{
		ID: "t_legacy_real_proj", Type: "dm", Name: "遗留独立项目会话", AgentID: "a2",
		WorkspaceID: "", WorkspacePath: "/tmp/secret-unregistered-project",
	})
	_ = st.AppendMessage(MessageRow{
		ThreadID:        "t_legacy_real_proj",
		From:            "user",
		Text:            "独立项目敏感线索 LEGACY_REAL_PROJ_TOKEN_99",
		AttachmentsJSON: `[{"name":"secret_budget.pdf","localPath":"/tmp/attachments/secret_budget.pdf"}]`,
		TS:              now + 10,
	})

	// Genuine general thread with empty workspace_id and pseudo path MUST remain searchable in __general__.
	_ = st.SaveThread(ThreadRow{
		ID: "t_real_general", Type: "dm", Name: "通用空间会话", AgentID: "a3",
		WorkspaceID: "", WorkspacePath: "/Users/tester/.musedesk/general",
	})
	_ = st.AppendMessage(MessageRow{
		ThreadID:        "t_real_general",
		From:            "user",
		Text:            "通用空间正常笔记 GENERAL_VISIBLE_TOKEN_42",
		AttachmentsJSON: `[{"name":"general_note.png","localPath":"/tmp/attachments/general_note.png"}]`,
		TS:              now + 20,
	})

	genHits, err := st.SearchGlobalSessionsScoped(GeneralWorkspaceID, "LEGACY_REAL_PROJ_TOKEN_99", "", "all", 10)
	if err != nil {
		t.Fatalf("SearchGlobalSessionsScoped general: %v", err)
	}
	if len(genHits) != 0 {
		t.Fatalf("__general__ leaked legacy workspace_id='' real project thread: %+v", genHits)
	}

	genVisible, err := st.SearchGlobalSessionsScoped(GeneralWorkspaceID, "GENERAL_VISIBLE_TOKEN_42", "", "all", 10)
	if err != nil || len(genVisible) != 1 || genVisible[0].ID != "t_real_general" {
		t.Fatalf("expected __general__ to still find genuine general thread, got %+v err=%v", genVisible, err)
	}

	attPaths, err := st.ListWorkspaceAttachmentPaths(GeneralWorkspaceID)
	if err != nil {
		t.Fatalf("ListWorkspaceAttachmentPaths: %v", err)
	}
	if attPaths["secret_budget.pdf"] {
		t.Fatalf("__general__ ListWorkspaceAttachmentPaths leaked real project attachment: %+v", attPaths)
	}
	if !attPaths["general_note.png"] {
		t.Fatalf("__general__ ListWorkspaceAttachmentPaths missing genuine general attachment: %+v", attPaths)
	}

	// Unregistered real project directory ("path:<root>") must recall its own legacy workspace_id="" data
	// without leaking into __general__ or another unregistered directory.
	scopeUnreg := st.ResolveWorkspaceScopeByPath("/tmp/secret-unregistered-project")
	if !strings.HasPrefix(scopeUnreg, "path:") {
		t.Fatalf("expected path:-scoped workspace for unregistered dir, got %q", scopeUnreg)
	}
	otherUnregScope := st.ResolveWorkspaceScopeByPath("/tmp/another-unregistered-project")

	// Seed a legacy memory_item with workspace_id="" on the unregistered project thread.
	_, err = st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t_legacy_real_proj", WorkspaceID: "", Slot: "constraint",
		Content: "未注册独立项目内部硬约束 UNREG_LEGACY_MEM_77", Source: "user_explicit", Status: MemoryStatusActive,
	})
	if err != nil {
		t.Fatalf("UpsertMemoryItem legacy unreg: %v", err)
	}

	// Unregistered project CAN search its own session, memory, and attachments.
	selfSess, err := st.SearchGlobalSessionsScoped(scopeUnreg, "LEGACY_REAL_PROJ_TOKEN_99", "", "all", 10)
	if err != nil || len(selfSess) != 1 || selfSess[0].ID != "t_legacy_real_proj" {
		t.Fatalf("unregistered project failed to search own legacy session: %+v err=%v", selfSess, err)
	}
	selfMem, err := st.SearchMemoryItems(scopeUnreg, "UNREG_LEGACY_MEM_77", false, 10)
	if err != nil || len(selfMem) != 1 {
		t.Fatalf("unregistered project failed to search own legacy memory: %+v err=%v", selfMem, err)
	}
	selfAtts, err := st.ListWorkspaceAttachmentPaths(scopeUnreg)
	if err != nil || !selfAtts["secret_budget.pdf"] || selfAtts["general_note.png"] {
		t.Fatalf("unregistered project attachment isolation mismatch: %+v err=%v", selfAtts, err)
	}

	// Neither __general__ nor another unregistered project may see t_legacy_real_proj's memory or session.
	if genMemLeak, _ := st.SearchMemoryItems(GeneralWorkspaceID, "UNREG_LEGACY_MEM_77", false, 10); len(genMemLeak) != 0 {
		t.Fatalf("__general__ leaked unregistered project legacy memory: %+v", genMemLeak)
	}
	if otherMemLeak, _ := st.SearchMemoryItems(otherUnregScope, "UNREG_LEGACY_MEM_77", false, 10); len(otherMemLeak) != 0 {
		t.Fatalf("other unregistered project leaked memory: %+v", otherMemLeak)
	}
	if otherSessLeak, _ := st.SearchGlobalSessionsScoped(otherUnregScope, "LEGACY_REAL_PROJ_TOKEN_99", "", "all", 10); len(otherSessLeak) != 0 {
		t.Fatalf("other unregistered project leaked session: %+v", otherSessLeak)
	}
}
