package channel

import (
	"context"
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

type fakeChannelAdapter struct {
	kind   ChannelKind
	mu     sync.Mutex
	texts  []sentTextMsg
	medias []sentMediaMsg
}

type sentTextMsg struct {
	target OutboundTarget
	title  string
	text   string
}

type sentMediaMsg struct {
	target   OutboundTarget
	path     string
	name     string
	mimeType string
}

func (f *fakeChannelAdapter) Kind() ChannelKind { return f.kind }
func (f *fakeChannelAdapter) Status() ChannelStatus {
	return ChannelStatus{Kind: f.kind, Enabled: true, Configured: true, State: StateConnected}
}
func (f *fakeChannelAdapter) Start(context.Context, func(InboundMessage)) error { return nil }
func (f *fakeChannelAdapter) Stop()                                             {}
func (f *fakeChannelAdapter) SendText(_ context.Context, target OutboundTarget, title, text string) error {
	f.mu.Lock()
	f.texts = append(f.texts, sentTextMsg{target: target, title: title, text: text})
	f.mu.Unlock()
	return nil
}
func (f *fakeChannelAdapter) SendMedia(_ context.Context, target OutboundTarget, filePath, fileName, mimeType string) error {
	f.mu.Lock()
	f.medias = append(f.medias, sentMediaMsg{target: target, path: filePath, name: fileName, mimeType: mimeType})
	f.mu.Unlock()
	return nil
}

func waitForCondition(t *testing.T, timeout time.Duration, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out after %s waiting for condition", timeout)
}

func TestSplitMessageDetails_FenceAwareAndShortThreshold(t *testing.T) {
	// 1. Marker inside ``` and ~~~ fences must never trigger split.
	fencedOnly := strings.Join([]string{
		"示例用法如下：",
		"```markdown",
		"结论",
		"<!--MUSEDESK_DETAILS-->",
		"正文",
		"```",
		"~~~html",
		"<!--MUSEDESK_DETAILS-->",
		"~~~",
	}, "\n")
	if sp := SplitMessageDetails(fencedOnly); sp.HasDetails {
		t.Fatalf("expected marker inside fenced code blocks not to split, got %+v", sp)
	}

	// 2. Marker inside fence followed by a real marker outside fence splits only on the real marker.
	mixed := strings.Join([]string{
		"第一行结论：已完成验证。",
		"```md",
		"<!--MUSEDESK_DETAILS-->",
		"```",
		"<!--MUSEDESK_DETAILS-->",
		strings.Repeat("详细推理与表格数据内容。", 12),
	}, "\n")
	sp := SplitMessageDetails(mixed)
	if !sp.HasDetails {
		t.Fatalf("expected real marker outside fence to split, got %+v", sp)
	}
	if !strings.Contains(sp.Summary, "```md") || strings.Contains(sp.Details, "```md") {
		t.Fatalf("unexpected split boundary: summary=%q details=%q", sp.Summary, sp.Details)
	}

	// 3. Short reply (<=180 runes total and <=60 runes details) should NOT fold and must strip the marker.
	shortMsg := "结论：已完成。\n<!--MUSEDESK_DETAILS-->\n补充一句说明。"
	shortSplit := SplitMessageDetails(shortMsg)
	if shortSplit.HasDetails {
		t.Fatalf("expected short reply not to fold, got %+v", shortSplit)
	}
	if strings.Contains(shortSplit.Summary, DetailsMarker) || !strings.Contains(shortSplit.Summary, "补充一句说明") {
		t.Fatalf("expected marker stripped and text joined for short reply, got %q", shortSplit.Summary)
	}
}

func TestSplitMessageDetails_HiddenRiskDetectionMatchesFrontend(t *testing.T) {
	// Benign zero-error phrases and code blocks must NOT trigger false alarms.
	benign := strings.Join([]string{
		"构建已完成，无需操作。",
		"<!--MUSEDESK_DETAILS-->",
		"检查结果：0 errors, no errors, 0 阻断, 共0阻断, 0 个 P0, 共0个报错, 0 告警, 无风险, 未失败, 禁止删除。",
		"行内代码 `BLOCKED` `P0` `FAIL` 忽略。",
		"```go",
		"// BLOCKED P0 FAIL 报错 亏损",
		"const err = \"FAIL\"",
		"```",
		strings.Repeat("常规构建输出日志。", 12),
	}, "\n")
	if sp := SplitMessageDetails(benign); !sp.HasDetails || len(sp.HiddenRiskHits) != 0 {
		t.Fatalf("expected zero false-positive risk hits, got hasDetails=%v hits=%v", sp.HasDetails, sp.HiddenRiskHits)
	}

	// Regression: "P0 阻断" / "10 个报错" must not be erased by zero-count benign matcher (\b0 boundary).
	boundaryRisk := strings.Join([]string{
		"结论：巡检已结束，请确认后续动作。",
		"<!--MUSEDESK_DETAILS-->",
		"核查记录：存在 P0 阻断，发现 10 个报错。",
		strings.Repeat("详细堆栈与核查上下文。", 10),
	}, "\n")
	if sp := SplitMessageDetails(boundaryRisk); !reflect.DeepEqual(sp.HiddenRiskHits, []string{"P0", "阻断", "报错"}) {
		t.Fatalf("expected [P0 阻断 报错] for P0/10-count phrasing, got %v", sp.HiddenRiskHits)
	}

	// Real hidden risks not mentioned in summary trigger up to 3 badges; risks already in summary are deduplicated.
	risky := strings.Join([]string{
		"结论：存在 P0 问题，等待拍板。",
		"<!--MUSEDESK_DETAILS-->",
		"审查结论：BLOCKED，检测到明显亏损且线上接口报错并建议删除旧表。",
		strings.Repeat("详细堆栈与账本明细。", 10),
	}, "\n")
	sp := SplitMessageDetails(risky)
	want := []string{"BLOCKED", "亏损", "报错"}
	if !reflect.DeepEqual(sp.HiddenRiskHits, want) {
		t.Fatalf("expected hidden risk hits %v (excluding P0 already in summary, capped at 3), got %v", want, sp.HiddenRiskHits)
	}
}

func TestNormalizeWebURL(t *testing.T) {
	cases := map[string]string{
		"":                    "https://musedesk.cc",
		"   ":                 "https://musedesk.cc",
		"wss://musedesk.cc/":  "https://musedesk.cc",
		"ws://127.0.0.1:8080": "http://127.0.0.1:8080",
		"app.musedesk.cc/":    "https://app.musedesk.cc",
		"javascript:alert(1)": "https://musedesk.cc",
		"https://host.io///":  "https://host.io",
	}
	for in, want := range cases {
		if got := normalizeWebURL(in); got != want {
			t.Fatalf("normalizeWebURL(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestBridgeSummaryOutboundAttachmentsAndMoreCommand(t *testing.T) {
	dir := t.TempDir()
	imgPath := filepath.Join(dir, "chart.png")
	if err := os.WriteFile(imgPath, []byte("\x89PNG\r\n\x1a\nfake-png-content"), 0o644); err != nil {
		t.Fatal(err)
	}

	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "th_1", Type: "dm", Name: "架构师", AgentID: "ag_1", Engine: "claude"},
			{ID: "th_2", Type: "dm", Name: "产品经理", AgentID: "ag_2", Engine: "codex"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	bridge.SetWebURL("wss://app.musedesk.cc/")
	adapter := &fakeChannelAdapter{kind: KindWeixin}
	bridge.mu.Lock()
	bridge.adapters[KindWeixin] = adapter
	bridge.mu.Unlock()

	target := OutboundTarget{Channel: KindWeixin, ChatID: "wx_u1", ContextToken: "ctx_1"}
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: target.ChatID, Text: "请分析方案", ContextToken: target.ContextToken})

	longDetails := fmt.Sprintf("审查状态：BLOCKED，发现明显亏损风险。\n图表文件：[chart.png](file://%s)\n%s", imgPath, strings.Repeat("详细推理数据段。", 450))
	fullReply := "结论：建议暂缓上线，等待你拍板 A 或 B。\n<!--MUSEDESK_DETAILS-->\n" + longDetails

	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     "agent.event",
		ThreadID: "th_1",
		Body:     map[string]any{"kind": "message.delta", "delta": fullReply},
	})
	bridge.ObserveEnvelope(protocol.Envelope{
		Type:     "agent.event",
		ThreadID: "th_1",
		Body:     map[string]any{"kind": "turn.completed"},
	})

	waitForCondition(t, 2*time.Second, func() bool {
		adapter.mu.Lock()
		defer adapter.mu.Unlock()
		return len(adapter.texts) >= 1 && len(adapter.medias) >= 1
	})

	adapter.mu.Lock()
	summaryMsg := adapter.texts[0]
	mediaMsg := adapter.medias[0]
	adapter.mu.Unlock()

	if !strings.Contains(summaryMsg.text, "结论：建议暂缓上线") {
		t.Fatalf("expected summary text in outbound message, got %q", summaryMsg.text)
	}
	if strings.Contains(summaryMsg.text, "详细推理数据段") || strings.Contains(summaryMsg.text, DetailsMarker) {
		t.Fatalf("expected collapsed details and marker excluded from outbound summary, got %q", summaryMsg.text)
	}
	if !strings.Contains(summaryMsg.text, "⚠️ 详情含风险提示（BLOCKED · 风险 · 亏损）") {
		t.Fatalf("expected hidden risk warning in outbound summary, got %q", summaryMsg.text)
	}
	if !strings.Contains(summaryMsg.text, "回复 /more 或前往 https://app.musedesk.cc") {
		t.Fatalf("expected /more + normalized webURL footer, got %q", summaryMsg.text)
	}
	if evalChannelRealOrClean(mediaMsg.path) != evalChannelRealOrClean(imgPath) {
		t.Fatalf("expected file:// attachment inside collapsed details to still be sent, got %+v", mediaMsg)
	}

	// Verify /more returns the full collapsed details (chunked since > 3200 runes).
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: target.ChatID, Text: "/more", ContextToken: target.ContextToken})
	adapter.mu.Lock()
	var moreJoined strings.Builder
	moreCount := 0
	for _, m := range adapter.texts[1:] {
		if strings.HasPrefix(m.title, "完整详情") {
			moreJoined.WriteString(m.text)
			moreCount++
		}
	}
	adapter.mu.Unlock()
	if moreCount < 2 || moreJoined.String() != longDetails {
		t.Fatalf("expected /more to deliver full chunked details (%d chunks), got len=%d want len=%d", moreCount, len(moreJoined.String()), len(longDetails))
	}

	// Verify /help advertises /more.
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: target.ChatID, Text: "/help", ContextToken: target.ContextToken})
	adapter.mu.Lock()
	helpMsg := adapter.texts[len(adapter.texts)-1].text
	adapter.mu.Unlock()
	if !strings.Contains(helpMsg, "/more") {
		t.Fatalf("expected /help to list /more command, got %q", helpMsg)
	}

	// Verify /switch clears cached details for the chat so stale details don't leak across sessions.
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: target.ChatID, Text: "/switch 2", ContextToken: target.ContextToken})
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: target.ChatID, Text: "/more", ContextToken: target.ContextToken})
	adapter.mu.Lock()
	afterSwitchMore := adapter.texts[len(adapter.texts)-1].text
	adapter.mu.Unlock()
	if !strings.Contains(afterSwitchMore, "暂无可展开") {
		t.Fatalf("expected /more after /switch to report empty cache, got %q", afterSwitchMore)
	}

	// Verify NotifyScheduledResult also summarizes, extracts attachment from full text, and caches /more.
	beforeTexts := len(adapter.texts)
	beforeMedias := len(adapter.medias)
	bridge.NotifyScheduledResult("定时巡检", fullReply)
	waitForCondition(t, 2*time.Second, func() bool {
		adapter.mu.Lock()
		defer adapter.mu.Unlock()
		return len(adapter.texts) > beforeTexts && len(adapter.medias) > beforeMedias
	})
	adapter.mu.Lock()
	schedMsg := adapter.texts[len(adapter.texts)-1].text
	adapter.mu.Unlock()
	if !strings.Contains(schedMsg, "回复 /more 或前往 https://app.musedesk.cc") || strings.Contains(schedMsg, "详细推理数据段") {
		t.Fatalf("expected NotifyScheduledResult to send summarized text, got %q", schedMsg)
	}
}

func TestBridgeDetailsCacheBoundedAndRaceSafe(t *testing.T) {
	bridge := NewBridge(t.TempDir(), &fakeBackend{}, nil)
	detailsBody := strings.Repeat("高并发缓存淘汰验证正文。", 20)
	payload := "结论：完成。\n<!--MUSEDESK_DETAILS-->\n" + detailsBody

	var wg sync.WaitGroup
	for i := 0; i < 260; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			key := fmt.Sprintf("weixin:chat_%03d", idx)
			out := bridge.prepareOutboundText(key, payload)
			if !strings.Contains(out, "/more") {
				t.Errorf("expected summary footer for %s, got %q", key, out)
			}
		}(i)
	}
	wg.Wait()

	bridge.mu.Lock()
	cacheLen := len(bridge.cachedDetails)
	bridge.mu.Unlock()
	if cacheLen > maxCachedDetails {
		t.Fatalf("expected cachedDetails bounded to <= %d, got %d", maxCachedDetails, cacheLen)
	}
}

func TestSplitMessageDetails_AutoCollapseUnmarkedLongMessage(t *testing.T) {
	unmarked := strings.Join([]string{
		"结论：已完成线上排查，建议先回滚网关配置再发布补丁。",
		"",
		"### 详细排查证据",
		"- 核查日志发现 1 项 P0 阻断与上游连接超时风险，完整堆栈和指标采样超过一百字，应当默认折叠进详情区避免手机刷屏。",
		"- 补丁已验证通过并准备好回滚脚本，详见完整输出与压测数据。",
	}, "\n")
	got := SplitMessageDetails(unmarked)
	if !got.HasDetails {
		t.Fatalf("expected unmarked long reply to auto-collapse, got %+v", got)
	}
	if got.Summary != "结论：已完成线上排查，建议先回滚网关配置再发布补丁。" {
		t.Fatalf("unexpected auto-collapsed summary: %q", got.Summary)
	}
	if !strings.Contains(got.Details, "### 详细排查证据") {
		t.Fatalf("expected heading section in details, got %q", got.Details)
	}
	if len(got.HiddenRiskHits) == 0 || got.HiddenRiskHits[0] != "P0" {
		t.Fatalf("expected hidden risk hits starting with P0, got %+v", got.HiddenRiskHits)
	}

	shortUnmarked := "收到，马上处理。"
	if SplitMessageDetails(shortUnmarked).HasDetails {
		t.Fatalf("short unmarked message must not auto-collapse")
	}
}
