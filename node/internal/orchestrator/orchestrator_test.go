package orchestrator

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type fakeSession struct {
	id         string
	bootstrap  string
	reply      string
	events     chan protocol.AgentEvent
	onSend     func(string)
	answeredID string
}

func (f *fakeSession) NativeID() string { return f.id }
func (f *fakeSession) SendPrompt(_ context.Context, text string) error {
	if f.onSend != nil {
		f.onSend(text)
	}
	go func() {
		f.events <- protocol.AgentEvent{Kind: "turn.started", TurnID: "t1"}
		f.events <- protocol.AgentEvent{Kind: "message.delta", Delta: f.reply}
		f.events <- protocol.AgentEvent{Kind: "turn.completed", TurnID: "t1", Status: "completed"}
	}()
	return nil
}
func (f *fakeSession) AnswerPermission(_ context.Context, reqID string, _ bool) error {
	f.answeredID = reqID
	return nil
}
func (f *fakeSession) Interrupt(_ context.Context) error  { return nil }
func (f *fakeSession) Events() <-chan protocol.AgentEvent { return f.events }
func (f *fakeSession) Close() error                       { return nil }

type fakeDriver struct {
	id           protocol.EngineID
	reply        string
	lastBoot     string
	openCount    int
	mu           sync.Mutex
}

func (d *fakeDriver) ID() protocol.EngineID { return d.id }
func (d *fakeDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, Installed: true, LoggedIn: true}, nil
}
func (d *fakeDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: d.id, LoggedIn: true}, nil
}
func (d *fakeDriver) OpenSession(_ context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.openCount++
	d.lastBoot = opts.BootstrapCtx
	return &fakeSession{id: "s1", bootstrap: opts.BootstrapCtx, reply: d.reply, events: make(chan protocol.AgentEvent, 16)}, nil
}

func TestEngineSwitchSharesContextAndGroupMentionsRelay(t *testing.T) {
	dAgy := &fakeDriver{id: protocol.EngineAntigravity, reply: "前端改好了，@后端老张 接手接口。"}
	dCodex := &fakeDriver{id: protocol.EngineCodex, reply: "后端接口已完成。"}
	dClaude := &fakeDriver{id: protocol.EngineClaude, reply: "代码审查通过。"}

	var mu sync.Mutex
	var emitted []protocol.Envelope
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	orch := New("hst_1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
		protocol.EngineCodex:       dCodex,
		protocol.EngineClaude:      dClaude,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer orch.Close()

	// Create clean agents & group explicitly (new nodes start empty with zero mock records)
	a1 := orch.CreateAgent("前端小助手", "前端工程师", protocol.EngineAntigravity)
	a2 := orch.CreateAgent("后端老张", "后端工程师", protocol.EngineCodex)
	a3 := orch.CreateAgent("审查小王", "代码审查", protocol.EngineClaude)
	grp := orch.CreateGroup("开发协同群", []string{a1.ID, a2.ID, a3.ID}, a1.ID)
	if grp == nil {
		t.Fatal("expected group to be created")
	}

	// Group message without @ goes to lead (a1 -> antigravity), which @mentions 后端老张 (a2 -> codex)
	orch.HandleUserMessage(context.Background(), grp.ID, "一起加一个验证码功能")

	if dAgy.openCount != 1 || dCodex.openCount != 1 {
		t.Fatalf("expected group lead -> mentioned relay: agy=%d codex=%d", dAgy.openCount, dCodex.openCount)
	}
	if !strings.Contains(dCodex.lastBoot, "前端改好了") {
		t.Fatalf("expected codex bootstrap context to include prior agent reply, got: %q", dCodex.lastBoot)
	}

	// Switch a1 from antigravity to claude and send DM -> claude receives shared history
	dmID := "dm-" + a1.ID
	orch.HandleUserMessage(context.Background(), dmID, "先记一下：用 pnpm")
	if err := orch.SwitchAgentEngine(a1.ID, protocol.EngineClaude); err != nil {
		t.Fatal(err)
	}
	orch.HandleUserMessage(context.Background(), dmID, "刚才我说用什么包管理器？")
	if !strings.Contains(dClaude.lastBoot, "用 pnpm") {
		t.Fatalf("expected claude after switch to inherit DM history, got: %q", dClaude.lastBoot)
	}

	// Reopen orchestrator on the same dataDir to verify SQLite persistence
	_ = orch.Close()
	reopened := New("hst_1", dataDir, wsDir, nil, nil, nil)
	defer reopened.Close()
	if len(reopened.agents) != 3 || len(reopened.threads) != 4 {
		t.Fatalf("expected persisted 3 agents & 4 threads after restart, got %d agents & %d threads", len(reopened.agents), len(reopened.threads))
	}
}
