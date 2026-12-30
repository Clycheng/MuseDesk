package orchestrator

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type voiceRecordedTurn struct {
	perm   protocol.PermissionMode
	prompt string
}

type voiceCaptureDriver struct {
	id    protocol.EngineID
	reply string
	mu    sync.Mutex
	turns []voiceRecordedTurn
	done  chan struct{}
}

func (d *voiceCaptureDriver) ID() protocol.EngineID { return d.id }
func (d *voiceCaptureDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, Installed: true, LoggedIn: true}, nil
}
func (d *voiceCaptureDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: d.id, LoggedIn: true}, nil
}
func (d *voiceCaptureDriver) OpenSession(_ context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	perm := opts.Permission
	return &fakeSession{
		id:        "voice_sess",
		bootstrap: opts.BootstrapCtx,
		reply:     d.reply,
		events:    make(chan protocol.AgentEvent, 8),
		onSend: func(txt string, _ []driver.PromptAttachment) {
			d.mu.Lock()
			d.turns = append(d.turns, voiceRecordedTurn{perm: perm, prompt: txt})
			ch := d.done
			d.mu.Unlock()
			if ch != nil {
				select {
				case ch <- struct{}{}:
				default:
				}
			}
		},
	}, nil
}

func (d *voiceCaptureDriver) waitTurn(t *testing.T, expectedCount int) voiceRecordedTurn {
	t.Helper()
	deadline := time.After(5 * time.Second)
	for {
		d.mu.Lock()
		if len(d.turns) >= expectedCount {
			turn := d.turns[expectedCount-1]
			d.mu.Unlock()
			return turn
		}
		d.mu.Unlock()
		select {
		case <-d.done:
		case <-deadline:
			d.mu.Lock()
			got := len(d.turns)
			d.mu.Unlock()
			t.Fatalf("timed out waiting for turn #%d (got %d)", expectedCount, got)
		}
	}
}

func TestThreadSendPayloadJSONVoiceOrigin(t *testing.T) {
	raw, err := json.Marshal(protocol.ThreadSendPayload{
		ThreadID:    "dm-1",
		Text:        "查一下今天进度",
		VoiceOrigin: true,
	})
	if err != nil {
		t.Fatalf("marshal failed: %v", err)
	}
	if !strings.Contains(string(raw), `"voiceOrigin":true`) {
		t.Fatalf("expected voiceOrigin:true in payload, got %s", string(raw))
	}

	var decoded protocol.ThreadSendPayload
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal failed: %v", err)
	}
	if !decoded.VoiceOrigin || decoded.ThreadID != "dm-1" {
		t.Fatalf("unexpected decoded payload: %+v", decoded)
	}

	plainRaw, err := json.Marshal(protocol.ThreadSendPayload{ThreadID: "dm-1", Text: "文字消息"})
	if err != nil {
		t.Fatalf("marshal plain failed: %v", err)
	}
	if strings.Contains(string(plainRaw), "voiceOrigin") {
		t.Fatalf("expected voiceOrigin omitted when false, got %s", string(plainRaw))
	}
}

func TestEffectiveVoicePermissionAndGuardHelpers(t *testing.T) {
	// Default mode (MUSEDESK_VOICE_FORCE_ASK unset): Owner voice respects agent's own PermissionMode.
	if got := EffectiveVoicePermission(protocol.PermissionAuto, true); got != protocol.PermissionAuto {
		t.Fatalf("expected default Owner voice to preserve PermissionAuto, got %q", got)
	}
	if got := EffectiveVoicePermission("", true); got != protocol.PermissionAuto {
		t.Fatalf("expected default Owner voice empty default -> PermissionAuto, got %q", got)
	}
	if got := EffectiveVoicePermission(protocol.PermissionAsk, true); got != protocol.PermissionAsk {
		t.Fatalf("expected PermissionAsk preserved, got %q", got)
	}
	if got := EffectiveVoicePermission(protocol.PermissionReadOnly, true); got != protocol.PermissionReadOnly {
		t.Fatalf("expected PermissionReadOnly never escalated, got %q", got)
	}
	if got := EffectiveVoicePermission(protocol.PermissionAuto, false); got != protocol.PermissionAuto {
		t.Fatalf("expected non-voice PermissionAuto untouched, got %q", got)
	}

	// Invited members MUST ALWAYS remain downgraded regardless of voice opt-out.
	if got := EffectiveMemberPermission(protocol.PermissionAuto); got != protocol.PermissionAsk {
		t.Fatalf("SECURITY VIOLATION: expected member PermissionAuto downgraded to PermissionAsk, got %q", got)
	}
	if got := EffectiveMemberPermission(protocol.PermissionReadOnly); got != protocol.PermissionReadOnly {
		t.Fatalf("expected member PermissionReadOnly preserved, got %q", got)
	}

	// Opt-in strict legacy mode via MUSEDESK_VOICE_FORCE_ASK=1 still forces PermissionAsk.
	t.Setenv("MUSEDESK_VOICE_FORCE_ASK", "1")
	if got := EffectiveVoicePermission(protocol.PermissionAuto, true); got != protocol.PermissionAsk {
		t.Fatalf("expected MUSEDESK_VOICE_FORCE_ASK=1 to downgrade PermissionAuto -> PermissionAsk, got %q", got)
	}
	if got := EffectiveVoicePermission(protocol.PermissionReadOnly, true); got != protocol.PermissionReadOnly {
		t.Fatalf("expected MUSEDESK_VOICE_FORCE_ASK=1 to preserve PermissionReadOnly, got %q", got)
	}

	guarded := applyVoiceTurnPromptGuard("帮我看下日报", a2aTurnMeta{VoiceOrigin: true})
	if !strings.Contains(guarded, protocol.VoiceWalkieSafetyNote) || !strings.HasSuffix(guarded, "帮我看下日报") {
		t.Fatalf("expected VoiceWalkieSafetyNote prepended, got %q", guarded)
	}
	if second := applyVoiceTurnPromptGuard(guarded, a2aTurnMeta{VoiceOrigin: true}); second != guarded {
		t.Fatalf("expected applyVoiceTurnPromptGuard to be idempotent, got %q", second)
	}
	if plain := applyVoiceTurnPromptGuard("普通文字消息", a2aTurnMeta{VoiceOrigin: false}); plain != "普通文字消息" {
		t.Fatalf("expected non-voice prompt untouched, got %q", plain)
	}
}

func TestVoiceOriginDowngradesAutoToAskAndLeavesNormalUntouched(t *testing.T) {
	drv := &voiceCaptureDriver{
		id:    protocol.EngineClaude,
		reply: "收到，进度正常。",
		done:  make(chan struct{}, 16),
	}
	orch := New("hst_voice", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	ag := orch.CreateAgent("语音秘书", "总助", protocol.EngineClaude)
	if ag.PermissionMode != protocol.PermissionAuto {
		t.Fatalf("expected new agent default PermissionAuto, got %q", ag.PermissionMode)
	}
	dmID := "dm-" + ag.ID

	// 1. Baseline normal text turn -> PermissionAuto, no voice safety note.
	normalEnv, _ := json.Marshal(protocol.Envelope{
		V:        1,
		Type:     "thread.send",
		ThreadID: dmID,
		Body:     map[string]any{"threadId": dmID, "text": "文字查下状态"},
	})
	orch.HandleIncoming(context.Background(), normalEnv)
	turn1 := drv.waitTurn(t, 1)
	if turn1.perm != protocol.PermissionAuto {
		t.Fatalf("expected normal turn PermissionAuto, got %q", turn1.perm)
	}
	if strings.Contains(turn1.prompt, protocol.VoiceWalkieSafetyNote) {
		t.Fatalf("normal turn must not receive VoiceWalkieSafetyNote: %q", turn1.prompt)
	}

	// 2. Owner voice turn over message.send -> keeps PermissionAuto (no forced ask popups) + injects concise voice note.
	voiceEnv, _ := json.Marshal(protocol.Envelope{
		V:        1,
		Type:     "message.send",
		ThreadID: dmID,
		Body:     map[string]any{"threadId": dmID, "text": "帮我查一下三线进度", "voiceOrigin": true},
	})
	orch.HandleIncoming(context.Background(), voiceEnv)
	turn2 := drv.waitTurn(t, 2)
	if turn2.perm != protocol.PermissionAuto {
		t.Fatalf("expected Owner voiceOrigin=true to preserve PermissionAuto without forced ask popup, got %q", turn2.perm)
	}
	if !strings.Contains(turn2.prompt, protocol.VoiceWalkieSafetyNote) {
		t.Fatalf("expected VoiceWalkieSafetyNote injected on voiceOrigin=true turn, got %q", turn2.prompt)
	}

	// 3. Subsequent normal turn with explicit voiceOrigin=false -> PermissionAuto, no voice note.
	normalAfterEnv, _ := json.Marshal(protocol.Envelope{
		V:        1,
		Type:     "thread.send",
		ThreadID: dmID,
		Body:     map[string]any{"threadId": dmID, "text": "继续正常开发", "voiceOrigin": false},
	})
	orch.HandleIncoming(context.Background(), normalAfterEnv)
	turn3 := drv.waitTurn(t, 3)
	if turn3.perm != protocol.PermissionAuto {
		t.Fatalf("expected subsequent normal turn PermissionAuto, got %q", turn3.perm)
	}
	if strings.Contains(turn3.prompt, protocol.VoiceWalkieSafetyNote) {
		t.Fatalf("subsequent normal turn must not leak VoiceWalkieSafetyNote: %q", turn3.prompt)
	}

	// 4. Group voice turn over group.message.send -> preserves PermissionAuto + concise voice note.
	ag2 := orch.CreateAgent("协同成员", "开发", protocol.EngineClaude)
	grp := orch.CreateGroup("语音协同群", []string{ag.ID, ag2.ID}, ag.ID)
	if grp == nil {
		t.Fatal("expected group to be created")
	}
	groupVoiceEnv, _ := json.Marshal(protocol.Envelope{
		V:        1,
		Type:     "group.message.send",
		ThreadID: grp.ID,
		Body:     map[string]any{"threadId": grp.ID, "text": "同步一下项目风险", "voiceOrigin": true},
	})
	orch.HandleIncoming(context.Background(), groupVoiceEnv)
	turn4 := drv.waitTurn(t, 4)
	if turn4.perm != protocol.PermissionAuto {
		t.Fatalf("expected group Owner voice turn to preserve PermissionAuto, got %q", turn4.perm)
	}
	if !strings.Contains(turn4.prompt, protocol.VoiceWalkieSafetyNote) {
		t.Fatalf("expected VoiceWalkieSafetyNote on group voice turn, got %q", turn4.prompt)
	}

	// 5. Explicit opt-in MUSEDESK_VOICE_FORCE_ASK=1 still downgrades voice turn to PermissionAsk.
	t.Setenv("MUSEDESK_VOICE_FORCE_ASK", "1")
	strictVoiceEnv, _ := json.Marshal(protocol.Envelope{
		V:        1,
		Type:     "thread.send",
		ThreadID: dmID,
		Body:     map[string]any{"threadId": dmID, "text": "严格模式语音查进度", "voiceOrigin": true},
	})
	orch.HandleIncoming(context.Background(), strictVoiceEnv)
	turn5 := drv.waitTurn(t, 5)
	if turn5.perm != protocol.PermissionAsk {
		t.Fatalf("expected MUSEDESK_VOICE_FORCE_ASK=1 turn downgraded to PermissionAsk, got %q", turn5.perm)
	}
	t.Setenv("MUSEDESK_VOICE_FORCE_ASK", "")

	// 6. Read-only agent on voice turn stays PermissionReadOnly (never escalated).
	if err := orch.SetAgentPermission(ag.ID, protocol.PermissionReadOnly); err != nil {
		t.Fatal(err)
	}
	roVoiceEnv, _ := json.Marshal(protocol.Envelope{
		V:        1,
		Type:     "thread.send",
		ThreadID: dmID,
		Body:     map[string]any{"threadId": dmID, "text": "只读语音汇报", "voiceOrigin": true},
	})
	orch.HandleIncoming(context.Background(), roVoiceEnv)
	turn6 := drv.waitTurn(t, 6)
	if turn6.perm != protocol.PermissionReadOnly {
		t.Fatalf("expected readonly agent to remain PermissionReadOnly on voice turn, got %q", turn6.perm)
	}
}

func TestVoiceOriginClampsA2AChainMinPermWatermark(t *testing.T) {
	orch := New("hst_voice_wm", t.TempDir(), t.TempDir(), nil, nil, nil)
	defer func() { _ = orch.Close() }()

	ag := orch.CreateAgent("自动执行助手", "开发", protocol.EngineClaude)
	orch.mu.Lock()
	voiceWatermark := orch.resolveTurnChainMinPermLocked(a2aTurnMeta{TriggerMode: "user", VoiceOrigin: true}, ag.ID, 0)
	memberWatermark := orch.resolveTurnChainMinPermLocked(a2aTurnMeta{TriggerMode: "user", MemberOrigin: true}, ag.ID, 0)
	normalWatermark := orch.resolveTurnChainMinPermLocked(a2aTurnMeta{TriggerMode: "user", VoiceOrigin: false}, ag.ID, 0)
	orch.mu.Unlock()

	if voiceWatermark != protocol.PermissionAuto {
		t.Fatalf("expected default Owner voice ChainMinPerm to preserve PermissionAuto, got %q", voiceWatermark)
	}
	if memberWatermark != protocol.PermissionAsk {
		t.Fatalf("SECURITY VIOLATION: expected MemberOrigin ChainMinPerm clamped to PermissionAsk, got %q", memberWatermark)
	}
	if normalWatermark != protocol.PermissionAuto {
		t.Fatalf("expected normal turn ChainMinPerm to stay PermissionAuto, got %q", normalWatermark)
	}

	t.Setenv("MUSEDESK_VOICE_FORCE_ASK", "1")
	orch.mu.Lock()
	strictVoiceWatermark := orch.resolveTurnChainMinPermLocked(a2aTurnMeta{TriggerMode: "user", VoiceOrigin: true}, ag.ID, 0)
	orch.mu.Unlock()
	if strictVoiceWatermark != protocol.PermissionAsk {
		t.Fatalf("expected MUSEDESK_VOICE_FORCE_ASK=1 ChainMinPerm clamped to PermissionAsk, got %q", strictVoiceWatermark)
	}
}

func TestVoiceOriginBlocksAdminGenesisBatchWith403AndAudit(t *testing.T) {
	wsDir := t.TempDir()
	orch := New("hst_voice_gb", t.TempDir(), wsDir, nil, nil, nil)
	defer func() { _ = orch.Close() }()

	admin := orch.CreateAgent("平台秘书", "平台管理", protocol.EngineClaude)
	orch.mu.Lock()
	admin.IsPlatformAdmin = true
	dmID := "dm-" + admin.ID
	orch.activeTurns[sessionKey(dmID, admin.ID)] = &activeTurnState{
		TriggerMode: "user",
		VoiceOrigin: true,
	}
	orch.mu.Unlock()

	body, err := json.Marshal(map[string]any{
		"callerThreadId": dmID,
		"callerAgentId":  admin.ID,
		"payload": map[string]any{
			"items": []map[string]any{
				{"itemId": "i1", "name": "临时研究员", "role": "调研", "prompt": "调研市场"},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/ipc/admin/genesis-batch", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	orch.handleIPCAdminGenesisBatch(rec, req)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected HTTP 403 for voice-origin genesis batch, got %d (%s)", rec.Code, rec.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if resp["status"] != "blocked_voice_requires_confirmation" {
		t.Fatalf("expected status=blocked_voice_requires_confirmation, got %#v", resp["status"])
	}
	if !strings.Contains(rec.Body.String(), "musedesk_admin_apply_plan") {
		t.Fatalf("expected guidance to use musedesk_admin_apply_plan, got %s", rec.Body.String())
	}
}

func TestVoiceOriginPropagatesThroughSameWorkspaceA2ANotify(t *testing.T) {
	wsDir := t.TempDir()
	drv := &voiceCaptureDriver{
		id:    protocol.EngineClaude,
		reply: "收到并已核查。",
		done:  make(chan struct{}, 16),
	}
	orch := New("hst_voice_a2a", t.TempDir(), wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = orch.Close() }()

	agA := orch.CreateAgent("员工A", "统筹", protocol.EngineClaude)
	agB := orch.CreateAgent("员工B", "执行", protocol.EngineClaude)
	dmA := "dm-" + agA.ID
	dmB := "dm-" + agB.ID

	// Warm up agent B with a normal turn so a PermissionAuto session is cached first.
	normalB, _ := json.Marshal(protocol.Envelope{
		V:        1,
		Type:     "thread.send",
		ThreadID: dmB,
		Body:     map[string]any{"threadId": dmB, "text": "热身测试"},
	})
	orch.HandleIncoming(context.Background(), normalB)
	warmTurn := drv.waitTurn(t, 1)
	if warmTurn.perm != protocol.PermissionAuto {
		t.Fatalf("expected normal warm-up turn on B to use PermissionAuto, got %q", warmTurn.perm)
	}

	// Simulate active voice-origin user turn on agent A calling same-workspace notify -> agent B.
	orch.mu.Lock()
	orch.activeTurns[sessionKey(dmA, agA.ID)] = &activeTurnState{
		TriggerMode:  "user",
		VoiceOrigin:  true,
		ChainMinPerm: protocol.PermissionAsk,
	}
	orch.mu.Unlock()

	res := orch.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: dmA,
		CallerAgentID:  agA.ID,
		TargetThreadID: dmB,
		Mode:           "notify",
		Content:        "请同步一下最新部署状态",
	})
	if !res.OK || res.Status != "delivered" {
		t.Fatalf("expected same-workspace notify delivered, got %+v", res)
	}

	relayedTurn := drv.waitTurn(t, 2)
	if relayedTurn.perm != protocol.PermissionAuto {
		t.Fatalf("expected default Owner relayed voice turn on PermissionAuto target B to preserve PermissionAuto, got %q", relayedTurn.perm)
	}
	if !strings.Contains(relayedTurn.prompt, protocol.VoiceWalkieSafetyNote) {
		t.Fatalf("expected VoiceWalkieSafetyNote propagated to target B, got %q", relayedTurn.prompt)
	}
}
