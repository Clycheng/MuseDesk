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
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/upgrade"
)

func sendIncomingEnv(o *Orchestrator, env protocol.Envelope) {
	if env.V == 0 {
		env.V = 1
	}
	raw, _ := json.Marshal(env)
	o.HandleIncoming(context.Background(), raw)
}

func TestCreateAgentWithOptionsCustomGreeting(t *testing.T) {
	home := t.TempDir()
	ws := filepath.Join(home, "workspace")
	_ = os.MkdirAll(ws, 0o755)
	hub := &skillhub.Hub{HomeDir: home}
	_ = hub.EnsureOfficialSkills()

	var emitted []protocol.Envelope
	var mu sync.Mutex
	o := New("host_greet", filepath.Join(home, "data"), ws, nil, hub, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer func() { _ = o.Close() }()

	// 1. Custom greeting persisted as first DM message.
	a1 := o.CreateAgentWithOptions(CreateAgentOptions{
		Name:     "陈默",
		Role:     "合同与方案审校",
		Engine:   protocol.EngineClaude,
		Greeting: "你好，我是陈默，直接把合同发我。",
		Profile: &protocol.AgentProfile{
			PresetID: "preset-chenmo",
			Summary:  "排查合同条款风险",
		},
	})
	if a1 == nil || a1.Profile == nil || a1.Profile.PresetID != "preset-chenmo" {
		t.Fatalf("expected presetId preserved, got %+v", a1)
	}
	th1 := o.getThread("dm-" + a1.ID)
	if th1 == nil || len(th1.Messages) != 1 || th1.Messages[0].Text != "你好，我是陈默，直接把合同发我。" {
		t.Fatalf("expected custom greeting in first message, got %+v", th1)
	}

	// 2. Empty greeting keeps legacy default welcome message (Geek zero regression).
	a2 := o.CreateAgentWithProfile("旧极客", "后端", protocol.EngineCodex, ws, nil)
	th2 := o.getThread("dm-" + a2.ID)
	if th2 == nil || len(th2.Messages) != 1 || !strings.Contains(th2.Messages[0].Text, "AI 引擎") {
		t.Fatalf("expected legacy welcome preserved, got %+v", th2)
	}
}

func TestGenesisEndToEndConfirmPersistsZeroScriptAgentSkill(t *testing.T) {
	home := t.TempDir()
	ws := filepath.Join(home, "workspace")
	_ = os.MkdirAll(ws, 0o755)
	hub := &skillhub.Hub{HomeDir: home}
	if err := hub.EnsureOfficialSkills(); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var envs []protocol.Envelope
	readyCh := make(chan struct{}, 1)
	confirmedCh := make(chan protocol.Envelope, 1)

	o := New("host_gen", filepath.Join(home, "data"), ws, nil, hub, func(env protocol.Envelope) {
		mu.Lock()
		envs = append(envs, env)
		mu.Unlock()
		if env.Type == "agent.genesis.event" && env.Body["act"] == genesis.ActReady && env.Body["status"] == genesis.StatusCompleted {
			select {
			case readyCh <- struct{}{}:
			default:
			}
		}
		if env.Type == "agent.genesis.confirmed" {
			select {
			case confirmedCh <- env:
			default:
			}
		}
	})
	defer func() { _ = o.Close() }()

	calls := 0
	o.SetGenesisInvoker(func(_ context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		calls++
		switch calls {
		case 1:
			return `{"name":"沈凛","role":"增长分析师","summary":"专注跨境 ROI","strengths":["投放复盘"],"redLines":["只看净 ROI"],"instructions":"先算净 ROI 再给预算建议","greeting":"你好，我是沈凛，把数据表发来。","examplePrompts":["看本周 ROI"],"grad":1}`, nil
		case 2:
			return `{"matchedOfficialSkillIds":["spreadsheet-insights"],"customSkill":{"skillId":"roi-guard","displayName":"投放 ROI 诊断","description":"识别异常渠道","trigger":"分析周报时","steps":["查退货率"],"antiPatterns":["只看曝光"],"checklist":["标注口径"]}}`, nil
		default:
			return `{"challenge":"曝光涨但成交跌怎么排查？","blindSpot":"未拆分新老客","reinforcedRule":"对比前先拆分新老客口径"}`, nil
		}
	})

	// 1. Chunked local material upload
	content := []byte("# 2026 Q1 投放复盘\n核心指标：净 ROI >= 2.8，退货率 <= 8%。")
	sendIncomingEnv(o, protocol.Envelope{
		Type: "agent.genesis.uploadChunk",
		Body: map[string]any{
			"genesisId":   "gen_e2e_1",
			"fileId":      "f1",
			"fileName":    "review.md",
			"totalSize":   float64(len(content)),
			"chunkIndex":  float64(0),
			"totalChunks": float64(1),
			"dataBase64":  base64.StdEncoding.EncodeToString(content),
		},
	})

	// 2. Start 4-act genesis
	sendIncomingEnv(o, protocol.Envelope{
		Type: "agent.genesis.start",
		Body: map[string]any{
			"genesisId": "gen_e2e_1",
			"mode":      "create",
			"prompt":    "冷面跨境增长分析师",
			"locale":    "zh-CN",
			"fileIds":   []any{"f1"},
		},
	})

	select {
	case <-readyCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for act4_ready")
	}

	// Verify agent-exclusive skill is NOT written to disk yet before confirm!
	entriesBefore, _ := os.ReadDir(filepath.Join(home, ".musedesk", "skills", "agents"))
	if len(entriesBefore) != 0 {
		t.Fatalf("custom skill must not be written before confirm, found %d dirs", len(entriesBefore))
	}

	// 3. Confirm with boss-renamed employee name and custom avatar gradient (CR-03D2-N2)
	sendIncomingEnv(o, protocol.Envelope{
		Type: "agent.genesis.confirm",
		Body: map[string]any{
			"genesisId":          "gen_e2e_1",
			"name":               "沈凛（跨境组）",
			"role":               "增长分析师",
			"includeCustomSkill": true,
			"profile": map[string]any{
				"summary":      "专注跨境 ROI",
				"instructions": "先算净 ROI 再给预算建议",
				"grad":         float64(3),
			},
		},
	})

	var conf protocol.Envelope
	select {
	case conf = <-confirmedCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for agent.genesis.confirmed")
	}
	if ok, _ := conf.Body["ok"].(bool); !ok {
		t.Fatalf("expected confirmed ok=true, got %+v", conf.Body)
	}
	agentID := conf.AgentID
	if agentID == "" {
		t.Fatalf("expected created agentID in confirmed envelope")
	}
	o.mu.Lock()
	createdAgent := o.agents[agentID]
	o.mu.Unlock()
	if createdAgent == nil || createdAgent.Profile == nil || createdAgent.Profile.Grad == nil || *createdAgent.Profile.Grad != 3 {
		t.Fatalf("expected created agent profile.Grad=3 persisted, got %+v", createdAgent)
	}

	// Verify zero-script agent-exclusive SKILL.md was written to ~/.musedesk/skills/agents/<agentId>/roi-guard/SKILL.md
	agentSkillRoot, err := hub.AgentSkillsDir(agentID)
	if err != nil {
		t.Fatalf("AgentSkillsDir failed: %v", err)
	}
	skillPath := filepath.Join(agentSkillRoot, "roi-guard", "SKILL.md")
	rawSkill, err := os.ReadFile(skillPath)
	if err != nil {
		t.Fatalf("expected agent-exclusive SKILL.md written at %s: %v", skillPath, err)
	}
	if !strings.Contains(string(rawSkill), "投放 ROI 诊断") {
		t.Fatalf("unexpected custom skill content: %s", string(rawSkill))
	}
	if err := skillhub.ValidateZeroScriptDir(filepath.Dir(skillPath)); err != nil {
		t.Fatalf("custom skill failed Zero-Script gate: %v", err)
	}

	// Verify temp upload dir was cleaned up
	tmpDir := filepath.Join(home, "tmp", "genesis", "gen_e2e_1")
	if _, err := os.Stat(tmpDir); !os.IsNotExist(err) {
		t.Fatalf("expected temp genesis dir cleaned up, stat err=%v", err)
	}
}

func TestGenesisSingleFlightUpgradeMutexAndZeroOrphanCancel(t *testing.T) {
	home := t.TempDir()
	ws := filepath.Join(home, "workspace")
	_ = os.MkdirAll(ws, 0o755)
	hub := &skillhub.Hub{HomeDir: home}
	_ = hub.EnsureOfficialSkills()

	startedCh := make(chan struct{}, 1)
	unblockCh := make(chan struct{})
	var mu sync.Mutex
	var gotInProgress bool
	var gotUpgradeBusy bool

	o := New("host_mutex", filepath.Join(home, "data"), ws, nil, hub, func(env protocol.Envelope) {
		mu.Lock()
		defer mu.Unlock()
		if env.Type == "agent.genesis.event" && env.Body["errorCode"] == "genesis_in_progress" {
			gotInProgress = true
		}
		if env.Type == "node.upgrade.progress" && env.Body["code"] == "busy_active_turns" {
			gotUpgradeBusy = true
		}
	})
	defer func() { _ = o.Close() }()

	o.SetGenesisInvoker(func(ctx context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		select {
		case startedCh <- struct{}{}:
		default:
		}
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-unblockCh:
			return `{}`, nil
		}
	})

	// Upload a temp file for genesis 1
	sendIncomingEnv(o, protocol.Envelope{
		Type: "agent.genesis.uploadChunk",
		Body: map[string]any{
			"genesisId": "gen_busy_1", "fileId": "f1", "fileName": "a.txt",
			"totalSize": float64(4), "chunkIndex": float64(0), "totalChunks": float64(1),
			"dataBase64": base64.StdEncoding.EncodeToString([]byte("test")),
		},
	})
	sendIncomingEnv(o, protocol.Envelope{
		Type: "agent.genesis.start",
		Body: map[string]any{"genesisId": "gen_busy_1", "mode": "create", "prompt": "测试互斥", "fileIds": []any{"f1"}},
	})

	select {
	case <-startedCh:
	case <-time.After(3 * time.Second):
		t.Fatal("genesis invoker never started")
	}

	// 1. Concurrent second genesis start must be rejected with genesis_in_progress.
	sendIncomingEnv(o, protocol.Envelope{
		Type: "agent.genesis.start",
		Body: map[string]any{"genesisId": "gen_busy_2", "mode": "create", "prompt": "重复启动"},
	})

	// 2. Concurrent web self-upgrade must be blocked with busy_active_turns while genesis is running!
	o.SetUpgradeRunner(func(context.Context, upgrade.Config) error {
		t.Error("upgrade runner must NOT run while genesis is active")
		return nil
	})
	o.HandleNodeUpgrade(context.Background())

	mu.Lock()
	inProg := gotInProgress
	upBusy := gotUpgradeBusy
	mu.Unlock()
	if !inProg {
		t.Fatal("expected genesis_in_progress for concurrent genesis start")
	}
	if !upBusy {
		t.Fatal("expected node.upgrade busy_active_turns while genesis is running")
	}

	// 3. Cancel genesis -> 0 orphan agents, 0 orphan skills, 0 temp dirs.
	sendIncomingEnv(o, protocol.Envelope{
		Type: "agent.genesis.cancel",
		Body: map[string]any{"genesisId": "gen_busy_1"},
	})
	close(unblockCh)
	time.Sleep(50 * time.Millisecond)

	if len(o.listExistingAgentNames()) != 0 {
		t.Fatalf("expected 0 orphan agents after cancel, got %v", o.listExistingAgentNames())
	}
	if _, err := os.Stat(filepath.Join(home, "tmp", "genesis", "gen_busy_1")); !os.IsNotExist(err) {
		t.Fatalf("expected temp dir deleted after cancel, stat err=%v", err)
	}
	if o.activeTurnCount() != 0 {
		t.Fatalf("expected activeTurnCount == 0 after cancel, got %d", o.activeTurnCount())
	}
}

type fakeIsolatedDriver struct {
	sess *fakeIsolatedSession
}

func (d *fakeIsolatedDriver) ID() protocol.EngineID { return protocol.EngineClaude }
func (d *fakeIsolatedDriver) Detect(context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: protocol.EngineClaude, Installed: true, LoggedIn: true}, nil
}
func (d *fakeIsolatedDriver) Quota(context.Context) (*protocol.EngineQuota, error) { return nil, nil }
func (d *fakeIsolatedDriver) OpenSession(_ context.Context, _ driver.SessionOptions) (driver.EngineSession, error) {
	return d.sess, nil
}

type fakeIsolatedSession struct {
	events       chan protocol.AgentEvent
	mu           sync.Mutex
	answeredID   string
	answeredAllow bool
	answeredCh   chan struct{}
}

func (s *fakeIsolatedSession) NativeID() string { return "fake_iso_1" }
func (s *fakeIsolatedSession) Alive() bool      { return true }
func (s *fakeIsolatedSession) SendPrompt(_ context.Context, _ string, _ ...driver.PromptAttachment) error {
	go func() {
		s.events <- protocol.AgentEvent{
			Kind:      "permission.requested",
			RequestID: "req_perm_readonly_1",
			Action:    "bash",
		}
		select {
		case <-s.answeredCh:
		case <-time.After(2 * time.Second):
			return
		}
		s.events <- protocol.AgentEvent{Kind: "message.delta", Delta: `{"ok":true}`}
		s.events <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		close(s.events)
	}()
	return nil
}
func (s *fakeIsolatedSession) AnswerPermission(_ context.Context, requestID string, allow bool) error {
	s.mu.Lock()
	s.answeredID = requestID
	s.answeredAllow = allow
	s.mu.Unlock()
	select {
	case s.answeredCh <- struct{}{}:
	default:
	}
	return nil
}
func (s *fakeIsolatedSession) Interrupt(context.Context) error          { return nil }
func (s *fakeIsolatedSession) Events() <-chan protocol.AgentEvent       { return s.events }
func (s *fakeIsolatedSession) Close() error                             { return nil }

func TestInvokeEngineIsolatedDeniesPermissionRequests(t *testing.T) {
	home := t.TempDir()
	ws := filepath.Join(home, "workspace")
	_ = os.MkdirAll(ws, 0o755)
	sess := &fakeIsolatedSession{
		events:     make(chan protocol.AgentEvent, 4),
		answeredCh: make(chan struct{}, 1),
	}
	drv := &fakeIsolatedDriver{sess: sess}
	o := New("host_perm", filepath.Join(home, "data"), ws, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	out, err := o.invokeEngineIsolated(ctx, protocol.EngineClaude, "sys", "user")
	if err != nil {
		t.Fatalf("invokeEngineIsolated failed: %v", err)
	}
	if out != `{"ok":true}` {
		t.Fatalf("unexpected output: %q", out)
	}
	sess.mu.Lock()
	gotID := sess.answeredID
	gotAllow := sess.answeredAllow
	sess.mu.Unlock()
	if gotID != "req_perm_readonly_1" || gotAllow {
		t.Fatalf("expected AnswerPermission(req_perm_readonly_1, false), got (%q, %v)", gotID, gotAllow)
	}
}

func TestGenesisAct1FailureEmitsErrorAndCachesNoFakeDraft(t *testing.T) {
	home := t.TempDir()
	ws := filepath.Join(home, "workspace")
	_ = os.MkdirAll(ws, 0o755)
	hub := &skillhub.Hub{HomeDir: home}
	_ = hub.EnsureOfficialSkills()

	errCh := make(chan protocol.Envelope, 2)
	o := New("host_gen_fail", filepath.Join(home, "data"), ws, nil, hub, func(env protocol.Envelope) {
		if env.Type == "agent.genesis.event" && env.Body["status"] == genesis.StatusError {
			select {
			case errCh <- env:
			default:
			}
		}
	})
	defer func() { _ = o.Close() }()

	o.SetGenesisInvoker(func(_ context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		return "", os.ErrPermission
	})

	sendIncomingEnv(o, protocol.Envelope{
		Type: "agent.genesis.start",
		Body: map[string]any{
			"genesisId": "gen_fail_1",
			"mode":      "create",
			"prompt":    "严格代码审查专家",
			"engine":    "codex",
			"locale":    "zh-CN",
		},
	})

	select {
	case ev := <-errCh:
		if ev.Body["errorCode"] != genesis.ErrCodeAct1EngineError {
			t.Fatalf("expected errorCode=%s, got %+v", genesis.ErrCodeAct1EngineError, ev.Body)
		}
		if msg, _ := ev.Body["message"].(string); !strings.Contains(msg, "codex") {
			t.Fatalf("expected engine name in error message, got %q", msg)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for genesis error event")
	}

	o.genesisMu.Lock()
	var cachedDraft *genesis.Draft
	if o.activeGenesis != nil {
		cachedDraft = o.activeGenesis.draft
	}
	o.genesisMu.Unlock()
	if cachedDraft != nil {
		t.Fatalf("expected no fake draft cached after Act 1 failure, got %+v", cachedDraft)
	}
}
