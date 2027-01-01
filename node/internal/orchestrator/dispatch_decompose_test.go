package orchestrator

import (
	"context"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestDispatchMentionsRoutingAndCompletionMarker(t *testing.T) {
	if hasBroadcastAllMention("```sh\n@全体成员\n``` user@all.com `@All`") {
		t.Fatalf("code fence, inline code, and email must not trigger broadcast")
	}
	if !hasBroadcastAllMention("请 @所有人 对齐进度") || !hasBroadcastAllMention("ping @All!") {
		t.Fatalf("expected explicit broadcast mentions to match")
	}
	if hasCompletionMarker("```\n" + groupCompleteMarker + "\n``` `" + groupCompleteMarker + "`") {
		t.Fatalf("code blocks must not trigger group completion marker")
	}
	if !hasCompletionMarker("收口完毕 " + groupCompleteMarker) {
		t.Fatalf("expected bare completion marker to match")
	}

	tmp := t.TempDir()
	ws := filepath.Join(tmp, "ws")
	orch := New("hst_dm", filepath.Join(tmp, "data"), ws, nil, nil, func(protocol.Envelope) {})
	defer func() { _ = orch.Close() }()

	aShort := orch.CreateAgent("开发", "工程师", protocol.EngineAntigravity, ws)
	aLong := orch.CreateAgent("开发专家", "架构师", protocol.EngineAntigravity, ws)
	aLead := orch.CreateAgent("组长", "负责人", protocol.EngineAntigravity, ws)
	grp := orch.CreateGroup("核心群", []string{aShort.ID, aLong.ID, aLead.ID}, aLead.ID, ws)

	// Longest-name match wins: "@开发专家" must not also match "@开发"
	got := orch.ResolveRecipients(grp.ID, "请 @开发专家 评估一下")
	if len(got) != 1 || got[0] != aLong.ID {
		t.Fatalf("longest mention mismatch: got=%v want=[%s]", got, aLong.ID)
	}
	// No mention -> LeadAgentID fallback, then Members[0] when LeadAgentID empty
	if def := orch.ResolveRecipients(grp.ID, "大家好"); len(def) != 1 || def[0] != aLead.ID {
		t.Fatalf("lead fallback mismatch: got=%v want=[%s]", def, aLead.ID)
	}
	orch.mu.Lock()
	orch.threads[grp.ID].LeadAgentID = ""
	orch.mu.Unlock()
	if m0 := orch.ResolveRecipients(grp.ID, "无组长兜底"); len(m0) != 1 || m0[0] != aShort.ID {
		t.Fatalf("Members[0] fallback mismatch: got=%v want=[%s]", m0, aShort.ID)
	}
}

func TestDispatchTurnMutexActiveTurnLeaseAndPrompt(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "ws")
	orch := New("hst_dt", filepath.Join(tmp, "data"), ws, nil, nil, func(protocol.Envelope) {})
	defer func() { _ = orch.Close() }()

	// 1. threadSyncKey group/DM + default/custom account suffix
	if got := threadSyncKey("group", "a1", protocol.EngineCodex, "acct2"); got != "a1:codex:acct2" {
		t.Fatalf("unexpected group sync key: %q", got)
	}
	if got := threadSyncKey("dm", "a1", protocol.EngineClaude, DefaultAccountID); got != "claude" {
		t.Fatalf("unexpected dm default sync key: %q", got)
	}

	// 2. getThreadTurnMutex returns identical per-thread mutex under concurrent -race access
	var wg sync.WaitGroup
	muCh := make(chan *sync.Mutex, 12)
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			muCh <- orch.getThreadTurnMutex("th_fifo")
		}()
	}
	wg.Wait()
	close(muCh)
	var firstMu *sync.Mutex
	for m := range muCh {
		if firstMu == nil {
			firstMu = m
		} else if m != firstMu {
			t.Fatalf("expected identical mutex per thread")
		}
	}

	// 3. registerActiveTurn dedups VisitedThreads & old unregister must not delete newer turn
	meta := a2aTurnMeta{VisitedThreads: []string{"th_1"}}
	ts1, _, unreg1 := orch.registerActiveTurn("th_1", "a1", protocol.EngineCodex, meta, time.Now())
	if len(ts1.VisitedThreads) != 1 || ts1.VisitedThreads[0] != "th_1" {
		t.Fatalf("VisitedThreads not deduplicated: %+v", ts1.VisitedThreads)
	}
	ts2, snap2, unreg2 := orch.registerActiveTurn("th_1", "a1", protocol.EngineCodex, meta, time.Now().Add(time.Millisecond))
	unreg1()
	orch.mu.Lock()
	keptTurn, keptSnap := orch.activeTurns[sessionKey("th_1", "a1")], orch.liveTurns["th_1"]
	orch.mu.Unlock()
	if keptTurn != ts2 || keptSnap != snap2 {
		t.Fatalf("stale unregister deleted newer active turn")
	}
	unreg2()

	// 4. acquireWorkspaceWriteLease cancels cleanly without deadlock when held by another agent
	if err := orch.leases.Acquire(ws, "holder"); err != nil {
		t.Fatalf("setup lease acquire: %v", err)
	}
	defer orch.leases.Release(ws, "holder")
	ctx, cancel := context.WithTimeout(context.Background(), 80*time.Millisecond)
	defer cancel()
	if rel, ok := orch.acquireWorkspaceWriteLease(ctx, "th_1", "waiter", ws); ok || rel != nil {
		t.Fatalf("expected canceled lease wait to fail cleanly")
	}

	// 5. buildTurnPrompt includes delta sync & attached files block
	a := orch.CreateAgent("小助手", "全栈", protocol.EngineCodex, ws)
	tid := "dm-" + a.ID
	orch.appendMessage(tid, MessageRecord{From: "user", Text: "历史消息1", TS: 1})
	orch.appendMessage(tid, MessageRecord{From: a.ID, Text: "跨引擎同步内容", TS: 2})
	orch.appendMessage(tid, MessageRecord{From: "user", Text: "当前问题", TS: 3})
	finalPrompt, _ := orch.buildTurnPrompt(tid, a.ID, "dm", "请处理附件", false, 1, 3, []driver.PromptAttachment{
		{Name: "shot.png", MimeType: "image/png", Path: "/tmp/shot.png"},
	}, nil)
	if !strings.Contains(finalPrompt, "跨引擎同步内容") || !strings.Contains(finalPrompt, "<attached_files>") || !strings.Contains(finalPrompt, "shot.png") {
		t.Fatalf("buildTurnPrompt missing delta sync or attachments:\n%s", finalPrompt)
	}
}
