package orchestrator

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestWorkspaceSearch_StrictIsolationAndMemberForbidden(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsAlphaDir := filepath.Join(tmp, "ws_alpha_dir")
	wsBetaDir := filepath.Join(tmp, "ws_beta_dir")
	_ = os.MkdirAll(wsAlphaDir, 0o755)
	_ = os.MkdirAll(wsBetaDir, 0o755)

	var evMu sync.Mutex
	var events []protocol.Envelope
	orch := New("host-search", dataDir, wsAlphaDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude},
	}, nil, func(env protocol.Envelope) {
		evMu.Lock()
		events = append(events, env)
		evMu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	_ = orch.Store().UpsertWorkspace(storage.WorkspaceRow{ID: "ws_alpha", Name: "空间A", RootPath: wsAlphaDir, LastActiveAt: time.Now().UnixMilli()})
	_ = orch.Store().UpsertWorkspace(storage.WorkspaceRow{ID: "ws_beta", Name: "空间B", RootPath: wsBetaDir, LastActiveAt: time.Now().UnixMilli()})

	agA := orch.CreateAgent("研发A", "研发", protocol.EngineClaude, wsAlphaDir)
	agA2 := orch.CreateAgent("产品A", "产品", protocol.EngineClaude, wsAlphaDir)
	grpA := orch.CreateGroup("Alpha项目群", []string{agA.ID, agA2.ID}, agA.ID, wsAlphaDir)
	agB := orch.CreateAgent("研发B", "研发", protocol.EngineClaude, wsBetaDir)

	dbIDA, _ := orch.Store().AppendMessageWithID(storage.MessageRow{
		ThreadID: grpA.ID, From: agA.ID, TS: 1001,
		Text: "Alpha 预算方案已定稿\n<!--MUSEDESK_DETAILS-->\n细节展开内容",
	})
	_, _ = orch.Store().AppendMessageWithID(storage.MessageRow{
		ThreadID: "dm-" + agB.ID, From: agB.ID, TS: 2002,
		Text: "Beta 绝密预算方案绝不可出现在 Alpha 搜索结果",
	})
	_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_alpha_1", WorkspaceID: "ws_alpha", Title: "Alpha 预算清单",
		Summary: "Alpha 空间年度预算拆解", SourcePath: filepath.Join(wsAlphaDir, "budget.md"),
		SourceEngine: "claude", UpdatedAt: 1010,
	})
	_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_beta_1", WorkspaceID: "ws_beta", Title: "Beta 绝密预算清单",
		Summary: "Beta 空间绝密预算", SourcePath: filepath.Join(wsBetaDir, "secret.md"),
		SourceEngine: "claude", UpdatedAt: 2020,
	})

	lastResult := func(reqID string) (protocol.Envelope, bool) {
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			evMu.Lock()
			for i := len(events) - 1; i >= 0; i-- {
				if events[i].Type == "workspace.search.result" && events[i].Body["requestId"] == reqID {
					ev := events[i]
					evMu.Unlock()
					return ev, true
				}
			}
			evMu.Unlock()
			time.Sleep(10 * time.Millisecond)
		}
		return protocol.Envelope{}, false
	}

	// 1. AC-1: Owner searches ws_alpha for 2-char Chinese "预算" -> ONLY ws_alpha messages & docs returned.
	rawA, _ := json.Marshal(protocol.Envelope{
		Type: "workspace.search", TargetClientID: "cli_owner_1",
		Body: map[string]any{"requestId": "req_a", "workspaceId": "ws_alpha", "query": "预算", "limit": 10},
	})
	orch.HandleIncoming(context.Background(), rawA)
	resA, ok := lastResult("req_a")
	if !ok || resA.Body["ok"] != true || resA.TargetClientID != "cli_owner_1" {
		t.Fatalf("expected targeted ok workspace.search.result for ws_alpha, got ok=%v ev=%+v", ok, resA)
	}
	msgsA := resA.Body["messages"].([]workspaceSearchMessageItem)
	docsA := resA.Body["docs"].([]workspaceSearchDocItem)
	if len(msgsA) != 1 || msgsA[0].DBID != dbIDA || msgsA[0].ThreadID != grpA.ID || msgsA[0].Sender != "研发A" || strings.Contains(msgsA[0].Snippet, "<!--MUSEDESK_DETAILS-->") {
		t.Fatalf("expected strictly 1 ws_alpha message hit with resolved sender & stripped marker, got %+v", msgsA)
	}
	if len(docsA) != 1 || docsA[0].ID != "doc_alpha_1" {
		t.Fatalf("expected strictly 1 ws_alpha doc hit (0 ws_beta leak), got %+v", docsA)
	}

	// 2. Reject empty workspaceId, ws_shared, and >120 rune query.
	for i, badBody := range []map[string]any{
		{"requestId": "req_bad_0", "workspaceId": "", "query": "预算"},
		{"requestId": "req_bad_1", "workspaceId": "ws_shared", "query": "预算"},
		{"requestId": "req_bad_2", "workspaceId": "ws_alpha", "query": strings.Repeat("字", 121)},
	} {
		orch.handleWorkspaceSearch(protocol.Envelope{Type: "workspace.search", TargetClientID: "cli_owner_1", Body: badBody})
		reqID := badBody["requestId"].(string)
		ev, found := lastResult(reqID)
		if !found || ev.Body["ok"] != false {
			t.Fatalf("bad case #%d expected ok=false, got found=%v ev=%+v", i, found, ev)
		}
	}

	// 3. AC-2: memberOrigin=true and actor.IsMember() MUST fail closed with "forbidden" and 0 data leaked.
	rawMemberFlag, _ := json.Marshal(protocol.Envelope{
		Type: "workspace.search", TargetClientID: "cli_member_1",
		Body: map[string]any{"requestId": "req_m1", "workspaceId": "ws_alpha", "query": "预算", "memberOrigin": true},
	})
	orch.HandleIncoming(context.Background(), rawMemberFlag)
	resM1, ok := lastResult("req_m1")
	if !ok || resM1.Body["ok"] != false || resM1.Body["error"] != "forbidden" ||
		len(resM1.Body["messages"].([]workspaceSearchMessageItem)) != 0 || len(resM1.Body["docs"].([]workspaceSearchDocItem)) != 0 {
		t.Fatalf("memberOrigin=true expected forbidden with 0 results, got ok=%v ev=%+v", ok, resM1)
	}

	orch.handleWorkspaceSearch(protocol.Envelope{
		Type: "workspace.search",
		Body: map[string]any{
			"requestId": "req_m2", "workspaceId": "ws_alpha", "query": "预算",
			"_actor": map[string]any{"userId": "u_mem", "role": protocol.ActorRoleMember, "clientId": "cli_member_2", "scopeType": "workspace", "scopeId": "ws_alpha"},
		},
	})
	resM2, ok := lastResult("req_m2")
	if !ok || resM2.Body["ok"] != false || resM2.Body["error"] != "forbidden" || resM2.TargetClientID != "cli_member_2" {
		t.Fatalf("actor.IsMember() direct call expected forbidden, got ok=%v ev=%+v", ok, resM2)
	}

	// Also verify HandleIncoming with actor.IsMember() is blocked by member whitelist with 0 search results emitted.
	rawMemberActor, _ := json.Marshal(protocol.Envelope{
		Type: "workspace.search",
		Body: map[string]any{
			"requestId": "req_m3", "workspaceId": "ws_alpha", "query": "预算",
			"_actor": map[string]any{"userId": "u_mem", "role": protocol.ActorRoleMember, "clientId": "cli_member_3", "scopeType": "workspace", "scopeId": "ws_alpha"},
		},
	})
	orch.HandleIncoming(context.Background(), rawMemberActor)
	evMu.Lock()
	sawForbiddenErr := false
	for _, ev := range events {
		if ev.Type == "workspace.search.result" && ev.Body["requestId"] == "req_m3" {
			t.Fatalf("HandleIncoming member actor must never reach workspace.search.result: %+v", ev)
		}
		if ev.Type == "error" && ev.TargetClientID == "cli_member_3" && ev.Body["code"] == protocol.CodeForbiddenForMember {
			sawForbiddenErr = true
		}
	}
	evMu.Unlock()
	if !sawForbiddenErr {
		t.Fatalf("expected 403 forbidden_for_member error for member HandleIncoming workspace.search")
	}
}
