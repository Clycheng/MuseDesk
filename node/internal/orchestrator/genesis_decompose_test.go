package orchestrator

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type genesisIsolatedTestDriver struct {
	id         protocol.EngineID
	mu         sync.Mutex
	lastOpts   driver.SessionOptions
	deniedReqs []string
	events     []protocol.AgentEvent
	block      bool
}

func (d *genesisIsolatedTestDriver) setScript(evs []protocol.AgentEvent, block bool) {
	d.mu.Lock()
	d.events, d.block = evs, block
	d.mu.Unlock()
}
func (d *genesisIsolatedTestDriver) ID() protocol.EngineID { return d.id }
func (d *genesisIsolatedTestDriver) Detect(context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, LoggedIn: true}, nil
}
func (d *genesisIsolatedTestDriver) Quota(context.Context) (*protocol.EngineQuota, error) {
	return nil, nil
}
func (d *genesisIsolatedTestDriver) OpenSession(_ context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	d.mu.Lock()
	d.lastOpts = opts
	d.mu.Unlock()
	return &genesisIsolatedTestSession{drv: d, ch: make(chan protocol.AgentEvent, 8)}, nil
}

type genesisIsolatedTestSession struct {
	drv *genesisIsolatedTestDriver
	ch  chan protocol.AgentEvent
}

func (s *genesisIsolatedTestSession) NativeID() string                   { return "iso-1" }
func (s *genesisIsolatedTestSession) Alive() bool                        { return true }
func (s *genesisIsolatedTestSession) Events() <-chan protocol.AgentEvent { return s.ch }
func (s *genesisIsolatedTestSession) Interrupt(context.Context) error    { return nil }
func (s *genesisIsolatedTestSession) Close() error                       { return nil }
func (s *genesisIsolatedTestSession) SendPrompt(ctx context.Context, _ string, _ ...driver.PromptAttachment) error {
	s.drv.mu.Lock()
	evs, block := append([]protocol.AgentEvent(nil), s.drv.events...), s.drv.block
	s.drv.mu.Unlock()
	go func() {
		for _, ev := range evs {
			s.ch <- ev
		}
		if block {
			<-ctx.Done()
			return
		}
		close(s.ch)
	}()
	return nil
}
func (s *genesisIsolatedTestSession) AnswerPermission(_ context.Context, reqID string, allow bool) error {
	if !allow {
		s.drv.mu.Lock()
		s.drv.deniedReqs = append(s.drv.deniedReqs, reqID)
		s.drv.mu.Unlock()
	}
	return nil
}

func TestGenesisDecomposeUploadSingleFlightEngineAndConfirm(t *testing.T) {
	tmp := t.TempDir()
	var mu sync.Mutex
	var envs []protocol.Envelope
	isoDrv := &genesisIsolatedTestDriver{id: protocol.EngineClaude, events: []protocol.AgentEvent{
		{Kind: "permission.requested", RequestID: "perm_deny_1"}, {Kind: "text.delta", Delta: `{"ok":true}`}, {Kind: "turn.completed", Status: "completed"},
	}}
	orch := New("hst_gen", filepath.Join(tmp, "data"), filepath.Join(tmp, "ws"), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: isoDrv, protocol.EngineCodex: &fakeDriver{id: protocol.EngineCodex, reply: "ok"},
	}, nil, func(env protocol.Envelope) { mu.Lock(); envs = append(envs, env); mu.Unlock() })
	defer func() { _ = orch.Close() }()
	// 1. Upload chunk: traversal rejected & valid chunk accepted
	b64 := base64.StdEncoding.EncodeToString([]byte("hi"))
	orch.handleGenesisUploadChunk(map[string]any{"genesisId": "../escape", "fileId": "f1", "fileName": "a.txt", "totalSize": float64(2), "chunkIndex": float64(0), "totalChunks": float64(1), "dataBase64": b64})
	orch.handleGenesisUploadChunk(map[string]any{"genesisId": "gen_ok_1", "fileId": "f1", "fileName": "a.txt", "totalSize": float64(2), "chunkIndex": float64(0), "totalChunks": float64(1), "dataBase64": b64})
	mu.Lock()
	if len(envs) < 2 || envs[0].Body["ok"] != false || envs[1].Body["ok"] != true || envs[1].Body["done"] != true {
		mu.Unlock()
		t.Fatalf("upload ack mismatch: %+v", envs)
	}
	mu.Unlock()
	// 2. Single-flight conflict & cancel
	runCtx, runCancel := context.WithCancel(context.Background())
	orch.genesisMu.Lock()
	orch.activeGenesis = &activeGenesisSession{genesisID: "gen_busy", mode: "create", running: true, cancel: runCancel}
	orch.genesisMu.Unlock()
	orch.handleGenesisStart(map[string]any{"genesisId": "gen_second", "prompt": "build reviewer"})
	orch.handleGenesisCancel(map[string]any{"genesisId": "gen_busy"})
	if runCtx.Err() == nil {
		t.Fatalf("expected handleGenesisCancel to cancel active context")
	}
	// 3. resolveGenesisEngine priority
	orch.mu.Lock()
	orch.lastEngines = []protocol.EngineStatus{{Engine: protocol.EngineCodex, LoggedIn: true}}
	orch.mu.Unlock()
	if orch.resolveGenesisEngine(protocol.EngineCodex, false) != protocol.EngineCodex || orch.resolveGenesisEngine(protocol.EngineAntigravity, false) != protocol.EngineCodex {
		t.Fatalf("resolveGenesisEngine priority mismatch")
	}
	// 4. invokeEngineIsolated: ReadOnly + IsolatedServer + auto-deny + empty/cancel errors
	reply, err := orch.invokeEngineIsolated(context.Background(), protocol.EngineClaude, "sys", "usr")
	if err != nil || reply != `{"ok":true}` || isoDrv.lastOpts.Permission != protocol.PermissionReadOnly || !isoDrv.lastOpts.IsolatedServer || len(isoDrv.deniedReqs) != 1 {
		t.Fatalf("invokeEngineIsolated mismatch: reply=%q err=%v opts=%+v denied=%v", reply, err, isoDrv.lastOpts, isoDrv.deniedReqs)
	}
	isoDrv.setScript([]protocol.AgentEvent{{Kind: "turn.completed", Status: "completed"}}, false)
	if _, err := orch.invokeEngineIsolated(context.Background(), protocol.EngineClaude, "sys", "usr"); err == nil {
		t.Fatalf("expected error on empty isolated response")
	}
	isoDrv.setScript(nil, true)
	cCtx, cCancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
	defer cCancel()
	if _, err := orch.invokeEngineIsolated(cCtx, protocol.EngineClaude, "sys", "usr"); err == nil {
		t.Fatalf("expected cancel error on blocked isolated session")
	}
	// 5. handleGenesisConfirm without draft & field helpers
	orch.handleGenesisConfirm(map[string]any{"genesisId": "gen_missing"})
	mu.Lock()
	last := envs[len(envs)-1]
	mu.Unlock()
	if last.Type != "agent.genesis.confirmed" || last.Body["ok"] != false || strField(nil, "k") != "" || int64Field(nil, "k") != 0 || int64Field(map[string]any{"n": json.Number("42")}, "n") != 42 || int64Field(map[string]any{"n": "bad"}, "n") != 0 {
		t.Fatalf("confirm/helper mismatch: %+v", last)
	}
}
