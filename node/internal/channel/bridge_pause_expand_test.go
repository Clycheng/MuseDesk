package channel

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestBridgeAutoPausePushWhenPendingNilAndDebounce(t *testing.T) {
	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "dm-sec", Type: "dm", Name: "全局秘书", AgentID: "a_sec", Engine: "claude", WorkspaceName: "通用空间"},
			{ID: "g_proj", Type: "group", Name: "核心研发群", WorkspaceName: "MuseDesk 主仓"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)

	curTime := time.Date(2026, 12, 28, 16, 0, 0, 0, time.UTC)
	bridge.mu.Lock()
	bridge.nowFn = func() time.Time { return curTime }
	wx := &fakeChannelAdapter{kind: KindWeixin}
	fs := &fakeChannelAdapter{kind: KindFeishu}
	bridge.adapters[KindWeixin] = wx
	bridge.adapters[KindFeishu] = fs
	bridge.cfg.LastTargets = map[string]OutboundTarget{
		string(KindWeixin): {Channel: KindWeixin, ChatID: "wx_owner", ContextToken: "ctx_wx"},
		string(KindFeishu): {Channel: KindFeishu, ChatID: "oc_owner"},
	}
	bridge.mu.Unlock()

	// 1. Non-auto-pause error when pending == nil must NOT push to LastTargets.
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "g_proj",
		Body:     map[string]any{"kind": protocol.EventKindError, "code": "rate_limited", "message": "temporary 429"},
	})
	time.Sleep(40 * time.Millisecond)
	wx.mu.Lock()
	fs.mu.Lock()
	if len(wx.texts) != 0 || len(fs.texts) != 0 {
		t.Fatalf("unexpected push for non-auto-pause error: wx=%d fs=%d", len(wx.texts), len(fs.texts))
	}
	fs.mu.Unlock()
	wx.mu.Unlock()

	// 2. Auto-pause runtime_stalled with pending == nil pushes crisp alert to BOTH WeChat & Feishu.
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "g_proj",
		Body: map[string]any{
			"kind":    protocol.EventKindError,
			"code":    protocol.CodeRuntimeStalled,
			"message": "连续 2 轮无实质推进，已自动暂停等待介入。",
		},
	})
	waitForCondition(t, 2*time.Second, func() bool {
		wx.mu.Lock()
		fs.mu.Lock()
		defer fs.mu.Unlock()
		defer wx.mu.Unlock()
		return len(wx.texts) == 1 && len(fs.texts) == 1
	})
	wx.mu.Lock()
	firstMsg := wx.texts[0]
	wx.mu.Unlock()
	for _, want := range []string{
		"核心研发群",
		"MuseDesk 主仓",
		"连续 2 轮无实质推进，已自动暂停等待介入。",
		"回复 /switch 2 切入该群或前往网页端点击「继续」恢复",
	} {
		if !strings.Contains(firstMsg.text, want) {
			t.Fatalf("expected auto-pause notice to contain %q, got:\n%s", want, firstMsg.text)
		}
	}

	// 3. Repeat same (threadID, code) within 2-minute cooldown -> suppressed.
	bridge.mu.Lock()
	curTime = curTime.Add(30 * time.Second)
	bridge.mu.Unlock()
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "g_proj",
		Body: map[string]any{
			"kind":    protocol.EventKindError,
			"code":    protocol.CodeRuntimeStalled,
			"message": "重复停滞告警",
		},
	})
	time.Sleep(50 * time.Millisecond)
	wx.mu.Lock()
	if len(wx.texts) != 1 {
		t.Fatalf("expected duplicate auto-pause within 2m cooldown to be suppressed, got %d messages", len(wx.texts))
	}
	wx.mu.Unlock()

	// 4. Different auto-pause code (safety_valve / runtime_safety_valve) is NOT suppressed by runtime_stalled cooldown.
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "g_proj",
		Body: map[string]any{
			"kind":    protocol.EventKindError,
			"code":    protocol.CodeRuntimeSafetyValve,
			"message": "单任务连续执行已达 60 轮安全阀上限。",
		},
	})
	waitForCondition(t, 2*time.Second, func() bool {
		wx.mu.Lock()
		defer wx.mu.Unlock()
		return len(wx.texts) == 2
	})

	// 5. After 2-minute cooldown expires, runtime_stalled pushes again.
	bridge.mu.Lock()
	curTime = curTime.Add(2*time.Minute + time.Second)
	bridge.mu.Unlock()
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "g_proj",
		Body: map[string]any{
			"kind":    protocol.EventKindError,
			"code":    protocol.CodeRuntimeStalled,
			"message": "冷却结束后再次停滞。",
		},
	})
	waitForCondition(t, 2*time.Second, func() bool {
		wx.mu.Lock()
		defer wx.mu.Unlock()
		return len(wx.texts) == 3
	})
}

func TestBridgeAutoPauseNoDoubleSendWhenPendingActive(t *testing.T) {
	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "g_chat", Type: "group", Name: "头脑风暴群", WorkspaceName: "增长空间"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	wx := &fakeChannelAdapter{kind: KindWeixin}
	bridge.mu.Lock()
	bridge.adapters[KindWeixin] = wx
	bridge.cfg.DefaultThreadID = "g_chat"
	bridge.mu.Unlock()

	// Inbound message sets both LastTargets["weixin"] AND pending["g_chat"] for the exact same chat.
	bridge.handleInbound(InboundMessage{
		Channel:      KindWeixin,
		ChatID:       "wx_boss",
		Text:         "请开始讨论方案",
		ContextToken: "ctx_live_1",
	})

	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "g_chat",
		Body: map[string]any{
			"kind":    protocol.EventKindError,
			"code":    protocol.CodeRelayLimitReached,
			"message": "群聊自动接力已执行 15 轮并暂停，等待你确认是否继续。",
		},
	})

	waitForCondition(t, 2*time.Second, func() bool {
		wx.mu.Lock()
		defer wx.mu.Unlock()
		return len(wx.texts) >= 1
	})
	// Immediately emit the same event again while pending is now nil -> must stay at 1 total send!
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "g_chat",
		Body: map[string]any{
			"kind":    protocol.EventKindError,
			"code":    protocol.CodeRelayLimitReached,
			"message": "群聊自动接力已执行 15 轮并暂停，等待你确认是否继续。",
		},
	})
	time.Sleep(60 * time.Millisecond)

	wx.mu.Lock()
	defer wx.mu.Unlock()
	if len(wx.texts) != 1 {
		t.Fatalf("expected strictly 1 notification (no double-send when pending != nil), got %d: %+v", len(wx.texts), wx.texts)
	}
	if wx.texts[0].target.ContextToken != "ctx_live_1" {
		t.Fatalf("expected freshest pending context_token preserved, got %q", wx.texts[0].target.ContextToken)
	}
	if !strings.Contains(wx.texts[0].text, "头脑风暴群") || !strings.Contains(wx.texts[0].text, "回复 /switch 1") {
		t.Fatalf("unexpected notification content: %s", wx.texts[0].text)
	}
}

func TestBridgeChineseExpandCommandsExactMatchOnly(t *testing.T) {
	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "th_1", Type: "dm", Name: "架构师", AgentID: "ag_1", Engine: "claude"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	wx := &fakeChannelAdapter{kind: KindWeixin}
	bridge.mu.Lock()
	bridge.adapters[KindWeixin] = wx
	bridge.mu.Unlock()

	detailsBody := strings.Repeat("架构方案细节与性能压测数据。", 12)
	fullReply := "结论：推荐方案 B。\n<!--MUSEDESK_DETAILS-->\n" + detailsBody

	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u1", Text: "给个建议", ContextToken: "ctx_1"})
	bridge.ObserveEnvelope(protocol.Envelope{Type: protocol.EnvelopeTypeAgentEvent, ThreadID: "th_1", Body: map[string]any{"kind": protocol.EventKindMessageDelta, "delta": fullReply}})
	bridge.ObserveEnvelope(protocol.Envelope{Type: protocol.EnvelopeTypeAgentEvent, ThreadID: "th_1", Body: map[string]any{"kind": protocol.EventKindTurnCompleted}})
	waitForCondition(t, 2*time.Second, func() bool {
		wx.mu.Lock()
		defer wx.mu.Unlock()
		return len(wx.texts) >= 1
	})

	// 1. Exact short Chinese commands + /detail + /more must expand details without dispatching thread.send.
	backend.mu.Lock()
	dispatchedBefore := len(backend.dispatched)
	backend.mu.Unlock()

	for _, cmd := range []string{"展开", " 详情 ", "看详情", "查看详情", "/detail", "/more"} {
		wx.mu.Lock()
		before := len(wx.texts)
		wx.mu.Unlock()
		bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u1", Text: cmd, ContextToken: "ctx_1"})
		wx.mu.Lock()
		if len(wx.texts) != before+1 || wx.texts[len(wx.texts)-1].text != detailsBody {
			t.Fatalf("command %q failed to expand details: got %+v", cmd, wx.texts[before:])
		}
		wx.mu.Unlock()
	}

	backend.mu.Lock()
	if len(backend.dispatched) != dispatchedBefore {
		t.Fatalf("exact expand commands must not dispatch thread.send: before=%d after=%d", dispatchedBefore, len(backend.dispatched))
	}
	backend.mu.Unlock()

	// 2. Normal sentences containing 展开/详情 MUST NOT be hijacked and must dispatch to orchestrator.
	normalSentences := []string{
		"帮我展开讲讲这个方案",
		"查看详情页样式",
		"展开说说为什么不用方案A",
		"详情如下请审阅",
	}
	for _, sentence := range normalSentences {
		backend.mu.Lock()
		before := len(backend.dispatched)
		backend.mu.Unlock()
		bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u1", Text: sentence, ContextToken: "ctx_1"})
		backend.mu.Lock()
		if len(backend.dispatched) != before+1 {
			t.Fatalf("normal sentence %q was hijacked instead of dispatching to orchestrator!", sentence)
		}
		body, _ := backend.dispatched[len(backend.dispatched)-1]["body"].(map[string]any)
		if body["text"] != sentence {
			t.Fatalf("dispatched text mismatch: got %v want %q", body["text"], sentence)
		}
		backend.mu.Unlock()
	}
}

func TestBridgeExpandRestartFallbackAndSwitchIsolation(t *testing.T) {
	baseDir := t.TempDir()
	th1Details := strings.Repeat("空间A私有详情内容，严禁跨群泄漏。", 10)
	th1Full := "结论：空间A分析完成。\n<!--MUSEDESK_DETAILS-->\n" + th1Details

	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "th_1", Type: "dm", Name: "空间A顾问", AgentID: "ag_1", Engine: "claude", WorkspaceName: "空间A"},
			{ID: "th_2", Type: "dm", Name: "空间B顾问", AgentID: "ag_2", Engine: "codex", WorkspaceName: "空间B"},
			{ID: "th_3", Type: "dm", Name: "空会话顾问", AgentID: "ag_3", Engine: "claude", WorkspaceName: "空间C"},
		},
		latestAssist: map[string]string{
			"th_1": th1Full,
			"th_2": "好的，已收到，无需展开。",
		},
	}

	// Simulate pre-restart state: bind chat to th_1 and persist channels.json.
	b1 := NewBridge(baseDir, backend, nil)
	b1.adapters[KindWeixin] = &fakeChannelAdapter{kind: KindWeixin}
	b1.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u9", Text: "/switch 1", ContextToken: "ctx_9"})

	// Simulate musedesk-node restart: brand new Bridge instance with empty cachedDetails & lastDetailThreadID.
	b2 := NewBridge(baseDir, backend, nil)
	wx := &fakeChannelAdapter{kind: KindWeixin}
	b2.adapters[KindWeixin] = wx

	b2.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u9", Text: "展开", ContextToken: "ctx_9"})
	wx.mu.Lock()
	if len(wx.texts) != 1 || wx.texts[0].text != th1Details {
		t.Fatalf("expected restart fallback to fetch th_1 details from backend, got %+v", wx.texts)
	}
	wx.mu.Unlock()

	// Switch to th_2 -> MUST clear cachedDetails AND lastDetailThreadID so th_1 details NEVER leak!
	b2.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u9", Text: "/switch 2", ContextToken: "ctx_9"})
	b2.mu.Lock()
	_, hasCache := b2.cachedDetails[chatKey(KindWeixin, "wx_u9")]
	_, hasDetailTID := b2.lastDetailThreadID[chatKey(KindWeixin, "wx_u9")]
	b2.mu.Unlock()
	if hasCache || hasDetailTID {
		t.Fatalf("expected /switch to clear both cachedDetails and lastDetailThreadID, got cache=%v tid=%v", hasCache, hasDetailTID)
	}

	// Asking for 详情 on th_2 (which only has a short non-folded reply) must report clearly, never th_1's details.
	b2.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u9", Text: "详情", ContextToken: "ctx_9"})
	wx.mu.Lock()
	last := wx.texts[len(wx.texts)-1].text
	wx.mu.Unlock()
	if last != "当前最新一条回复没有可展开的折叠详情。" {
		t.Fatalf("expected clear non-folded reply notice on th_2, got %q", last)
	}
	if strings.Contains(last, "空间A私有详情") {
		t.Fatalf("cross-thread detail leak detected: %q", last)
	}

	// Switch to th_3 (no assistant messages at all) -> reports empty clearly.
	b2.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u9", Text: "/switch 3", ContextToken: "ctx_9"})
	b2.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_u9", Text: "展开", ContextToken: "ctx_9"})
	wx.mu.Lock()
	lastEmpty := wx.texts[len(wx.texts)-1].text
	wx.mu.Unlock()
	if !strings.Contains(lastEmpty, "暂无可展开") {
		t.Fatalf("expected empty notice on th_3, got %q", lastEmpty)
	}

	// Verify ExtractDetailsForExpand directly on both marker and unmarked auto-collapsed replies.
	if det, ok := ExtractDetailsForExpand(th1Full); !ok || det != th1Details {
		t.Fatalf("ExtractDetailsForExpand marker failed: ok=%v det=%q", ok, det)
	}
	if det, ok := ExtractDetailsForExpand("短回复"); ok || det != "" {
		t.Fatalf("ExtractDetailsForExpand short reply should return false, got ok=%v det=%q", ok, det)
	}
	unmarked := fmt.Sprintf("结论：已完成线上验证，请查看下方详细日志。\n\n### 详细日志\n%s", strings.Repeat("详细排查输出记录。", 16))
	if det, ok := ExtractDetailsForExpand(unmarked); !ok || !strings.Contains(det, "详细日志") {
		t.Fatalf("ExtractDetailsForExpand auto-collapsed failed: ok=%v det=%q", ok, det)
	}
}

func TestBridgeGroupTerminalStatePushAndDedupe(t *testing.T) {
	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "g_brainstorm", Type: "group", Name: "头脑风暴群", WorkspaceName: "通用空间"},
			{ID: "dm-a1", Type: "dm", Name: "秘书", AgentID: "a1", WorkspaceName: "通用空间"},
		},
		latestAssist: map[string]string{
			"g_brainstorm": "核心结论：选方案 A 并分两波推进。\n<!--MUSEDESK_DETAILS-->\n完整脑暴纪要与风险清单：" + strings.Repeat("详细论证、排期与边界分析内容。", 8),
			"dm-a1":        "私聊消息",
		},
	}

	b := NewBridge(t.TempDir(), backend, nil)
	wx := &fakeChannelAdapter{kind: KindWeixin}
	now := time.Date(2026, 12, 28, 16, 30, 0, 0, time.UTC)
	b.mu.Lock()
	b.nowFn = func() time.Time { return now }
	b.adapters[KindWeixin] = wx
	b.cfg.LastTargets = map[string]OutboundTarget{
		string(KindWeixin): {Channel: KindWeixin, ChatID: "wx_owner", ContextToken: "ctx_o"},
	}
	b.mu.Unlock()

	// 1. Group awaiting_approval pushes 3-line summary + workspace/group name + allows immediate 展开.
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeRuntimeStateUpdated,
		ThreadID: "g_brainstorm",
		Body:     map[string]any{"status": protocol.CodeAwaitingApproval, "pausedReason": "等待用户确认或补充指示"},
	})
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		wx.mu.Lock()
		n := len(wx.texts)
		wx.mu.Unlock()
		if n >= 1 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	wx.mu.Lock()
	if len(wx.texts) != 1 {
		wx.mu.Unlock()
		t.Fatalf("expected 1 push for awaiting_approval, got %d", len(wx.texts))
	}
	msg := wx.texts[0].text
	wx.mu.Unlock()
	if !strings.Contains(msg, "头脑风暴群") || !strings.Contains(msg, "通用空间") || !strings.Contains(msg, "选方案 A") {
		t.Fatalf("unexpected awaiting_approval push content: %q", msg)
	}

	// Owner replies 展开 -> expands full brainstorming report immediately.
	b.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_owner", Text: "展开", ContextToken: "ctx_o"})
	wx.mu.Lock()
	if len(wx.texts) != 2 || !strings.Contains(wx.texts[1].text, "完整脑暴纪要") {
		wx.mu.Unlock()
		t.Fatalf("expected 展开 after group push to return full details, got %+v", wx.texts)
	}
	wx.mu.Unlock()

	// 2. Same terminal state within 2m cooldown is deduplicated; DM awaiting_approval does NOT spam; checkpoint pausedReason does NOT double-push.
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeRuntimeStateUpdated,
		ThreadID: "g_brainstorm",
		Body:     map[string]any{"status": protocol.CodeAwaitingApproval, "pausedReason": "等待用户确认或补充指示"},
	})
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeRuntimeStateUpdated,
		ThreadID: "dm-a1",
		Body:     map[string]any{"status": protocol.CodeAwaitingApproval},
	})
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeRuntimeStateUpdated,
		ThreadID: "g_brainstorm",
		Body:     map[string]any{"status": protocol.CodeAwaitingApproval, "pausedReason": "讨论已执行 8 轮并暂停等待确认"},
	})
	time.Sleep(50 * time.Millisecond)
	wx.mu.Lock()
	if len(wx.texts) != 2 {
		wx.mu.Unlock()
		t.Fatalf("expected cooldown/DM/checkpoint suppression to keep count=2, got %d", len(wx.texts))
	}
	wx.mu.Unlock()

	// 3. Natural multi-turn wrap-up (group.concluded) pushes once cleanly.
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: "g_brainstorm",
		Body: map[string]any{
			"kind":          protocol.EventKindGroupConcluded,
			"code":          protocol.CodeGroupConcluded,
			"summary":       "多轮自然收口结论。",
			"executedTurns": 3,
		},
	})
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		wx.mu.Lock()
		n := len(wx.texts)
		wx.mu.Unlock()
		if n >= 3 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	wx.mu.Lock()
	defer wx.mu.Unlock()
	if len(wx.texts) != 3 || !strings.Contains(wx.texts[2].title, "已收口") {
		t.Fatalf("expected group.concluded push as 3rd message, got %+v", wx.texts)
	}
}
