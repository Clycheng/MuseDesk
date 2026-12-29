package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestClassifyTurnTerminalDeterministic(t *testing.T) {
	cases := []struct {
		name               string
		reply              string
		hasPendingApproval bool
		failed             bool
		interrupted        bool
		wantKind           string
		wantNeedsUser      bool
	}{
		{
			name:          "interrupted",
			reply:         "请确认是否继续？",
			interrupted:   true,
			wantKind:      "interrupted",
			wantNeedsUser: false,
		},
		{
			name:          "failed",
			reply:         "请确认是否继续？",
			failed:        true,
			wantKind:      "failed",
			wantNeedsUser: false,
		},
		{
			name:               "pending_approval",
			reply:              "一切顺利。",
			hasPendingApproval: true,
			wantKind:           "await_user",
			wantNeedsUser:      true,
		},
		{
			name:          "explicit_await_user_directive",
			reply:         "已完成方案调研。\nTURN_END: await_user",
			wantKind:      "await_user",
			wantNeedsUser: true,
		},
		{
			name:          "explicit_done_directive_overrides_question",
			reply:         "方案 A 还是方案 B？\nTURN_END: done",
			wantKind:      "completed",
			wantNeedsUser: false,
		},
		{
			name:          "genuine_chinese_question",
			reply:         "已完成两套原型。\n你更倾向哪一套方案？",
			wantKind:      "await_user",
			wantNeedsUser: true,
		},
		{
			name:          "genuine_action_request_no_qmark",
			reply:         "已整理出三套报价，请拍板最终档位。",
			wantKind:      "await_user",
			wantNeedsUser: true,
		},
		{
			name:          "genuine_english_question",
			reply:         "All tests passed.\nShould I proceed with the production deploy?",
			wantKind:      "await_user",
			wantNeedsUser: true,
		},
		{
			name:          "routine_completion_report",
			reply:         "已完成回归测试，24/24 全部通过，代码已提交。",
			wantKind:      "completed",
			wantNeedsUser: false,
		},
		{
			name:          "question_inside_code_fence_ignored",
			reply:         "修复完成：\n```ts\nconst ok = ready ? true : false;\n```\n已验证构建通过。",
			wantKind:      "completed",
			wantNeedsUser: false,
		},
		{
			name:          "polite_chinese_closing_ignored",
			reply:         "接口已上线。如有任何问题欢迎随时告诉我？",
			wantKind:      "completed",
			wantNeedsUser: false,
		},
		{
			name:          "polite_english_closing_ignored",
			reply:         "Build succeeded. Let me know if you need anything else?",
			wantKind:      "completed",
			wantNeedsUser: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gotKind, gotNeeds := ClassifyTurnTerminal(tc.reply, tc.hasPendingApproval, tc.failed, tc.interrupted)
			if gotKind != tc.wantKind || gotNeeds != tc.wantNeedsUser {
				t.Fatalf("ClassifyTurnTerminal = (%q, %v), want (%q, %v)", gotKind, gotNeeds, tc.wantKind, tc.wantNeedsUser)
			}
		})
	}
}

func TestReadSyncMarkReadBroadcastMemberGuardAndHostStateBudget(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	var mu sync.Mutex
	var emitted []protocol.Envelope
	orch := New("hst_read_sync", dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	// Seed 50 groups + read cursors to prove host.state stays < 100 KiB.
	for i := 0; i < 50; i++ {
		tid := fmt.Sprintf("grp_%02d", i)
		th := &ThreadRecord{
			ID:            tid,
			Type:          "group",
			Name:          fmt.Sprintf("研发群 %02d", i),
			WorkspacePath: wsDir,
			LastMessageID: int64(100 + i),
			LastMessageAt: int64(1700000000000 + i*1000),
		}
		orch.mu.Lock()
		orch.threads[tid] = th
		orch.mu.Unlock()
		_ = orch.store.SaveThread(storage.ThreadRow{ID: tid, Type: "group", Name: th.Name, WorkspacePath: wsDir})
	}

	// 1. Invited member attempting thread.mark_read MUST be ignored (zero persistence, zero broadcast).
	memberFrame, _ := json.Marshal(protocol.Envelope{
		V:        1,
		Type:     "thread.mark_read",
		ThreadID: "grp_00",
		Body: map[string]any{
			"_actor":     map[string]any{"userId": "u_mem", "role": "member", "displayName": "Bob"},
			"threadId":   "grp_00",
			"lastReadTs": 1700000099999,
		},
	})
	orch.HandleIncoming(context.Background(), memberFrame)
	if cur, _ := orch.store.GetThreadReadCursor("grp_00"); cur != nil {
		t.Fatalf("member thread.mark_read must not persist cursor, got %+v", cur)
	}

	// Explicit memberOrigin flag on owner-shaped frame also ignored.
	orch.handleThreadMarkRead(protocol.Envelope{
		V:        1,
		Type:     "thread.mark_read",
		ThreadID: "grp_00",
		Body: map[string]any{
			"memberOrigin": true,
			"threadId":     "grp_00",
			"lastReadTs":   1700000099999,
		},
	})
	if cur, _ := orch.store.GetThreadReadCursor("grp_00"); cur != nil {
		t.Fatalf("memberOrigin=true must not persist cursor, got %+v", cur)
	}

	// 2. Still unread before owner marks read.
	if !orch.IsThreadUnreadSince("grp_00", 1700000000500) {
		t.Fatal("expected grp_00 to be unread before owner mark_read")
	}

	// 3. Owner marks read via batch cursors -> persisted + broadcast thread.read.updated.
	cursors := make([]map[string]any, 0, 50)
	for i := 0; i < 50; i++ {
		cursors = append(cursors, map[string]any{
			"threadId":       fmt.Sprintf("grp_%02d", i),
			"lastReadMsgId":  100 + i,
			"lastReadTs":     1700000001000 + i*1000,
			"countableCount": 3,
		})
	}
	ownerFrame, _ := json.Marshal(protocol.Envelope{
		V:    1,
		Type: "thread.mark_read",
		Body: map[string]any{"cursors": cursors},
	})
	orch.HandleIncoming(context.Background(), ownerFrame)

	if orch.IsThreadUnreadSince("grp_00", 1700000000500) {
		t.Fatal("expected grp_00 to be marked read after owner thread.mark_read")
	}

	mu.Lock()
	var sawReadUpdated bool
	for _, env := range emitted {
		if env.Type == "thread.read.updated" {
			sawReadUpdated = true
			break
		}
	}
	emitted = nil
	mu.Unlock()
	if !sawReadUpdated {
		t.Fatal("expected thread.read.updated broadcast after owner thread.mark_read")
	}

	// 4. paged_history_v1 host.state includes readCursors and stays < 100 KiB for 50 groups.
	orch.handleSyncNowWithMode(context.Background(), true)
	mu.Lock()
	var hostStateEnv *protocol.Envelope
	for i := range emitted {
		if emitted[i].Type == "host.state" {
			cp := emitted[i]
			hostStateEnv = &cp
			break
		}
	}
	mu.Unlock()
	if hostStateEnv == nil {
		t.Fatal("expected host.state emission")
	}
	rawBytes, err := json.Marshal(hostStateEnv)
	if err != nil {
		t.Fatalf("marshal host.state: %v", err)
	}
	if len(rawBytes) >= 100<<10 {
		t.Fatalf("50-group paged host.state with readCursors exceeded 100 KiB: %d bytes", len(rawBytes))
	}
	rcMap, ok := hostStateEnv.Body["readCursors"].(map[string]storage.ThreadReadCursorRow)
	if !ok || len(rcMap) != 50 {
		t.Fatalf("expected 50 readCursors in host.state, got ok=%v len=%d", ok, len(rcMap))
	}
}
