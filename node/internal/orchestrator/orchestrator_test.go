package orchestrator

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type fakeSession struct {
	id         string
	bootstrap  string
	reply      string
	replyFn    func(string) string
	events     chan protocol.AgentEvent
	onSend     func(string, []driver.PromptAttachment)
	answeredID string
}

func (f *fakeSession) NativeID() string { return f.id }
func (f *fakeSession) Alive() bool      { return true }
func (f *fakeSession) SendPrompt(_ context.Context, text string, attachments ...driver.PromptAttachment) error {
	if f.onSend != nil {
		f.onSend(text, attachments)
	}
	out := f.reply
	if f.replyFn != nil {
		out = f.replyFn(text)
	}
	go func() {
		f.events <- protocol.AgentEvent{Kind: "turn.started", TurnID: "t1"}
		f.events <- protocol.AgentEvent{Kind: "message.delta", Delta: out}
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
	id              protocol.EngineID
	reply           string
	replyFn         func(string) string
	lastBoot        string
	lastSystem      string
	lastResume      string
	lastPrompt      string
	lastAttachments []driver.PromptAttachment
	openCount       int
	sendCount       int
	mu              sync.Mutex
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
	d.lastSystem = opts.SystemAppend
	d.lastResume = opts.ResumeID
	nid := "s1"
	if opts.ResumeID != "" {
		nid = opts.ResumeID
	}
	return &fakeSession{
		id:        nid,
		bootstrap: opts.BootstrapCtx,
		reply:     d.reply,
		replyFn:   d.replyFn,
		events:    make(chan protocol.AgentEvent, 16),
		onSend: func(txt string, atts []driver.PromptAttachment) {
			d.mu.Lock()
			d.sendCount++
			d.lastPrompt = txt
			d.lastAttachments = atts
			d.mu.Unlock()
		},
	}, nil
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

	a1 := orch.CreateAgent("前端小助手", "前端工程师", protocol.EngineAntigravity)
	a2 := orch.CreateAgent("后端老张", "后端工程师", protocol.EngineCodex)
	a3 := orch.CreateAgent("审查小王", "代码审查", protocol.EngineClaude)
	grp := orch.CreateGroup("开发协同群", []string{a1.ID, a2.ID, a3.ID}, a1.ID)
	if grp == nil {
		t.Fatal("expected group to be created")
	}

	orch.HandleUserMessage(context.Background(), grp.ID, "一起加一个验证码功能")

	if dAgy.openCount != 1 || dCodex.openCount != 1 {
		t.Fatalf("expected group lead -> mentioned relay: agy=%d codex=%d", dAgy.openCount, dCodex.openCount)
	}
	if !strings.Contains(dCodex.lastBoot, "前端改好了") {
		t.Fatalf("expected codex bootstrap context to include prior agent reply, got: %q", dCodex.lastBoot)
	}

	dmID := "dm-" + a1.ID
	orch.HandleUserMessage(context.Background(), dmID, "先记一下：用 pnpm")
	if err := orch.SwitchAgentEngine(a1.ID, protocol.EngineClaude); err != nil {
		t.Fatal(err)
	}
	orch.HandleUserMessage(context.Background(), dmID, "刚才我说用什么包管理器？")
	if !strings.Contains(dClaude.lastBoot, "用 pnpm") {
		t.Fatalf("expected claude after switch to inherit DM history, got: %q", dClaude.lastBoot)
	}

	_ = orch.Close()
	reopened := New("hst_1", dataDir, wsDir, nil, nil, nil)
	defer reopened.Close()
	if len(reopened.agents) != 3 || len(reopened.threads) != 4 {
		t.Fatalf("expected persisted 3 agents & 4 threads after restart, got %d agents & %d threads", len(reopened.agents), len(reopened.threads))
	}
}

func TestArchiveAdoptNativeResumeAndCrossEngineSharedDocs(t *testing.T) {
	home := t.TempDir()
	dataDir := t.TempDir()
	projDir := filepath.Join(home, "Documents", "leappulse")
	_ = os.MkdirAll(projDir, 0o755)
	_ = os.WriteFile(filepath.Join(projDir, "CLAUDE.md"), []byte("# LeapPulse Spec\nUse Go + React 19 strictly.\n"), 0o644)

	ccDir := filepath.Join(home, ".claude", "projects", "-leappulse")
	_ = os.MkdirAll(ccDir, 0o755)
	ccFile := filepath.Join(ccDir, "cc-native-777.jsonl")
	ccContent := strings.Join([]string{
		`{"type":"custom-title","customTitle":"LeapPulse SSO 改造","sessionId":"cc-native-777"}`,
		`{"type":"user","cwd":"` + projDir + `","gitBranch":"feat/sso","sessionId":"cc-native-777","timestamp":"2026-12-22T09:00:00Z","message":{"role":"user","content":"先设计 Google SSO 回调流程"}}`,
		`{"type":"assistant","cwd":"` + projDir + `","gitBranch":"feat/sso","sessionId":"cc-native-777","timestamp":"2026-12-22T09:01:00Z","message":{"role":"assistant","content":[{"type":"text","text":"已完成 OAuth state 校验设计。"}]}}`,
	}, "\n") + "\n"
	_ = os.WriteFile(ccFile, []byte(ccContent), 0o600)

	dClaude := &fakeDriver{id: protocol.EngineClaude, reply: "Claude 原会话已续接。"}
	dCodex := &fakeDriver{id: protocol.EngineCodex, reply: "Codex 已跨引擎接力完成。"}

	orch := New("hst_1", dataDir, projDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: dClaude,
		protocol.EngineCodex:  dCodex,
	}, nil, nil)
	defer orch.Close()

	h := harvester.New(harvester.Config{HomeDir: home, DataDir: dataDir}, orch.Store())
	orch.SetHarvester(h)
	stats := orch.RunHarvest(context.Background())
	if stats.SessionCount != 1 || stats.DocCount < 1 {
		t.Fatalf("expected 1 session and >=1 doc, got %+v", stats)
	}

	// Pin the CLAUDE.md shared doc
	docs, _ := orch.Store().ListSharedDocs("all", "")
	if len(docs) == 0 {
		t.Fatal("expected discovered CLAUDE.md doc")
	}
	_ = orch.Store().SetSharedDocPinned(docs[0].ID, true)

	// 1. Adopt natively with Claude -> verify ResumeID passed to ClaudeDriver
	sessions, _ := orch.Store().ListImportedSessions("all", "all", "", 10)
	thread, agent, err := orch.AdoptSession(sessions[0].ID, protocol.EngineClaude, "native")
	if err != nil {
		t.Fatalf("adopt native failed: %v", err)
	}
	orch.HandleUserMessage(context.Background(), thread.ID, "继续实现回调接口")
	if dClaude.lastResume != "cc-native-777" {
		t.Fatalf("expected Claude native resume ID cc-native-777, got %q", dClaude.lastResume)
	}

	// 2. Switch engine to Codex -> verify L0 pinned shared doc + L2 imported history are injected!
	if err := orch.SwitchAgentEngine(agent.ID, protocol.EngineCodex); err != nil {
		t.Fatal(err)
	}
	orch.HandleUserMessage(context.Background(), thread.ID, "帮我补单测")
	if !strings.Contains(dCodex.lastBoot, "Use Go + React 19 strictly") {
		t.Fatalf("expected Codex L0 bootstrap to contain pinned shared doc, got: %q", dCodex.lastBoot)
	}
	if !strings.Contains(dCodex.lastBoot, "OAuth state 校验设计") {
		t.Fatalf("expected Codex L2 bootstrap to contain imported Claude history, got: %q", dCodex.lastBoot)
	}
}

func TestRoundTripEngineWatermarkAttachmentsAndSmartSkills(t *testing.T) {
	home := t.TempDir()
	dataDir := filepath.Join(home, ".musedesk", "data")

	// Install a global skill in ~/.agents/skills
	skillDir := filepath.Join(home, ".agents", "skills", "clean-api-audit")
	_ = os.MkdirAll(skillDir, 0o755)
	_ = os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte("---\nname: clean-api-audit\ndescription: Audit REST endpoints for auth and validation gaps\n---\n\n# Audit Checklist\n"), 0o644)
	hub := &skillhub.Hub{HomeDir: home}

	dClaude := &fakeDriver{id: protocol.EngineClaude, reply: "Claude 收到并记录了接口规范。"}
	dCodex := &fakeDriver{id: protocol.EngineCodex, reply: "Codex 已补齐 RateLimit 中间件。"}

	orch := New("hst_1", dataDir, "", map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: dClaude,
		protocol.EngineCodex:  dCodex,
	}, hub, nil)
	defer orch.Close()

	// Create general-workspace agent (no project bound) with explicit bound skill so P0-2 lazy catalog expands it.
	a := orch.CreateAgentWithProfile("通用搭档", "全栈助手", protocol.EngineClaude, GeneralWorkspaceKey, &protocol.AgentProfile{
		BoundSkills: []string{"clean-api-audit"},
	})
	if !storage.IsPseudoWorkspace("", a.WorkspacePath) {
		t.Fatalf("expected general workspace path, got %q", a.WorkspacePath)
	}
	dmID := "dm-" + a.ID

	// Turn 1: Claude
	orch.HandleUserMessage(context.Background(), dmID, "先定一个 REST API 认证规范")
	if !strings.Contains(dClaude.lastSystem, "clean-api-audit") {
		t.Fatalf("expected Smart Skill catalog in Claude system prompt, got: %q", dClaude.lastSystem)
	}

	// Turn 2: Switch to Codex with a pasted screenshot
	if err := orch.SwitchAgentEngine(a.ID, protocol.EngineCodex); err != nil {
		t.Fatal(err)
	}
	fakePNG := base64.StdEncoding.EncodeToString([]byte("\x89PNG\r\n\x1a\nfake-image-payload"))
	orch.HandleUserMessageWithOptions(context.Background(), dmID, "按这张截图加限流中间件", SendOptions{
		Attachments: []IncomingAttachment{{Name: "ui.png", MimeType: "image/png", DataBase64: fakePNG}},
	})
	if len(dCodex.lastAttachments) != 1 || !strings.HasSuffix(dCodex.lastAttachments[0].Path, "ui.png") {
		t.Fatalf("expected persisted attachment passed to Codex, got %+v", dCodex.lastAttachments)
	}
	if _, err := os.Stat(dCodex.lastAttachments[0].Path); err != nil {
		t.Fatalf("expected attachment saved on disk: %v", err)
	}

	// Turn 3: Switch BACK to Claude -> Claude resumes native session AND receives Codex's delta sync!
	if err := orch.SwitchAgentEngine(a.ID, protocol.EngineClaude); err != nil {
		t.Fatal(err)
	}
	orch.HandleUserMessage(context.Background(), dmID, "审查一下刚才 Codex 写的内容")
	if !strings.Contains(dClaude.lastPrompt, "<musedesk_sync_delta>") || !strings.Contains(dClaude.lastPrompt, "RateLimit 中间件") {
		t.Fatalf("expected Claude round-trip resume to receive incremental delta from Codex, got: %q", dClaude.lastPrompt)
	}

	// Turn 4: Stay on Claude -> watermark caught up, ZERO redundant delta!
	orch.HandleUserMessage(context.Background(), dmID, "没问题就准备发布")
	if strings.Contains(dClaude.lastPrompt, "<musedesk_sync_delta>") {
		t.Fatalf("expected zero redundant delta on consecutive same-engine turn, got: %q", dClaude.lastPrompt)
	}
}

func TestOutgoingAIImageAttachmentAndReadRPC(t *testing.T) {
	home := t.TempDir()
	dataDir := filepath.Join(home, ".musedesk", "data")
	genDir := filepath.Join(home, ".musedesk", "general")
	if err := os.MkdirAll(genDir, 0o755); err != nil {
		t.Fatal(err)
	}
	genImg := filepath.Join(genDir, "mockup.png")
	pngBytes := []byte("\x89PNG\r\n\x1a\nfake-generated-mockup")
	if err := os.WriteFile(genImg, pngBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	var emitted []protocol.Envelope
	var mu sync.Mutex
	dAgy := &fakeDriver{
		id:    protocol.EngineAntigravity,
		reply: "这是三版设计初稿：[mockup.png](file://" + genImg + ")",
	}
	orch := New("hst_img", dataDir, "", map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer orch.Close()

	a := orch.CreateAgent("设计师", "UI", protocol.EngineAntigravity, GeneralWorkspaceKey)
	dmID := "dm-" + a.ID
	orch.HandleUserMessage(context.Background(), dmID, "画一张对比图")

	// Verify live attachment.added event carried inline previewUrl
	var attID string
	mu.Lock()
	for _, env := range emitted {
		if env.Type == "agent.event" && env.Body["kind"] == "attachment.added" {
			raw, _ := json.Marshal(env.Body["attachments"])
			var atts []protocol.Attachment
			_ = json.Unmarshal(raw, &atts)
			if len(atts) == 1 && strings.HasPrefix(atts[0].PreviewURL, "data:image/png;base64,") {
				attID = atts[0].ID
			}
		}
	}
	mu.Unlock()
	if attID == "" {
		t.Fatalf("expected live attachment.added event with previewUrl")
	}

	// Verify stored message persisted metadata without bloating PreviewURL
	th := orch.getThread(dmID)
	lastMsg := th.Messages[len(th.Messages)-1]
	if len(lastMsg.Attachments) != 1 || lastMsg.Attachments[0].ID != attID || lastMsg.Attachments[0].PreviewURL != "" {
		t.Fatalf("unexpected persisted attachments: %+v", lastMsg.Attachments)
	}

	// Verify attachment.read RPC returns dataUrl for valid ID and rejects traversal
	orch.handleAttachmentRead(attID)
	orch.handleAttachmentRead("../etc/passwd")
	var readOK, rejectedBad bool
	mu.Lock()
	for _, env := range emitted {
		if env.Type == "attachment.read.result" {
			if env.Body["attachmentId"] == attID && env.Body["ok"] == true {
				if du, _ := env.Body["dataUrl"].(string); strings.HasPrefix(du, "data:image/png;base64,") {
					readOK = true
				}
			}
			if env.Body["attachmentId"] == "../etc/passwd" && env.Body["ok"] == false {
				rejectedBad = true
			}
		}
	}
	mu.Unlock()
	if !readOK || !rejectedBad {
		t.Fatalf("expected attachment.read RPC to succeed for %s (got %v) and reject traversal (got %v)", attID, readOK, rejectedBad)
	}
}

func TestUpdateClearInterruptAndDeleteLifecycle(t *testing.T) {
	home := t.TempDir()
	dataDir := filepath.Join(home, ".musedesk", "data")
	dAgy := &fakeDriver{id: protocol.EngineAntigravity, reply: "收到并完成。"}
	orch := New("hst_life", dataDir, "", map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
	}, nil, nil)
	defer orch.Close()

	a1 := orch.CreateAgent("测试员A", "QA", protocol.EngineAntigravity, GeneralWorkspaceKey)
	a2 := orch.CreateAgent("开发B", "后端", protocol.EngineAntigravity, GeneralWorkspaceKey)
	dm1 := "dm-" + a1.ID

	// 1. Update Agent profile
	if err := orch.UpdateAgentProfile(a1.ID, "高级测试A", "测试架构师", nil, false); err != nil {
		t.Fatal(err)
	}
	if orch.agents[a1.ID].Name != "高级测试A" || orch.agents[a1.ID].Role != "测试架构师" {
		t.Fatalf("profile not updated: %+v", orch.agents[a1.ID])
	}

	// 2. Chat + ClearThread resets history
	orch.HandleUserMessage(context.Background(), dm1, "你好")
	if len(orch.getThread(dm1).Messages) < 2 {
		t.Fatalf("expected messages before clear")
	}
	if err := orch.ClearThread(context.Background(), dm1); err != nil {
		t.Fatal(err)
	}
	if len(orch.getThread(dm1).Messages) != 1 || orch.getThread(dm1).Messages[0].From != "system" {
		t.Fatalf("expected cleared thread with 1 system message, got %+v", orch.getThread(dm1).Messages)
	}

	// 3. InterruptThread is safe and resets status
	orch.InterruptThread(context.Background(), dm1)

	// 4. Create group, delete agent a1 -> removed from group; delete group -> removed
	g := orch.CreateGroup("冲刺群", []string{a1.ID, a2.ID}, a1.ID)
	if err := orch.DeleteAgent(context.Background(), a1.ID); err != nil {
		t.Fatal(err)
	}
	if orch.agents[a1.ID] != nil || orch.getThread(dm1) != nil {
		t.Fatalf("expected agent a1 and dm1 deleted")
	}
	if len(orch.getThread(g.ID).Members) != 1 || orch.getThread(g.ID).LeadAgentID != a2.ID {
		t.Fatalf("expected group lead reassigned to a2, got %+v", orch.getThread(g.ID))
	}
	if err := orch.DeleteGroup(context.Background(), g.ID); err != nil {
		t.Fatal(err)
	}
	if orch.getThread(g.ID) != nil {
		t.Fatalf("expected group deleted")
	}
}

func TestGroupRelayExceedsSixHopsAndStopsOnProjectCompleted(t *testing.T) {
	// With MUSEDESK_MAX_GROUP_RELAY_HOPS=0, checkpoint pausing is explicitly disabled
	// so multi-agent chains run unlimited until <PROJECT_COMPLETED>.
	t.Setenv("MUSEDESK_MAX_GROUP_RELAY_HOPS", "0")
	var turnsA, turnsB int
	var mu sync.Mutex
	var emitted []protocol.Envelope

	dAgy := &fakeDriver{
		id: protocol.EngineAntigravity,
		replyFn: func(string) string {
			mu.Lock()
			turnsA++
			n := turnsA
			mu.Unlock()
			if n >= 5 {
				// Emit completion marker alongside a mention to prove completion halts relay.
				return "全部任务已完成，不再继续派单（@开发B） <PROJECT_COMPLETED>"
			}
			// Mention inside backticked completion doc should NOT halt prematurely.
			return "阶段推进完成（未达成 `<PROJECT_COMPLETED>`），移交 @开发B 继续。"
		},
	}
	dCodex := &fakeDriver{
		id: protocol.EngineCodex,
		replyFn: func(string) string {
			mu.Lock()
			turnsB++
			mu.Unlock()
			return "已处理本步，交回 @负责人A 推进下一阶段。"
		},
	}

	orch := New("hst_relay", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
		protocol.EngineCodex:       dCodex,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer orch.Close()

	a1 := orch.CreateAgent("负责人A", "Tech Lead", protocol.EngineAntigravity)
	a2 := orch.CreateAgent("开发B", "工程师", protocol.EngineCodex)
	grp := orch.CreateGroup("长流程协作群", []string{a1.ID, a2.ID}, a1.ID)

	orch.HandleUserMessage(context.Background(), grp.ID, "开始全流程执行")

	// 5 turns by A + 4 turns by B = 9 turns (8 hops > old 6-hop cap).
	if turnsA != 5 || turnsB != 4 {
		t.Fatalf("expected 5 turns for A and 4 turns for B (8 relay hops), got A=%d B=%d", turnsA, turnsB)
	}
	for _, env := range emitted {
		if env.Body != nil && env.Body["code"] == "relay_limit_reached" {
			t.Fatalf("unexpected relay_limit_reached error with unlimited default: %+v", env)
		}
	}
}

func TestGroupRelayRespectsExplicitEnvCapAndSkipsFencedMentions(t *testing.T) {
	t.Setenv("MUSEDESK_MAX_GROUP_RELAY_HOPS", "3")
	var mu sync.Mutex
	var order []string
	var sawLimit bool

	dAgy := &fakeDriver{
		id: protocol.EngineAntigravity,
		replyFn: func(string) string {
			mu.Lock()
			order = append(order, "A")
			mu.Unlock()
			// Mention C inside a fenced code block (must be ignored), then mention B.
			return "```json\n{\"ignored\": \"@审查C\"}\n```\n移交 @开发B 处理。"
		},
	}
	dCodex := &fakeDriver{
		id: protocol.EngineCodex,
		replyFn: func(string) string {
			mu.Lock()
			order = append(order, "B")
			mu.Unlock()
			return "交回 @负责人A 继续。"
		},
	}
	dClaude := &fakeDriver{
		id: protocol.EngineClaude,
		replyFn: func(string) string {
			mu.Lock()
			order = append(order, "C")
			mu.Unlock()
			return "不应被代码块内提及触发。"
		},
	}

	orch := New("hst_cap", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
		protocol.EngineCodex:       dCodex,
		protocol.EngineClaude:      dClaude,
	}, nil, func(env protocol.Envelope) {
		if env.Body != nil && env.Body["code"] == "relay_limit_reached" {
			mu.Lock()
			sawLimit = true
			mu.Unlock()
		}
	})
	defer orch.Close()

	a1 := orch.CreateAgent("负责人A", "Tech Lead", protocol.EngineAntigravity)
	a2 := orch.CreateAgent("开发B", "工程师", protocol.EngineCodex)
	a3 := orch.CreateAgent("审查C", "代码审查", protocol.EngineClaude)
	grp := orch.CreateGroup("限流测试群", []string{a3.ID, a1.ID, a2.ID}, a1.ID)

	orch.HandleUserMessage(context.Background(), grp.ID, "测试环境变量上限")

	if !sawLimit {
		t.Fatalf("expected relay_limit_reached when MUSEDESK_MAX_GROUP_RELAY_HOPS=3")
	}
	if len(order) != 3 || order[0] != "A" || order[1] != "B" || order[2] != "A" {
		t.Fatalf("expected exact sequence [A B A] with fenced @审查C ignored, got %v", order)
	}
}

func TestAgentProfilePersistenceAndContextInjection(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	wsDir2 := t.TempDir()
	dAgy := &fakeDriver{id: protocol.EngineAntigravity, reply: "收到。"}
	dCodex := &fakeDriver{id: protocol.EngineCodex, reply: "已接力。"}

	orch := New("hst_prof", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
		protocol.EngineCodex:       dCodex,
	}, nil, nil)

	// 1. Legacy agent without profile must NOT inject <agent_profile>
	legacy := orch.CreateAgent("老前端", "前端工程师", protocol.EngineAntigravity, wsDir)
	if got := BuildAgentProfileBlock(legacy); got != "" {
		t.Fatalf("expected empty profile block for legacy agent, got %q", got)
	}
	legacyBoot := orch.BuildAntiAmnesiaContext("dm-"+legacy.ID, legacy.ID)
	if strings.Contains(legacyBoot, "<agent_profile>") {
		t.Fatalf("legacy agent bootstrap must not include <agent_profile>, got:\n%s", legacyBoot)
	}

	// 2. Agent with only examplePrompts must NOT inject <agent_profile>
	promptOnly := orch.CreateAgentWithProfile("仅示例", "自定义", protocol.EngineAntigravity, wsDir, &protocol.AgentProfile{
		ExamplePrompts: []string{"帮我写日报"},
	})
	if got := BuildAgentProfileBlock(promptOnly); got != "" {
		t.Fatalf("expected empty runtime block when only examplePrompts set, got %q", got)
	}

	// 3. Agent with full profile
	a := orch.CreateAgentWithProfile("日常总管", "日常总管", protocol.EngineAntigravity, wsDir, &protocol.AgentProfile{
		Summary:        "帮你拆分待办、整理会议纪要、梳理日报周报。",
		Strengths:      []string{"任务拆解", "任务拆解", "会议纪要"},
		ExamplePrompts: []string{"整理今日日报"},
		BoundSkills:    []string{"oil-tone", "dbs-plain-writing"},
	})
	dmID := "dm-" + a.ID

	// Verify BuildAgentProfileBlock, BuildAntiAmnesiaContext, and buildAgentIdentityHeader
	block := BuildAgentProfileBlock(a)
	for _, want := range []string{
		"<agent_profile>",
		"Summary: 帮你拆分待办、整理会议纪要、梳理日报周报。",
		"Strengths: 任务拆解, 会议纪要",
		"Preferred Skills: oil-tone, dbs-plain-writing",
		"</agent_profile>",
	} {
		if !strings.Contains(block, want) {
			t.Fatalf("BuildAgentProfileBlock missing %q:\n%s", want, block)
		}
	}
	if strings.Contains(block, "整理今日日报") {
		t.Fatalf("BuildAgentProfileBlock must NOT inject examplePrompts:\n%s", block)
	}
	boot := orch.BuildAntiAmnesiaContext(dmID, a.ID)
	if strings.Count(boot, "<agent_profile>") != 1 {
		t.Fatalf("expected exactly one <agent_profile> in bootstrap, got %d:\n%s", strings.Count(boot, "<agent_profile>"), boot)
	}
	idHdr := orch.buildAgentIdentityHeader(dmID, a.ID)
	if !strings.Contains(idHdr, "<agent_profile>") {
		t.Fatalf("expected <agent_profile> in buildAgentIdentityHeader, got:\n%s", idHdr)
	}

	// 4. Switching engine, permission, workspace, and renaming WITHOUT profile key must preserve profile
	if err := orch.SwitchAgentEngine(a.ID, protocol.EngineCodex); err != nil {
		t.Fatal(err)
	}
	if err := orch.SetAgentPermission(a.ID, protocol.PermissionAsk); err != nil {
		t.Fatal(err)
	}
	if err := orch.SetAgentWorkspace(a.ID, wsDir2); err != nil {
		t.Fatal(err)
	}
	if err := orch.UpdateAgentProfile(a.ID, "总管Pro", "", nil, false); err != nil {
		t.Fatal(err)
	}
	if a.Profile == nil || a.Profile.Summary != "帮你拆分待办、整理会议纪要、梳理日报周报。" || len(a.Profile.BoundSkills) != 2 {
		t.Fatalf("profile lost after engine/permission/workspace/name updates: %+v", a.Profile)
	}

	// Verify persistence across orchestrator restart
	_ = orch.Close()
	orch2 := New("hst_prof", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: dAgy,
		protocol.EngineCodex:       dCodex,
	}, nil, nil)
	defer orch2.Close()

	reloaded := orch2.agents[a.ID]
	if reloaded == nil || reloaded.Profile == nil || reloaded.Profile.Summary != "帮你拆分待办、整理会议纪要、梳理日报周报。" {
		t.Fatalf("expected profile restored after restart, got %+v", reloaded)
	}

	// 5. Update ONLY profile (empty name & role), then explicitly clear profile via WS envelope
	if err := orch2.UpdateAgentProfile(a.ID, "", "", &protocol.AgentProfile{
		Summary:   "更新后的简介",
		Strengths: []string{"周报"},
	}, true); err != nil {
		t.Fatal(err)
	}
	if orch2.agents[a.ID].Profile == nil || orch2.agents[a.ID].Profile.Summary != "更新后的简介" {
		t.Fatalf("expected profile-only update to succeed, got %+v", orch2.agents[a.ID].Profile)
	}

	clearRaw, _ := json.Marshal(protocol.Envelope{
		V:    1,
		ID:   "upd_clear",
		Type: "agent.update",
		Body: map[string]any{
			"agentId": a.ID,
			"name":    "总管Pro",
			"role":    "日常总管",
			"profile": nil,
		},
	})
	orch2.HandleIncoming(context.Background(), clearRaw)
	if orch2.agents[a.ID].Profile != nil {
		t.Fatalf("expected explicit null profile to clear profile, got %+v", orch2.agents[a.ID].Profile)
	}
}
