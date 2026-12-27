package orchestrator

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/memorymcp"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
)

// fakeA2ASession records received prompts and allows test-controlled execution hooks.
type fakeA2ASession struct {
	mu      sync.Mutex
	events  chan protocol.AgentEvent
	onSend  func(ctx context.Context, text string) string
	prompts []string
	alive   bool
}

func newFakeA2ASession(onSend func(ctx context.Context, text string) string) *fakeA2ASession {
	return &fakeA2ASession{
		events: make(chan protocol.AgentEvent, 32),
		onSend: onSend,
		alive:  true,
	}
}

func (s *fakeA2ASession) NativeID() string { return "" }
func (s *fakeA2ASession) Alive() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.alive
}
func (s *fakeA2ASession) SendPrompt(ctx context.Context, text string, _ ...driver.PromptAttachment) error {
	s.mu.Lock()
	s.prompts = append(s.prompts, text)
	fn := s.onSend
	s.mu.Unlock()
	go func() {
		tid := fmt.Sprintf("ft_%d", time.Now().UnixNano())
		s.events <- protocol.AgentEvent{Kind: "turn.started", TurnID: tid, Engine: protocol.EngineClaude}
		reply := "ack"
		if fn != nil {
			reply = fn(ctx, text)
		}
		if reply != "" {
			s.events <- protocol.AgentEvent{Kind: "message.delta", TurnID: tid, Engine: protocol.EngineClaude, Delta: reply}
		}
		s.events <- protocol.AgentEvent{Kind: "turn.completed", TurnID: tid, Engine: protocol.EngineClaude, Status: "completed"}
	}()
	return nil
}
func (s *fakeA2ASession) AnswerPermission(context.Context, string, bool) error { return nil }
func (s *fakeA2ASession) Interrupt(context.Context) error                      { return nil }
func (s *fakeA2ASession) Events() <-chan protocol.AgentEvent                   { return s.events }
func (s *fakeA2ASession) Close() error {
	s.mu.Lock()
	s.alive = false
	s.mu.Unlock()
	return nil
}

type fakeA2ADriver struct {
	mu      sync.Mutex
	onOpen  func(opts driver.SessionOptions) *fakeA2ASession
	prompts []string
}

func (d *fakeA2ADriver) ID() protocol.EngineID { return protocol.EngineClaude }
func (d *fakeA2ADriver) Detect(context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: protocol.EngineClaude, Installed: true, LoggedIn: true}, nil
}
func (d *fakeA2ADriver) Quota(context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: protocol.EngineClaude, LoggedIn: true}, nil
}
func (d *fakeA2ADriver) OpenSession(_ context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	if d.onOpen != nil {
		return d.onOpen(opts), nil
	}
	return newFakeA2ASession(func(_ context.Context, text string) string {
		d.mu.Lock()
		d.prompts = append(d.prompts, text)
		d.mu.Unlock()
		return "ok"
	}), nil
}

func newTestIPCClient(network, addr string) *http.Client {
	dialer := &net.Dialer{Timeout: 3 * time.Second}
	return &http.Client{
		Transport: &http.Transport{
			DisableKeepAlives: true,
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return dialer.DialContext(ctx, network, addr)
			},
		},
		Timeout: 10 * time.Second,
	}
}

func TestA2AIPCSecurityAndHTTPAuth(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsA := filepath.Join(tmp, "proj-alpha")
	wsB := filepath.Join(tmp, "proj-beta")
	_ = os.MkdirAll(wsA, 0o755)
	_ = os.MkdirAll(wsB, 0o755)

	orch := New("h_ipc", dataDir, wsA, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, nil)

	if err := orch.StartIPC(); err != nil {
		t.Fatalf("StartIPC failed: %v", err)
	}
	netType, addr, token, ok := orch.IPCInfo()
	if !ok || addr == "" || len(token) != 64 {
		t.Fatalf("unexpected IPCInfo: net=%q addr=%q tokenLen=%d ok=%v", netType, addr, len(token), ok)
	}

	// Verify 0600 file permissions & path_guard coverage
	metaPath := filepath.Join(dataDir, "node-ipc.json")
	if !config.IsSensitiveLocalPath(metaPath) || !config.IsSensitiveLocalPath(filepath.Join(dataDir, "node-ipc.sock")) {
		t.Fatalf("path_guard must block node-ipc.json and node-ipc.sock")
	}
	if runtime.GOOS != "windows" {
		st, err := os.Stat(metaPath)
		if err != nil {
			t.Fatalf("stat node-ipc.json: %v", err)
		}
		if st.Mode().Perm() != 0o600 {
			t.Fatalf("expected node-ipc.json mode 0600, got %o", st.Mode().Perm())
		}
		if netType == "unix" {
			sst, err := os.Stat(addr)
			if err != nil {
				t.Fatalf("stat unix socket: %v", err)
			}
			if sst.Mode().Perm() != 0o600 {
				t.Fatalf("expected unix socket mode 0600, got %o", sst.Mode().Perm())
			}
		}
	}

	agA := orch.CreateAgentWithProfile("调研助手", "行业研究", protocol.EngineClaude, wsA, &protocol.AgentProfile{Summary: "负责竞品与需求调研"})
	agB := orch.CreateAgentWithProfile("MuseDesk 负责人", "全栈开发", protocol.EngineClaude, wsA, &protocol.AgentProfile{Summary: "负责架构与排期"})
	grp := orch.CreateGroup("研发群", []string{agA.ID, agB.ID}, agB.ID, wsA)
	// Cross-workspace agent in wsB must stay invisible to wsA callers (Gate 3).
	_ = orch.CreateAgentWithProfile("其他空间成员", "隔离测试", protocol.EngineClaude, wsB, nil)
	if grp == nil {
		t.Fatal("failed to create group")
	}
	if err := orch.UpdateAgentProfileWithOptions(agA.ID, "", "", nil, false, []string{"dm-" + agB.ID, "dm-" + agA.ID}, true); err != nil {
		t.Fatalf("UpdateAgentProfileWithOptions: %v", err)
	}

	client := newTestIPCClient(netType, addr)

	// 1. Missing Bearer token -> 401
	reqNoAuth, _ := http.NewRequest(http.MethodGet, "http://musedesk.local/internal/a2a/targets", nil)
	resp, err := client.Do(reqNoAuth)
	if err != nil {
		t.Fatalf("request without auth failed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", resp.StatusCode)
	}

	// 2. Wrong Bearer token -> 401
	reqBadAuth, _ := http.NewRequest(http.MethodGet, "http://musedesk.local/internal/a2a/targets", nil)
	reqBadAuth.Header.Set("Authorization", "Bearer wrong-token")
	resp, err = client.Do(reqBadAuth)
	if err != nil {
		t.Fatalf("request with bad auth failed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 with bad token, got %d", resp.StatusCode)
	}

	// 3. Valid token -> excludes self, exposes group members & isTrustedPartner, hides full absolute workspace path
	reqOK, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("http://musedesk.local/internal/a2a/targets?callerThreadId=%s&callerAgentId=%s", "dm-"+agA.ID, agA.ID), nil)
	reqOK.Header.Set("Authorization", "Bearer "+token)
	resp, err = client.Do(reqOK)
	if err != nil {
		t.Fatalf("request with valid auth failed: %v", err)
	}
	var parsed struct {
		Targets []A2ATarget `json:"targets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		t.Fatalf("decode targets: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || len(parsed.Targets) != 2 {
		t.Fatalf("expected 2 targets (excluding self), got status=%d len=%d targets=%+v", resp.StatusCode, len(parsed.Targets), parsed.Targets)
	}
	rawJSON, _ := json.Marshal(parsed.Targets)
	if strings.Contains(string(rawJSON), tmp) {
		t.Fatalf("targets leaked full host path %q: %s", tmp, string(rawJSON))
	}
	foundDM, foundGrp := false, false
	for _, tg := range parsed.Targets {
		if tg.ThreadID == "dm-"+agA.ID {
			t.Fatalf("self thread must be excluded")
		}
		if tg.ThreadID == "dm-"+agB.ID {
			foundDM = true
			if !tg.IsTrustedPartner || tg.WorkspaceName != "proj-alpha" {
				t.Fatalf("unexpected DM target: %+v", tg)
			}
		}
		if tg.ThreadID == grp.ID {
			foundGrp = true
			if len(tg.Members) != 2 || tg.LeadAgentID != agB.ID {
				t.Fatalf("unexpected group target: %+v", tg)
			}
		}
	}
	if !foundDM || !foundGrp {
		t.Fatalf("missing expected targets: foundDM=%v foundGrp=%v", foundDM, foundGrp)
	}

	// 4. includeGroups=false + query filter
	dmOnly := orch.ListA2ATargets("dm-"+agA.ID, agA.ID, "架构", false)
	if len(dmOnly) != 1 || dmOnly[0].ThreadID != "dm-"+agB.ID {
		t.Fatalf("expected 1 filtered DM target, got %+v", dmOnly)
	}

	// 5. Close cleans up node-ipc.json and unix socket
	_ = orch.Close()
	if _, err := os.Stat(metaPath); !os.IsNotExist(err) {
		t.Fatalf("expected node-ipc.json removed after Close")
	}
	if netType == "unix" {
		if _, err := os.Stat(addr); !os.IsNotExist(err) {
			t.Fatalf("expected unix socket removed after Close")
		}
	}
}

func TestA2AGuardrailsHopLimitNotifyTerminalRateLimitArtifactsAndGroupRouting(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsDir := filepath.Join(tmp, "workspace")
	_ = os.MkdirAll(filepath.Join(wsDir, ".git"), 0o755)
	_ = os.WriteFile(filepath.Join(wsDir, "report.md"), []byte("# Q4 Report"), 0o644)
	_ = os.WriteFile(filepath.Join(wsDir, ".env"), []byte("SECRET=1"), 0o600)
	_ = os.WriteFile(filepath.Join(wsDir, ".git", "config"), []byte("[core]"), 0o644)
	_ = os.Symlink(filepath.Join(wsDir, ".env"), filepath.Join(wsDir, "link-env.md"))

	var wokenMu sync.Mutex
	wokenAgents := map[string][]string{}
	wokenCh := make(chan string, 16)

	var orch *Orchestrator
	drv := &fakeA2ADriver{
		onOpen: func(opts driver.SessionOptions) *fakeA2ASession {
			return newFakeA2ASession(func(_ context.Context, text string) string {
				wokenMu.Lock()
				for aid, a := range orch.agents {
					if strings.Contains(opts.BootstrapCtx, "You are "+a.Name+" ") {
						wokenAgents[aid] = append(wokenAgents[aid], text)
						select {
						case wokenCh <- aid:
						default:
						}
						break
					}
				}
				wokenMu.Unlock()
				return "received"
			})
		},
	}

	orch = New("h_guard", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer orch.Close()

	agA := orch.CreateAgent("调研助手", "研究", protocol.EngineClaude, wsDir)
	agB := orch.CreateAgent("负责人", "架构", protocol.EngineClaude, wsDir)
	agC := orch.CreateAgent("前端", "开发", protocol.EngineClaude, wsDir)
	agD := orch.CreateAgent("测试", "QA", protocol.EngineClaude, wsDir)
	grp := orch.CreateGroup("研发群", []string{agB.ID, agC.ID, agD.ID}, agB.ID, wsDir)

	// Trust B, C, D, grp for handoff testing
	_ = orch.UpdateAgentProfileWithOptions(agA.ID, "", "", nil, false, []string{"dm-" + agB.ID, grp.ID}, true)
	_ = orch.UpdateAgentProfileWithOptions(agB.ID, "", "", nil, false, []string{"dm-" + agC.ID}, true)
	_ = orch.UpdateAgentProfileWithOptions(agC.ID, "", "", nil, false, []string{"dm-" + agD.ID}, true)

	// Bind Turn A (hop=0, user)
	setTurn := func(tid, aid string, hop int, trig, corr string) {
		orch.mu.Lock()
		orch.activeTurns[sessionKey(tid, aid)] = &activeTurnState{
			TurnID:        fmt.Sprintf("t_%s_%d", aid, time.Now().UnixNano()),
			ThreadID:      tid,
			AgentID:       aid,
			HopCount:      hop,
			TriggerMode:   trig,
			CorrelationID: corr,
		}
		orch.mu.Unlock()
	}

	// 1. Self-send blocked
	setTurn("dm-"+agA.ID, agA.ID, 0, "user", "")
	if res := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agA.ID, Content: "self",
	}); res.OK || res.Status != "error" {
		t.Fatalf("expected self-send error, got %+v", res)
	}

	// 2. Sensitive artifactPaths blocked (including symlink to .env & >5 artifacts)
	for _, bad := range [][]string{
		{".env"},
		{".git/config"},
		{"link-env.md"},
		{filepath.Join(dataDir, "node-ipc.json")},
		{"a.md", "b.md", "c.md", "d.md", "e.md", "f.md"},
	} {
		if res := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agB.ID,
			Content: "check", ArtifactPaths: bad,
		}); res.OK || res.Status != "error" {
			t.Fatalf("expected artifact block for %v, got %+v", bad, res)
		}
	}

	// 3. Hop chain: User(0) -> A->B (hop=1) -> B->C (hop=2) -> C->D blocked_hop_limit
	res1 := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agB.ID,
		Content: "调研完成，请推进", Mode: "handoff", ArtifactPaths: []string{"report.md"},
	})
	if !res1.OK || res1.Status != "delivered" || res1.HopCount != 1 || res1.CorrelationID == "" {
		t.Fatalf("hop 1 failed: %+v", res1)
	}

	// Verify target persisted message has From="relay" (never "user") and prompt contains non-auth disclaimer
	orch.mu.Lock()
	bMsgs := append([]MessageRecord(nil), orch.threads["dm-"+agB.ID].Messages...)
	orch.mu.Unlock()
	lastB := bMsgs[len(bMsgs)-1]
	if lastB.From != "relay" || lastB.RelayMeta == nil || lastB.RelayMeta.FromAgentID != agA.ID || lastB.RelayMeta.HopCount != 1 {
		t.Fatalf("target message missing transparent relayMeta: %+v", lastB)
	}
	select {
	case <-wokenCh:
	case <-time.After(3 * time.Second):
		t.Fatal("target B was not woken asynchronously")
	}
	wokenMu.Lock()
	bPrompts := append([]string(nil), wokenAgents[agB.ID]...)
	wokenMu.Unlock()
	if len(bPrompts) == 0 || !strings.Contains(bPrompts[0], "受用户委托") || !strings.Contains(bPrompts[0], "并非用户本人直接授权") {
		t.Fatalf("missing delegation identity disclaimer in B prompt: %v", bPrompts)
	}

	setTurn("dm-"+agB.ID, agB.ID, 1, "handoff", res1.CorrelationID)
	res2 := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agB.ID, CallerAgentID: agB.ID, TargetThreadID: "dm-" + agC.ID,
		Content: "转交前端实现", Mode: "handoff",
	})
	if !res2.OK || res2.HopCount != 2 || res2.CorrelationID != res1.CorrelationID {
		t.Fatalf("hop 2 failed: %+v", res2)
	}
	// Wait for hop 2 async wake of C to settle before snapshotting C's wake count below.
	deadlineC := time.After(3 * time.Second)
	for {
		select {
		case id := <-wokenCh:
			if id == agC.ID {
				goto hop2Woken
			}
		case <-deadlineC:
			t.Fatal("target C was not woken asynchronously for hop 2")
		}
	}
hop2Woken:

	setTurn("dm-"+agC.ID, agC.ID, 2, "handoff", res1.CorrelationID)
	res3 := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agC.ID, CallerAgentID: agC.ID, TargetThreadID: "dm-" + agD.ID,
		Content: "继续转发", Mode: "notify",
	})
	if res3.OK || res3.Status != "blocked_hop_limit" {
		t.Fatalf("expected blocked_hop_limit at hop 2, got %+v", res3)
	}

	// 4. Notify terminal lock: turn triggered by notify cannot propagate further
	setTurn("dm-"+agB.ID, agB.ID, 1, "notify", "corr_notify_1")
	resNotifyTerm := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agB.ID, CallerAgentID: agB.ID, TargetThreadID: "dm-" + agA.ID,
		Content: "收到谢谢", Mode: "notify",
	})
	if resNotifyTerm.OK || resNotifyTerm.Status != "blocked_notify_terminal" {
		t.Fatalf("expected blocked_notify_terminal, got %+v", resNotifyTerm)
	}

	// 5. Per-turn rate limit (<= 3): 1,2,3 ok, 4 blocked_rate_limit, new user turn resets
	setTurn("dm-"+agA.ID, agA.ID, 0, "user", "")
	for i := 1; i <= 3; i++ {
		r := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agD.ID,
			Content: fmt.Sprintf("update #%d", i), Mode: "notify",
		})
		if !r.OK {
			t.Fatalf("send #%d should succeed, got %+v", i, r)
		}
	}
	r4 := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agD.ID,
		Content: "update #4", Mode: "notify",
	})
	if r4.OK || r4.Status != "blocked_rate_limit" {
		t.Fatalf("expected blocked_rate_limit on 4th send, got %+v", r4)
	}
	// Reset with new user turn
	setTurn("dm-"+agA.ID, agA.ID, 0, "user", "")
	// Group routing without mentionAgentIds -> wakes ONLY Lead (agB), not agC/agD
	wokenMu.Lock()
	beforeC := len(wokenAgents[agC.ID])
	beforeB := len(wokenAgents[agB.ID])
	wokenMu.Unlock()
	rGrp := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: grp.ID,
		Content: "群同步：仅通知负责人入口", Mode: "notify",
	})
	if !rGrp.OK {
		t.Fatalf("group notify failed: %+v", rGrp)
	}
	deadlineB := time.After(3 * time.Second)
	for {
		select {
		case id := <-wokenCh:
			if id == agB.ID {
				goto grpLeadWoken
			}
		case <-deadlineB:
			t.Fatalf("expected group lead B to be woken")
		}
	}
grpLeadWoken:
	time.Sleep(150 * time.Millisecond)
	wokenMu.Lock()
	afterB := len(wokenAgents[agB.ID])
	afterC := len(wokenAgents[agC.ID])
	wokenMu.Unlock()
	if afterB <= beforeB {
		t.Fatalf("expected group lead B to be woken")
	}
	if afterC != beforeC {
		t.Fatalf("group default notify must NOT broadcast to non-lead member C")
	}
	// Invalid mentionAgentId must error
	rBadMention := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: grp.ID,
		Content: "bad mention", Mode: "notify", MentionAgentIDs: []string{agA.ID},
	})
	if rBadMention.OK || rBadMention.Status != "error" {
		t.Fatalf("expected error for non-member mentionAgentId, got %+v", rBadMention)
	}
}

func TestA2AHandoffApprovalTrustReadonlyAntiEscalationAndInterrupt(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsA := filepath.Join(tmp, "ws-a")
	wsB := filepath.Join(tmp, "ws-b")
	_ = os.MkdirAll(wsA, 0o755)
	_ = os.MkdirAll(wsB, 0o755)

	permReqCh := make(chan map[string]any, 8)
	emit := func(env protocol.Envelope) {
		if env.Type == "agent.event" && env.Body != nil && env.Body["kind"] == "permission.requested" {
			permReqCh <- env.Body
		}
	}

	orch := New("h_perm", dataDir, wsA, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, emit)
	defer orch.Close()

	agA := orch.CreateAgent("调研助手", "研究", protocol.EngineClaude, wsA)
	agB := orch.CreateAgent("工程助手", "开发", protocol.EngineClaude, wsA)
	agC := orch.CreateAgent("后端助手", "后端", protocol.EngineClaude, wsA)
	agOther := orch.CreateAgent("异空间助手", "隔离", protocol.EngineClaude, wsB)

	orch.mu.Lock()
	orch.activeTurns[sessionKey("dm-"+agA.ID, agA.ID)] = &activeTurnState{
		TurnID: "t_perm_1", ThreadID: "dm-" + agA.ID, AgentID: agA.ID, HopCount: 0, TriggerMode: "user",
	}
	orch.mu.Unlock()

	// 0. Cross-workspace relay must be fail-closed blocked immediately without approval prompt.
	resCross := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agOther.ID,
		Content: "试图跨空间发信", Mode: "handoff",
	})
	if resCross.OK || resCross.Status != "blocked_cross_workspace" {
		t.Fatalf("expected blocked_cross_workspace for cross-workspace relay, got %+v", resCross)
	}

	// 1. Untrusted same-workspace handoff -> emits permission.requested, decline returns rejected_by_user & refunds slot
	resCh := make(chan A2ASendResult, 1)
	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agB.ID,
			Content: "请修改部署脚本", Mode: "handoff",
		})
	}()
	ev := <-permReqCh
	reqID, _ := ev["requestId"].(string)
	preview, _ := ev["relayPreview"].(*protocol.RelayApprovalPreview)
	if ev["permissionKind"] != "relay_handoff" || preview == nil || preview.SenderReadonly {
		t.Fatalf("unexpected relay_handoff permission event: %+v", ev)
	}
	if err := orch.AnswerPermissionWithOptions(context.Background(), reqID, false, false); err != nil {
		t.Fatalf("decline permission: %v", err)
	}
	resDeclined := <-resCh
	if resDeclined.OK || resDeclined.Status != "rejected_by_user" {
		t.Fatalf("expected rejected_by_user, got %+v", resDeclined)
	}

	// 2. Approve WITH trustTarget=true -> delivered & persisted in TrustedRelayTargets
	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agB.ID,
			Content: "第二次请求转交并信任", Mode: "handoff",
		})
	}()
	ev2 := <-permReqCh
	reqID2, _ := ev2["requestId"].(string)
	if err := orch.AnswerPermissionWithOptions(context.Background(), reqID2, true, true); err != nil {
		t.Fatalf("approve+trust permission: %v", err)
	}
	resTrusted := <-resCh
	if !resTrusted.OK || resTrusted.Status != "delivered" {
		t.Fatalf("expected delivered after approve+trust, got %+v", resTrusted)
	}

	// 3. Subsequent handoff to trusted target B delivers directly WITHOUT prompting
	resDirect := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agB.ID,
		Content: "白名单免确认直发", Mode: "handoff",
	})
	if !resDirect.OK || resDirect.Status != "delivered" {
		t.Fatalf("expected direct delivery to trusted partner, got %+v", resDirect)
	}
	select {
	case unexpected := <-permReqCh:
		t.Fatalf("trusted non-readonly handoff should not prompt, got: %+v", unexpected)
	default:
	}

	// 4. Readonly anti-escalation: switch A to readonly -> handoff to TRUSTED target B STILL prompts with senderReadonly=true,
	// and tampered trustTarget=true for C is strictly ignored!
	if err := orch.SetAgentPermission(agA.ID, protocol.PermissionReadOnly); err != nil {
		t.Fatalf("SetAgentPermission readonly: %v", err)
	}
	orch.mu.Lock()
	orch.activeTurns[sessionKey("dm-"+agA.ID, agA.ID)] = &activeTurnState{
		TurnID: "t_perm_ro", ThreadID: "dm-" + agA.ID, AgentID: agA.ID, HopCount: 0, TriggerMode: "user",
	}
	orch.mu.Unlock()

	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agC.ID,
			Content: "只读助手尝试转交 C", Mode: "handoff",
		})
	}()
	evRO := <-permReqCh
	reqIDRO, _ := evRO["requestId"].(string)
	previewRO, _ := evRO["relayPreview"].(*protocol.RelayApprovalPreview)
	if previewRO == nil || !previewRO.SenderReadonly {
		t.Fatalf("expected senderReadonly=true in preview, got %+v", evRO)
	}
	// Tampered client sends trustTarget=true -> server MUST NOT persist C in TrustedRelayTargets!
	if err := orch.AnswerPermissionWithOptions(context.Background(), reqIDRO, true, true); err != nil {
		t.Fatalf("approve readonly handoff: %v", err)
	}
	resRO := <-resCh
	if !resRO.OK {
		t.Fatalf("expected readonly handoff approved once, got %+v", resRO)
	}
	orch.mu.Lock()
	trustedNow := append([]string(nil), orch.agents[agA.ID].TrustedRelayTargets...)
	orch.mu.Unlock()
	if containsString(trustedNow, "dm-"+agC.ID) {
		t.Fatalf("readonly sender must NEVER add target to TrustedRelayTargets: %v", trustedNow)
	}

	// 5. InterruptThread releases pending relay approval cleanly without goroutine leak
	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agA.ID, CallerAgentID: agA.ID, TargetThreadID: "dm-" + agB.ID,
			Content: "等待中被中断的转交", Mode: "handoff",
		})
	}()
	<-permReqCh
	orch.InterruptThread(context.Background(), "dm-"+agA.ID)
	select {
	case resInt := <-resCh:
		if resInt.OK || resInt.Status != "rejected_by_user" {
			t.Fatalf("expected rejected_by_user on interrupt, got %+v", resInt)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("ExecuteA2ASend hung after InterruptThread")
	}
	orch.mu.Lock()
	remPending := len(orch.relayPendingPerms)
	orch.mu.Unlock()
	if remPending != 0 {
		t.Fatalf("expected relayPendingPerms cleared after interrupt, got %d", remPending)
	}
}

func TestA2ALongLivedMCPCrossTurnAndAPIToolsWithSQLitePersistence(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)
	dataDir := filepath.Join(homeDir, ".musedesk", "data")
	wsDir := filepath.Join(homeDir, "office")
	_ = os.MkdirAll(wsDir, 0o755)

	// 1. Mock OpenAI-compatible API server that lists targets then sends a notify with EMPTY final text.
	var apiStep atomic.Int32
	var targetDMID string
	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		step := apiStep.Add(1)
		switch step {
		case 1:
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tc1","type":"function","function":{"name":"musedesk_list_targets","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		case 2:
			argsJSON, _ := json.Marshal(map[string]any{
				"targetThreadId": targetDMID,
				"content":        "API 引擎同步：Q4 报告已完成",
				"mode":           "notify",
			})
			tcPayload, _ := json.Marshal(map[string]any{
				"choices": []map[string]any{{
					"delta": map[string]any{
						"tool_calls": []map[string]any{{
							"index": 0, "id": "tc2", "type": "function",
							"function": map[string]any{"name": "musedesk_send_message", "arguments": string(argsJSON)},
						}},
					},
					"finish_reason": "tool_calls",
				}},
			})
			_, _ = fmt.Fprintf(w, "data: %s\n\n", string(tcPayload))
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		default:
			// Deliberately return empty text to verify empty-text message STILL persists RelayReceipts!
			_, _ = fmt.Fprint(w, `data: {"choices":[{"delta":{"content":""},"finish_reason":"stop"}]}`+"\n\n")
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		}
	}))
	defer apiSrv.Close()

	hub, _ := skillhub.NewDefault()
	orch := New("h_e2e", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, hub, nil)
	if err := orch.StartIPC(); err != nil {
		t.Fatalf("StartIPC: %v", err)
	}

	rawUpsert, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "u_api_a2a", Type: "engines.upsert", TS: time.Now().UnixMilli(),
		Body: map[string]any{
			"id": "deepseek", "displayName": "DeepSeek", "kind": "api_openai", "provider": "deepseek",
			"baseUrl": apiSrv.URL + "/v1", "model": "deepseek-chat", "apiKey": "sk-a2a-test-1234", "enableTools": true,
		},
	})
	orch.HandleIncoming(context.Background(), rawUpsert)
	time.Sleep(80 * time.Millisecond)

	agAPI := orch.CreateAgent("API 调研助手", "分析", protocol.EngineID("deepseek"), wsDir)
	agTarget := orch.CreateAgent("负责人", "架构", protocol.EngineClaude, wsDir)
	targetDMID = "dm-" + agTarget.ID

	// Run API agent turn -> calls musedesk_list_targets + musedesk_send_message -> persists receipt even with empty final text
	_ = orch.runAgentTurn(context.Background(), "dm-"+agAPI.ID, agAPI.ID, "通知负责人 Q4 报告已完成", nil, nil)
	// Wait for the async notify turn triggered on agTarget to finish before overriding activeTurns for MCP turn 1.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		orch.mu.Lock()
		th := orch.threads[targetDMID]
		_, running := orch.activeTurns[sessionKey(targetDMID, agTarget.ID)]
		done := th != nil && len(th.Messages) >= 3 && !running
		orch.mu.Unlock()
		if done {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}

	// 2. Long-lived memorymcp.Server reused across 2 turns on agTarget:
	// Turn 1 (user, hop=0) delivers; Turn 2 (notify, hop=1) on SAME mcp instance is blocked by blocked_notify_terminal!
	mcpSrv := memorymcp.NewServer(dataDir, orch.Store(), nil, hub)
	mcpSrv.SetA2AConfig(memorymcp.A2AConfig{
		DataDir:        dataDir,
		CallerAgentID:  agTarget.ID,
		CallerThreadID: targetDMID,
	})

	callMCP := func(reqJSON string) string {
		var out bytes.Buffer
		if err := mcpSrv.ServeStdio(strings.NewReader(reqJSON+"\n"), &out); err != nil {
			t.Fatalf("ServeStdio: %v", err)
		}
		var rpc struct {
			Result struct {
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
		}
		if err := json.Unmarshal(bytes.TrimSpace(out.Bytes()), &rpc); err == nil && len(rpc.Result.Content) > 0 {
			return rpc.Result.Content[0].Text
		}
		return out.String()
	}

	// Turn 1: user turn -> allowed
	orch.mu.Lock()
	orch.activeTurns[sessionKey(targetDMID, agTarget.ID)] = &activeTurnState{
		TurnID: "mcp_t1", ThreadID: targetDMID, AgentID: agTarget.ID, HopCount: 0, TriggerMode: "user",
	}
	orch.mu.Unlock()
	sendReq1, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{
			"name": "musedesk_send_message",
			"arguments": map[string]any{"targetThreadId": "dm-" + agAPI.ID, "content": "MCP 第一轮通知", "mode": "notify"},
		},
	})
	resp1 := callMCP(string(sendReq1))
	if !strings.Contains(resp1, `"status":"delivered"`) {
		t.Fatalf("long-lived MCP turn 1 expected delivered, got: %s", resp1)
	}

	// Turn 2 on SAME mcpSrv instance: switched to notify-triggered turn -> MUST be blocked dynamically!
	orch.mu.Lock()
	orch.activeTurns[sessionKey(targetDMID, agTarget.ID)] = &activeTurnState{
		TurnID: "mcp_t2", ThreadID: targetDMID, AgentID: agTarget.ID, HopCount: 1, TriggerMode: "notify",
	}
	orch.mu.Unlock()
	sendReq2, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{
			"name": "musedesk_send_message",
			"arguments": map[string]any{"targetThreadId": "dm-" + agAPI.ID, "content": "收到谢谢", "mode": "notify"},
		},
	})
	resp2 := callMCP(string(sendReq2))
	if !strings.Contains(resp2, `"status":"blocked_notify_terminal"`) {
		t.Fatalf("long-lived MCP turn 2 must dynamically enforce blocked_notify_terminal, got: %s", resp2)
	}

	// Save trusted partner and close + reopen Orchestrator to verify SQLite persistence across restart!
	_ = orch.UpdateAgentProfileWithOptions(agAPI.ID, "", "", nil, false, []string{targetDMID}, true)
	_ = orch.Close()

	reloaded := New("h_e2e", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, hub, nil)
	defer reloaded.Close()

	reloaded.mu.Lock()
	rAPI := reloaded.agents[agAPI.ID]
	rSourceMsgs := append([]MessageRecord(nil), reloaded.threads["dm-"+agAPI.ID].Messages...)
	rTargetMsgs := append([]MessageRecord(nil), reloaded.threads[targetDMID].Messages...)
	reloaded.mu.Unlock()

	if rAPI == nil || !containsString(rAPI.TrustedRelayTargets, targetDMID) {
		t.Fatalf("TrustedRelayTargets did not survive SQLite reload: %+v", rAPI)
	}
	foundReceipt := false
	for _, m := range rSourceMsgs {
		if len(m.RelayReceipts) > 0 && m.RelayReceipts[0].TargetThreadID == targetDMID {
			foundReceipt = true
			break
		}
	}
	if !foundReceipt {
		t.Fatalf("RelayReceipts (even on empty-text API reply) did not survive SQLite reload: %+v", rSourceMsgs)
	}
	foundRelayed := false
	for _, m := range rTargetMsgs {
		if m.From == "relay" && m.RelayMeta != nil && m.RelayMeta.FromAgentID == agAPI.ID {
			foundRelayed = true
			break
		}
	}
	if !foundRelayed {
		t.Fatalf("RelayMeta target message did not survive SQLite reload: %+v", rTargetMsgs)
	}
}

func TestA2AArtifactParentSymlinkNonExistentChildBlocked(t *testing.T) {
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "ws")
	gitHooks := filepath.Join(wsDir, ".git", "hooks")
	musedeskData := filepath.Join(wsDir, ".musedesk", "data")
	safeReal := filepath.Join(wsDir, "safe_real")
	_ = os.MkdirAll(gitHooks, 0o755)
	_ = os.MkdirAll(musedeskData, 0o755)
	_ = os.MkdirAll(safeReal, 0o755)

	_ = os.Symlink(filepath.Join(wsDir, ".git"), filepath.Join(wsDir, "docs_link"))
	_ = os.Symlink(musedeskData, filepath.Join(wsDir, "data_link"))
	_ = os.Symlink(filepath.Join(tmp, "does_not_exist_target"), filepath.Join(wsDir, "broken_link"))
	_ = os.Symlink(safeReal, filepath.Join(wsDir, "safe_link"))

	for _, bad := range []string{
		"docs_link/hooks/post-checkout",
		"docs_link/new_nested_dir/secret.txt",
		"data_link/new_secret.txt",
		"data_link/sub/node.db",
		"broken_link/child.md",
	} {
		if got, err := expandAndValidateA2AArtifacts(wsDir, []string{bad}); err == nil {
			t.Fatalf("expected parent symlink sensitive/broken path %q to be blocked, got allowed: %v", bad, got)
		}
	}

	// Non-existent file under a safe non-sensitive symlink directory remains allowed.
	gotSafe, err := expandAndValidateA2AArtifacts(wsDir, []string{"safe_link/future_report.md"})
	if err != nil || len(gotSafe) != 1 {
		t.Fatalf("expected non-existent child under safe symlink to be allowed, got=%v err=%v", gotSafe, err)
	}
}

func TestA2AHandoffTargetDeletedWhileAwaitingApproval(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsDir := filepath.Join(tmp, "ws")
	_ = os.MkdirAll(wsDir, 0o755)

	permReqCh := make(chan map[string]any, 4)
	var relayMsgCount int
	var relayRcptCount int
	var evMu sync.Mutex
	emit := func(env protocol.Envelope) {
		if env.Type != "agent.event" || env.Body == nil {
			return
		}
		switch env.Body["kind"] {
		case "permission.requested":
			permReqCh <- env.Body
		case "relay.message":
			evMu.Lock()
			relayMsgCount++
			evMu.Unlock()
		case "relay.receipt":
			evMu.Lock()
			relayRcptCount++
			evMu.Unlock()
		}
	}

	orch := New("h_del", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, emit)
	defer orch.Close()

	agA := orch.CreateAgent("调研助手", "研究", protocol.EngineClaude, wsDir)
	agB := orch.CreateAgent("待删助手", "开发", protocol.EngineClaude, wsDir)
	agC := orch.CreateAgent("群成员", "后端", protocol.EngineClaude, wsDir)
	agD := orch.CreateAgent("群成员2", "测试", protocol.EngineClaude, wsDir)
	grp := orch.CreateGroup("待删群聊", []string{agC.ID, agD.ID}, agC.ID, wsDir)
	if grp == nil {
		t.Fatal("CreateGroup returned nil")
	}

	setTurn := func() {
		orch.mu.Lock()
		orch.activeTurns[sessionKey("dm-"+agA.ID, agA.ID)] = &activeTurnState{
			TurnID: "t_del_" + randomHexToken(4), ThreadID: "dm-" + agA.ID, AgentID: agA.ID, HopCount: 0, TriggerMode: "user",
		}
		orch.mu.Unlock()
	}

	// Case 1: DM target deleted while awaiting handoff approval (even with trustTarget=true)
	setTurn()
	dmTargetID := "dm-" + agB.ID
	resCh := make(chan A2ASendResult, 1)
	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agA.ID,
			CallerAgentID:  agA.ID,
			TargetThreadID: dmTargetID,
			Content:        "请处理这项任务",
			Mode:           "handoff",
		})
	}()

	ev := <-permReqCh
	reqID, _ := ev["requestId"].(string)
	if err := orch.DeleteAgent(context.Background(), agB.ID); err != nil {
		t.Fatalf("DeleteAgent: %v", err)
	}
	if err := orch.AnswerPermissionWithOptions(context.Background(), reqID, true, true); err != nil {
		t.Fatalf("AnswerPermissionWithOptions: %v", err)
	}
	res := <-resCh
	if res.OK || res.Status != "error" || !strings.Contains(res.Message, "no longer exists") {
		t.Fatalf("expected error for deleted DM target, got %+v", res)
	}

	// Verify zero orphan SQLite messages, zero JSONL recreation, zero stale trusted partner, slot refunded!
	if msgs, _, err := orch.store.GetThreadMessagesRange(dmTargetID, 0, 10); err != nil || len(msgs) != 0 {
		t.Fatalf("expected 0 orphan SQLite messages for deleted DM, got %d (err=%v)", len(msgs), err)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "threads", dmTargetID+".jsonl")); !os.IsNotExist(err) {
		t.Fatalf("expected no recreated jsonl for deleted DM, stat err=%v", err)
	}
	orch.mu.Lock()
	trustedNow := append([]string(nil), orch.agents[agA.ID].TrustedRelayTargets...)
	turnNow := orch.activeTurns[sessionKey("dm-"+agA.ID, agA.ID)]
	sendCountAfterDM := turnNow.SendCount
	receiptsAfterDM := len(turnNow.Receipts)
	orch.mu.Unlock()
	if containsString(trustedNow, dmTargetID) {
		t.Fatalf("deleted DM target must NOT be added to TrustedRelayTargets: %v", trustedNow)
	}
	if sendCountAfterDM != 0 || receiptsAfterDM != 0 {
		t.Fatalf("expected send slot refunded and 0 receipts, got sendCount=%d receipts=%d", sendCountAfterDM, receiptsAfterDM)
	}

	// Case 2: Group target deleted while awaiting handoff approval
	go func() {
		resCh <- orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
			CallerThreadID: "dm-" + agA.ID,
			CallerAgentID:  agA.ID,
			TargetThreadID: grp.ID,
			Content:        "请群里接手",
			Mode:           "handoff",
		})
	}()
	evGrp := <-permReqCh
	reqIDGrp, _ := evGrp["requestId"].(string)
	if err := orch.DeleteGroup(context.Background(), grp.ID); err != nil {
		t.Fatalf("DeleteGroup: %v", err)
	}
	if err := orch.AnswerPermissionWithOptions(context.Background(), reqIDGrp, true, true); err != nil {
		t.Fatalf("AnswerPermissionWithOptions grp: %v", err)
	}
	resGrp := <-resCh
	if resGrp.OK || resGrp.Status != "error" || !strings.Contains(resGrp.Message, "no longer exists") {
		t.Fatalf("expected error for deleted group target, got %+v", resGrp)
	}
	if msgs, _, err := orch.store.GetThreadMessagesRange(grp.ID, 0, 10); err != nil || len(msgs) != 0 {
		t.Fatalf("expected 0 orphan SQLite messages for deleted group, got %d (err=%v)", len(msgs), err)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "threads", grp.ID+".jsonl")); !os.IsNotExist(err) {
		t.Fatalf("expected no recreated jsonl for deleted group, stat err=%v", err)
	}
	evMu.Lock()
	gotMsgs, gotRcpts := relayMsgCount, relayRcptCount
	evMu.Unlock()
	if gotMsgs != 0 || gotRcpts != 0 {
		t.Fatalf("expected 0 relay.message and 0 relay.receipt broadcasts, got msgs=%d rcpts=%d", gotMsgs, gotRcpts)
	}
}
