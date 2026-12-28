package orchestrator

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestDetectQuotaErrorAndParseDuration(t *testing.T) {
	cases := []struct {
		text     string
		wantHit  bool
		wantDur  time.Duration
	}{
		{"⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 34m46s.", true, 34*time.Minute + 46*time.Second},
		{"HTTP 429 Too Many Requests: quota exceeded", true, DefaultQuotaCooldown},
		{"RESOURCE_EXHAUSTED: try again in 1h15m", true, 75 * time.Minute},
		{"normal error: file not found", false, 0},
	}
	for _, tc := range cases {
		hit, dur := DetectQuotaError(tc.text)
		if hit != tc.wantHit {
			t.Fatalf("DetectQuotaError(%q): hit=%v, want %v", tc.text, hit, tc.wantHit)
		}
		if hit && dur != tc.wantDur {
			t.Fatalf("DetectQuotaError(%q): dur=%v, want %v", tc.text, dur, tc.wantDur)
		}
	}
}

func TestQuotaCircuitBreakerBlocksSiblingAgentsSamePool(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	var envelopes []protocol.Envelope
	dAgy := &scriptedDriver{
		id: protocol.EngineAntigravity,
		turnScript: func(openIdx, turn int, _ string) []protocol.AgentEvent {
			return []protocol.AgentEvent{
				{Kind: "turn.started", TurnID: "t_quota_1", Engine: protocol.EngineAntigravity},
				{Kind: "message.delta", Delta: "⚠ Individual quota reached. Resets in 34m46s."},
				{Kind: "turn.completed", TurnID: "t_quota_1", Engine: protocol.EngineAntigravity, Status: "completed"},
			}
		},
	}

	orch := New("hst_qb", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		envelopes = append(envelopes, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	a1 := orch.CreateAgent("开发A", "全栈", protocol.EngineAntigravity, wsDir)
	a2 := orch.CreateAgent("审查B", "审查", protocol.EngineAntigravity, wsDir)

	// 1. Agent A hits Individual quota reached -> trips Antigravity default pool breaker.
	orch.HandleUserMessage(context.Background(), "dm-"+a1.ID, "请开始处理任务")
	if dAgy.openCount != 1 {
		t.Fatalf("expected 1 driver open for agent A, got %d", dAgy.openCount)
	}
	st, cooling := orch.checkEngineQuotaCooldown(protocol.EngineAntigravity, DefaultAccountID)
	if !cooling || st.Status != "cooling_down" {
		t.Fatalf("expected Antigravity pool to be cooling_down, got cooling=%v st=%+v", cooling, st)
	}

	// 2. Sibling Agent B on the same pool must be intercepted BEFORE opening a session or calling driver.
	orch.HandleUserMessage(context.Background(), "dm-"+a2.ID, "请审查刚才的代码")
	if dAgy.openCount != 1 {
		t.Fatalf("expected sibling agent B to be blocked by quota breaker (openCount stays 1), got %d", dAgy.openCount)
	}

	thB := orch.getThread("dm-" + a2.ID)
	foundHumanNotice := false
	for _, m := range thB.Messages {
		if m.From == "system" && strings.Contains(m.Text, "冷却熔断") {
			foundHumanNotice = true
			break
		}
	}
	if !foundHumanNotice {
		t.Fatalf("expected clear human-readable cooldown notice in thread B, got messages: %+v", thB.Messages)
	}

	mu.Lock()
	var sawCooldownBroadcast, sawCircuitOpenErr bool
	for _, env := range envelopes {
		if env.Type == "engine.quota.cooldown" {
			sawCooldownBroadcast = true
		}
		if env.Type == "agent.event" && env.Body["code"] == "quota_circuit_open" {
			sawCircuitOpenErr = true
		}
	}
	mu.Unlock()
	if !sawCooldownBroadcast || !sawCircuitOpenErr {
		t.Fatalf("expected cooldown broadcast (%v) and quota_circuit_open error (%v)", sawCooldownBroadcast, sawCircuitOpenErr)
	}
}

func TestQuotaCircuitBreakerIgnoresNormalProseAndToolReplies(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	okTrue := true
	callNum := 0
	dAgy := &scriptedDriver{
		id: protocol.EngineAntigravity,
		turnScript: func(_, _ int, _ string) []protocol.AgentEvent {
			callNum++
			switch callNum {
			case 1:
				// Normal code-review prose discussing Individual quota reached / 429 must NOT trip breaker.
				return []protocol.AgentEvent{
					{Kind: "turn.started", TurnID: "t_norm_1", Engine: protocol.EngineAntigravity},
					{Kind: "message.delta", Delta: "已核查 quota_breaker.go：捕获 Individual quota reached / quota exceeded / HTTP 429 时置 cooling_down。"},
					{Kind: "turn.completed", TurnID: "t_norm_1", Engine: protocol.EngineAntigravity, Status: "completed"},
				}
			case 2:
				// Tool-assisted turn quoting the exact Antigravity warning string must NOT trip breaker.
				return []protocol.AgentEvent{
					{Kind: "turn.started", TurnID: "t_norm_2", Engine: protocol.EngineAntigravity},
					{Kind: "tool.started", CallID: "c1", Name: "read_file", Summary: "read quota_breaker.go"},
					{Kind: "tool.completed", CallID: "c1", Name: "read_file", OK: &okTrue, Summary: "read quota_breaker.go"},
					{Kind: "message.delta", Delta: "⚠ Individual quota reached. Resets in 34m46s."},
					{Kind: "turn.completed", TurnID: "t_norm_2", Engine: protocol.EngineAntigravity, Status: "completed"},
				}
			default:
				// Explicit failed turn / error event MUST trip breaker.
				return []protocol.AgentEvent{
					{Kind: "turn.started", TurnID: "t_fail_3", Engine: protocol.EngineAntigravity},
					{Kind: "error", Code: "agy_prompt_error", Message: "HTTP 429 Too Many Requests: quota exceeded"},
					{Kind: "turn.completed", TurnID: "t_fail_3", Engine: protocol.EngineAntigravity, Status: "failed"},
				}
			}
		},
	}

	orch := New("hst_qb_fp", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	a1 := orch.CreateAgent("开发A", "全栈", protocol.EngineAntigravity, wsDir)
	a2 := orch.CreateAgent("审查B", "审查", protocol.EngineAntigravity, wsDir)

	orch.HandleUserMessage(context.Background(), "dm-"+a1.ID, "请审查限额熔断器代码")
	if _, cooling := orch.checkEngineQuotaCooldown(protocol.EngineAntigravity, DefaultAccountID); cooling {
		t.Fatalf("normal prose mentioning quota exceeded / 429 falsely tripped breaker")
	}

	orch.HandleUserMessage(context.Background(), "dm-"+a2.ID, "请读文件核对错误文案")
	if _, cooling := orch.checkEngineQuotaCooldown(protocol.EngineAntigravity, DefaultAccountID); cooling {
		t.Fatalf("tool-assisted completed turn falsely tripped breaker")
	}

	// Third turn emits an actual error event -> must trip breaker.
	orch.HandleUserMessage(context.Background(), "dm-"+a1.ID, "继续执行")
	if _, cooling := orch.checkEngineQuotaCooldown(protocol.EngineAntigravity, DefaultAccountID); !cooling {
		t.Fatalf("expected real 429 error event to trip breaker")
	}
}
