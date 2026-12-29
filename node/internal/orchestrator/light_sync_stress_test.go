package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/connector"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type capturedWSFrame struct {
	Raw []byte
	Env protocol.Envelope
}

// testWSRelay is an in-process real WebSocket relay mirroring relay/internal/relay/hub.go
// (RFC 6455 1009 CloseMessageTooBig enforcement, single-writer loop, and full frame capture).
type testWSRelay struct {
	server          *httptest.Server
	readLimit       int64
	hostConnects    atomic.Int32
	hostDisconnects atomic.Int32
	connReadyCh     chan int32

	mu       sync.Mutex
	hostConn *websocket.Conn
	hostSend chan []byte
	frames   chan capturedWSFrame
}

func newTestWSRelay(t *testing.T, readLimit int64) *testWSRelay {
	t.Helper()
	if readLimit <= 0 {
		readLimit = 16 << 20
	}
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	r := &testWSRelay{
		readLimit:   readLimit,
		connReadyCh: make(chan int32, 16),
		frames:      make(chan capturedWSFrame, 512),
	}
	r.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		ws, err := upgrader.Upgrade(w, req, nil)
		if err != nil {
			return
		}
		sendCh := make(chan []byte, 128)
		stopCh := make(chan struct{})
		writerDone := make(chan struct{})
		var closePayloadMu sync.Mutex
		var closePayload []byte
		var stopOnce sync.Once
		stop := func(payload []byte) {
			stopOnce.Do(func() {
				closePayloadMu.Lock()
				closePayload = payload
				closePayloadMu.Unlock()
				close(stopCh)
			})
		}

		r.mu.Lock()
		r.hostConn = ws
		r.hostSend = sendCh
		r.mu.Unlock()
		n := r.hostConnects.Add(1)
		select {
		case r.connReadyCh <- n:
		default:
		}

		go func() {
			defer close(writerDone)
			for {
				select {
				case <-stopCh:
					closePayloadMu.Lock()
					cp := closePayload
					closePayloadMu.Unlock()
					if len(cp) > 0 {
						_ = ws.WriteControl(websocket.CloseMessage, cp, time.Now().Add(2*time.Second))
						if tc, ok := ws.UnderlyingConn().(*net.TCPConn); ok {
							_ = tc.CloseWrite()
						}
						time.Sleep(30 * time.Millisecond)
					}
					_ = ws.Close()
					return
				case msg := <-sendCh:
					_ = ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
					if err := ws.WriteMessage(websocket.TextMessage, msg); err != nil {
						_ = ws.Close()
						return
					}
				}
			}
		}()

		defer func() {
			stop(nil)
			<-writerDone
			r.mu.Lock()
			if r.hostConn == ws {
				r.hostConn = nil
				r.hostSend = nil
			}
			r.mu.Unlock()
			r.hostDisconnects.Add(1)
		}()

		for {
			raw, rerr := readWSMessageWithLimit(ws, r.readLimit)
			if rerr != nil {
				if errors.Is(rerr, websocket.ErrReadLimit) {
					stop(websocket.FormatCloseMessage(websocket.CloseMessageTooBig, "frame_limit_exceeded"))
				}
				return
			}
			var env protocol.Envelope
			_ = json.Unmarshal(raw, &env)
			select {
			case r.frames <- capturedWSFrame{Raw: raw, Env: env}:
			default:
			}
		}
	}))
	t.Cleanup(r.server.Close)
	return r
}

func readWSMessageWithLimit(conn *websocket.Conn, limit int64) ([]byte, error) {
	_, reader, err := conn.NextReader()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		return io.ReadAll(reader)
	}
	msg, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(msg)) > limit {
		return nil, websocket.ErrReadLimit
	}
	return msg, nil
}

func (r *testWSRelay) waitForHostConnect(t *testing.T, want int32, timeout time.Duration) {
	t.Helper()
	deadline := time.After(timeout)
	for {
		if r.hostConnects.Load() >= want {
			return
		}
		select {
		case n := <-r.connReadyCh:
			if n >= want {
				return
			}
		case <-deadline:
			t.Fatalf("timed out waiting for host connect #%d (got %d)", want, r.hostConnects.Load())
		}
	}
}

func (r *testWSRelay) sendToHost(t *testing.T, env protocol.Envelope) {
	t.Helper()
	b, err := json.Marshal(env)
	if err != nil {
		t.Fatalf("marshal env: %v", err)
	}
	r.mu.Lock()
	ch := r.hostSend
	r.mu.Unlock()
	if ch == nil {
		t.Fatal("host not connected")
	}
	select {
	case ch <- b:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out sending to host")
	}
}

func (r *testWSRelay) waitForFrame(t *testing.T, timeout time.Duration, match func(protocol.Envelope) bool) capturedWSFrame {
	t.Helper()
	deadline := time.After(timeout)
	for {
		select {
		case f := <-r.frames:
			if match(f.Env) {
				return f
			}
		case <-deadline:
			t.Fatal("timed out waiting for matching WS frame")
		}
	}
}

func startOrchestratorWithRealWS(t *testing.T, hostID, dataDir, wsDir string, readLimit int64) (*Orchestrator, *testWSRelay, context.CancelFunc) {
	t.Helper()
	relay := newTestWSRelay(t, readLimit)
	var conn *connector.Connector
	orch := New(hostID, dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		if conn != nil {
			conn.SendEnvelope(env)
		}
	})
	orch.SetSyncMinInterval(0)

	ctx, cancel := context.WithCancel(context.Background())
	conn = connector.New(
		&config.NodeConfig{
			ServerURL:   relay.server.URL,
			HostID:      hostID,
			DeviceToken: "tok_stress",
		},
		func() {
			orch.ResetSyncThrottle()
		},
		func(raw []byte) {
			orch.HandleIncoming(ctx, raw)
		},
	)
	conn.SetOnRapidKick(func(reason string) {
		orch.EnableEmergencyLightSync(reason)
	})

	runDone := make(chan struct{})
	go func() {
		defer close(runDone)
		_ = conn.Run(ctx)
	}()

	cleanup := func() {
		cancel()
		select {
		case <-runDone:
		case <-time.After(3 * time.Second):
		}
		_ = orch.Close()
	}
	t.Cleanup(cleanup)

	relay.waitForHostConnect(t, 1, 5*time.Second)
	return orch, relay, cancel
}

func TestLightSync_50Threads10kMessages20MBStepsRealWS(t *testing.T) {
	started := time.Now()
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	// 1. Seed SQLite with 50 threads, 10,000 messages (200/thread), and ~20 MB of steps JSON via fast batch tx.
	seedStore, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("storage.Open: %v", err)
	}
	const (
		numThreads       = 50
		msgsPerThread    = 200
		totalMessagesExp = numThreads * msgsPerThread
	)
	stepPayload := fmt.Sprintf(
		`[{"id":"s1","name":"read_file","summary":"%s","status":"done","ts":1700000001},{"id":"s2","name":"grep_search","summary":"%s","status":"done","ts":1700000002},{"id":"s3","name":"run_test","summary":"%s","status":"done","ts":1700000003}]`,
		strings.Repeat("a", 650),
		strings.Repeat("b", 650),
		strings.Repeat("c", 650),
	)
	if len(stepPayload)*totalMessagesExp < 20<<20 {
		t.Fatalf("expected >= 20 MiB total steps payload, got %d bytes", len(stepPayload)*totalMessagesExp)
	}

	batch := make([]storage.MessageRow, 0, totalMessagesExp)
	for ti := 0; ti < numThreads; ti++ {
		tid := fmt.Sprintf("th_%02d", ti)
		if err := seedStore.SaveThread(storage.ThreadRow{
			ID:            tid,
			Type:          "group",
			Name:          fmt.Sprintf("Stress Thread %02d", ti),
			Members:       []string{"agent-1", "agent-2"},
			LeadAgentID:   "agent-1",
			WorkspacePath: wsDir,
		}); err != nil {
			t.Fatalf("SaveThread %s: %v", tid, err)
		}
		for mi := 0; mi < msgsPerThread; mi++ {
			txt := fmt.Sprintf("Thread %02d message #%03d concise summary", ti, mi)
			if mi == msgsPerThread-1 {
				txt = fmt.Sprintf("Thread %02d final conclusion line\n<!--MUSEDESK_DETAILS-->\n%s", ti, strings.Repeat("hidden-details-", 40))
			}
			batch = append(batch, storage.MessageRow{
				ThreadID: tid,
				From:     "agent-1",
				Engine:   "claude",
				Text:     txt,
				Steps:    stepPayload,
				TS:       int64(1700000000000 + ti*1000 + mi),
			})
		}
	}
	if err := seedStore.BatchAppendMessages(batch); err != nil {
		t.Fatalf("BatchAppendMessages: %v", err)
	}
	_ = seedStore.Close()
	t.Logf("seeded %d threads, %d messages, %.2f MiB steps in %s",
		numThreads, len(batch), float64(len(stepPayload)*len(batch))/(1024*1024), time.Since(started))

	// 2. Wire real Orchestrator + Connector + httptest WS relay.
	orch, relay, _ := startOrchestratorWithRealWS(t, "hst_50x200", dataDir, wsDir, 16<<20)

	// 3. Send host.sync with capabilities: ["paged_history_v1"].
	relay.sendToHost(t, protocol.Envelope{
		V:    1,
		Type: "host.sync",
		Body: map[string]any{
			"capabilities": []string{"paged_history_v1"},
		},
	})
	stateFrame := relay.waitForFrame(t, 5*time.Second, func(env protocol.Envelope) bool {
		return env.Type == "host.state"
	})
	t.Logf("50-thread/10k-message/20MB-steps host.state raw WS frame size = %d bytes (%.2f KiB)",
		len(stateFrame.Raw), float64(len(stateFrame.Raw))/1024)

	const maxExpectedHostStateBytes = 150 << 10 // 153,600 bytes
	if len(stateFrame.Raw) >= maxExpectedHostStateBytes {
		t.Fatalf("expected host.state raw WS frame < %d bytes, got %d bytes", maxExpectedHostStateBytes, len(stateFrame.Raw))
	}
	if disconnects := relay.hostDisconnects.Load(); disconnects != 0 {
		t.Fatalf("expected 0 disconnects, got %d", disconnects)
	}
	if paged, _ := stateFrame.Env.Body["historyPaged"].(bool); !paged {
		t.Fatalf("expected host.state body.historyPaged=true, got %v", stateFrame.Env.Body["historyPaged"])
	}
	rawThreads, _ := stateFrame.Env.Body["threads"].([]any)
	if len(rawThreads) != numThreads {
		t.Fatalf("expected %d threads in host.state, got %d", numThreads, len(rawThreads))
	}
	for _, rt := range rawThreads {
		tm, _ := rt.(map[string]any)
		msgs, _ := tm["messages"].([]any)
		if len(msgs) != 0 {
			t.Fatalf("expected empty messages slice in paged host.state for thread %v, got %d", tm["id"], len(msgs))
		}
		if hp, _ := tm["historyPaged"].(bool); !hp {
			t.Fatalf("expected thread %v historyPaged=true", tm["id"])
		}
		if tot, _ := tm["totalMessages"].(float64); int(tot) != msgsPerThread {
			t.Fatalf("expected thread %v totalMessages=%d, got %v", tm["id"], msgsPerThread, tm["totalMessages"])
		}
		if preview, _ := tm["lastMessagePreview"].(string); strings.Contains(preview, "MUSEDESK_DETAILS") || strings.Contains(preview, "hidden-details") || utf8.RuneCountInString(preview) > 160 {
			t.Fatalf("invalid lastMessagePreview for thread %v: %q", tm["id"], preview)
		}
	}

	// 4. Page backward across full 200-message thread th_00 via beforeId.
	const targetThread = "th_00"
	var collected []MessageRecord
	seenIDs := map[int64]bool{}
	var beforeID int64
	pageNum := 0
	for {
		reqID := fmt.Sprintf("req_page_%d", pageNum)
		relay.sendToHost(t, protocol.Envelope{
			V:        1,
			Type:     "thread.messages.fetch",
			ThreadID: targetThread,
			Body: map[string]any{
				"requestId": reqID,
				"threadId":  targetThread,
				"beforeId":  beforeID,
				"limit":     40,
			},
		})
		pageFrame := relay.waitForFrame(t, 5*time.Second, func(env protocol.Envelope) bool {
			return env.Type == "thread.messages.page" && env.Body["requestId"] == reqID
		})
		if len(pageFrame.Raw) > maxMessagesPageBytes {
			t.Fatalf("page %d exceeded 512 KiB cap: %d bytes", pageNum, len(pageFrame.Raw))
		}
		var pageBody struct {
			Mode          string          `json:"mode"`
			Messages      []MessageRecord `json:"messages"`
			TotalMessages int             `json:"totalMessages"`
			HasMoreBefore bool            `json:"hasMoreBefore"`
			OldestID      int64           `json:"oldestId"`
			NewestID      int64           `json:"newestId"`
		}
		bodyBytes, _ := json.Marshal(pageFrame.Env.Body)
		if err := json.Unmarshal(bodyBytes, &pageBody); err != nil {
			t.Fatalf("unmarshal page %d: %v", pageNum, err)
		}
		if pageBody.TotalMessages != msgsPerThread {
			t.Fatalf("page %d totalMessages=%d want %d", pageNum, pageBody.TotalMessages, msgsPerThread)
		}
		if len(pageBody.Messages) == 0 {
			t.Fatalf("page %d returned empty messages", pageNum)
		}
		for i, m := range pageBody.Messages {
			if m.ID <= 0 {
				t.Fatalf("page %d msg[%d] missing ID", pageNum, i)
			}
			if m.Steps != "" {
				t.Fatalf("page %d msg %d expected stripped steps, got len=%d", pageNum, m.ID, len(m.Steps))
			}
			if m.StepCount != 3 {
				t.Fatalf("page %d msg %d expected stepCount=3, got %d", pageNum, m.ID, m.StepCount)
			}
			if seenIDs[m.ID] {
				t.Fatalf("duplicate message ID %d across pages", m.ID)
			}
			seenIDs[m.ID] = true
			if i > 0 && m.ID <= pageBody.Messages[i-1].ID {
				t.Fatalf("page %d not ascending: %d <= %d", pageNum, m.ID, pageBody.Messages[i-1].ID)
			}
		}
		collected = append(pageBody.Messages, collected...)
		pageNum++
		if !pageBody.HasMoreBefore {
			break
		}
		beforeID = pageBody.OldestID
	}
	if len(collected) != msgsPerThread {
		t.Fatalf("expected %d unique recovered messages, got %d", msgsPerThread, len(collected))
	}
	for i := 1; i < len(collected); i++ {
		if collected[i].ID <= collected[i-1].ID {
			t.Fatalf("recovered messages out of order at %d: %d <= %d", i, collected[i].ID, collected[i-1].ID)
		}
	}

	// 5. Append 3 new messages and catch up via afterId.
	newestID := collected[len(collected)-1].ID
	var appendedIDs []int64
	for i := 0; i < 3; i++ {
		id := orch.appendMessage(targetThread, MessageRecord{
			From: "user",
			Text: fmt.Sprintf("live-catchup-%d", i),
			TS:   time.Now().UnixMilli() + int64(i),
		})
		if id <= newestID {
			t.Fatalf("expected appended message ID > %d, got %d", newestID, id)
		}
		appendedIDs = append(appendedIDs, id)
	}
	relay.sendToHost(t, protocol.Envelope{
		V:        1,
		Type:     "thread.messages.fetch",
		ThreadID: targetThread,
		Body: map[string]any{
			"requestId": "req_after",
			"threadId":  targetThread,
			"afterId":   newestID,
			"limit":     30,
		},
	})
	afterFrame := relay.waitForFrame(t, 5*time.Second, func(env protocol.Envelope) bool {
		return env.Type == "thread.messages.page" && env.Body["requestId"] == "req_after"
	})
	var afterBody struct {
		Mode          string          `json:"mode"`
		Messages      []MessageRecord `json:"messages"`
		HasMoreBefore bool            `json:"hasMoreBefore"`
	}
	afterBytes, _ := json.Marshal(afterFrame.Env.Body)
	_ = json.Unmarshal(afterBytes, &afterBody)
	if afterBody.Mode != "after" || afterBody.HasMoreBefore || len(afterBody.Messages) != 3 {
		t.Fatalf("unexpected afterId response: mode=%q hasMore=%v len=%d", afterBody.Mode, afterBody.HasMoreBefore, len(afterBody.Messages))
	}
	for i, m := range afterBody.Messages {
		if m.ID != appendedIDs[i] || m.Text != fmt.Sprintf("live-catchup-%d", i) {
			t.Fatalf("afterId msg[%d] mismatch: got id=%d text=%q want id=%d", i, m.ID, m.Text, appendedIDs[i])
		}
	}

	// 6. Lazy-fetch full steps JSON on demand via message.steps.fetch.
	sampleMsgID := collected[42].ID
	relay.sendToHost(t, protocol.Envelope{
		V:        1,
		Type:     "message.steps.fetch",
		ThreadID: targetThread,
		Body: map[string]any{
			"requestId": "req_steps_1",
			"threadId":  targetThread,
			"messageId": sampleMsgID,
		},
	})
	stepsFrame := relay.waitForFrame(t, 5*time.Second, func(env protocol.Envelope) bool {
		return env.Type == "message.steps.result" && env.Body["requestId"] == "req_steps_1"
	})
	if ok, _ := stepsFrame.Env.Body["ok"].(bool); !ok {
		t.Fatalf("expected message.steps.result ok=true, got %+v", stepsFrame.Env.Body)
	}
	if gotSteps, _ := stepsFrame.Env.Body["steps"].(string); gotSteps != stepPayload {
		t.Fatalf("steps mismatch: got len=%d want len=%d", len(gotSteps), len(stepPayload))
	}

	// Verify cross-thread isolation on message.steps.fetch.
	relay.sendToHost(t, protocol.Envelope{
		V:        1,
		Type:     "message.steps.fetch",
		ThreadID: "th_01",
		Body: map[string]any{
			"requestId": "req_steps_cross",
			"threadId":  "th_01",
			"messageId": sampleMsgID,
		},
	})
	crossFrame := relay.waitForFrame(t, 5*time.Second, func(env protocol.Envelope) bool {
		return env.Type == "message.steps.result" && env.Body["requestId"] == "req_steps_cross"
	})
	if ok, _ := crossFrame.Env.Body["ok"].(bool); ok {
		t.Fatalf("expected cross-thread message.steps.fetch to fail, got ok=true")
	}

	if disconnects := relay.hostDisconnects.Load(); disconnects != 0 {
		t.Fatalf("expected 0 disconnects throughout entire stress test, got %d", disconnects)
	}
}

func TestLightSync_Close1009SelfHealAndRecovery(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	// Seed a thread whose legacy host.state (~160 KiB) exceeds the relay's 64 KiB read limit,
	// while its emergency_light metadata-only host.state (< 8 KiB) fits comfortably.
	seedStore, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("storage.Open: %v", err)
	}
	if err := seedStore.SaveThread(storage.ThreadRow{
		ID:            "th_oversize",
		Type:          "dm",
		Name:          "Oversize Legacy Thread",
		WorkspacePath: wsDir,
	}); err != nil {
		t.Fatalf("SaveThread: %v", err)
	}
	msgs := make([]storage.MessageRow, 16)
	for i := range msgs {
		msgs[i] = storage.MessageRow{
			ThreadID: "th_oversize",
			From:     "agent-1",
			Engine:   "claude",
			Text:     strings.Repeat("L", 10<<10), // 10 KiB each -> ~160 KiB total
			TS:       int64(1700000000000 + i),
		}
	}
	if err := seedStore.BatchAppendMessages(msgs); err != nil {
		t.Fatalf("BatchAppendMessages: %v", err)
	}
	_ = seedStore.Close()

	// Start real WS relay with 64 KiB read limit -> triggers RFC 6455 1009 on legacy host.state.
	orch, relay, _ := startOrchestratorWithRealWS(t, "hst_1009_heal", dataDir, wsDir, 64<<10)

	// Conn #1: send legacy host.sync (no capabilities) -> triggers 1009 CloseMessageTooBig from relay.
	relay.sendToHost(t, protocol.Envelope{
		V:    1,
		Type: "host.sync",
		Body: map[string]any{},
	})

	// Connector must detect 1009, invoke EnableEmergencyLightSync("close_1009"), and reconnect as Conn #2.
	relay.waitForHostConnect(t, 2, 5*time.Second)

	active, reason := orch.IsEmergencyLightSyncActive()
	if !active || reason != "close_1009" {
		t.Fatalf("expected emergency light sync active (reason=close_1009), got active=%v reason=%q", active, reason)
	}

	// Conn #2: send legacy host.sync again -> emergency_light metadata-only host.state succeeds with no 1009!
	relay.sendToHost(t, protocol.Envelope{
		V:    1,
		Type: "host.sync",
		Body: map[string]any{},
	})
	recoveredFrame := relay.waitForFrame(t, 5*time.Second, func(env protocol.Envelope) bool {
		return env.Type == "host.state"
	})
	if mode, _ := recoveredFrame.Env.Body["syncMode"].(string); mode != "emergency_light" {
		t.Fatalf("expected syncMode=emergency_light after 1009 recovery, got %q", mode)
	}
	if len(recoveredFrame.Raw) >= 64<<10 {
		t.Fatalf("expected recovered host.state < 64 KiB, got %d bytes", len(recoveredFrame.Raw))
	}

	// Verify connection stays stable without looping.
	time.Sleep(250 * time.Millisecond)
	if connects := relay.hostConnects.Load(); connects != 2 {
		t.Fatalf("expected stable recovery with exactly 2 connections (no reconnect loop), got %d", connects)
	}
}

func TestLightSync_ConcurrentHostSyncStormCoalesces(t *testing.T) {
	tmp := t.TempDir()
	var mu sync.Mutex
	var emissions []protocol.Envelope
	orch := New("hst_storm", tmp, tmp, nil, nil, func(env protocol.Envelope) {
		if env.Type == "host.state" {
			mu.Lock()
			emissions = append(emissions, env)
			mu.Unlock()
		}
	})
	defer func() { _ = orch.Close() }()
	orch.SetSyncMinInterval(80 * time.Millisecond)

	rawReq, err := json.Marshal(protocol.Envelope{
		V:    1,
		Type: "host.sync",
		Body: map[string]any{
			"capabilities": []string{"paged_history_v1"},
		},
	})
	if err != nil {
		t.Fatalf("marshal host.sync: %v", err)
	}

	const stormCount = 10
	startCh := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(stormCount)
	for i := 0; i < stormCount; i++ {
		go func() {
			defer wg.Done()
			<-startCh
			orch.HandleIncoming(context.Background(), rawReq)
		}()
	}
	close(startCh)
	wg.Wait()

	// Wait for coalesced trailing emission to settle.
	time.Sleep(200 * time.Millisecond)

	mu.Lock()
	got := append([]protocol.Envelope(nil), emissions...)
	mu.Unlock()

	if len(got) < 1 || len(got) > 2 {
		t.Fatalf("expected 10 concurrent host.sync calls to coalesce into 1-2 emissions, got %d", len(got))
	}
	for i, env := range got {
		if paged, _ := env.Body["historyPaged"].(bool); !paged {
			t.Fatalf("emission[%d] missing historyPaged=true: %+v", i, env.Body)
		}
	}
}

func TestLightSync_500KiBGiantMessageBoundaryAndBodyFetch(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	orch, relay, _ := startOrchestratorWithRealWS(t, "hst_giant", dataDir, wsDir, 16<<20)

	orch.mu.Lock()
	th := &ThreadRecord{
		ID:            "th_giant",
		Type:          "dm",
		Name:          "Giant Message Thread",
		WorkspacePath: wsDir,
		NativeRefs:    map[string]string{},
		SyncedCounts:  map[string]int{},
	}
	orch.threads[th.ID] = th
	orch.persistThreadLocked(th)
	orch.mu.Unlock()

	// Build an exact 500 KiB multi-byte UTF-8 message body.
	unit := "巨型日志数据测试-GiantPayload-"
	giantBody := strings.Repeat(unit, (500<<10)/len(unit)+1)
	giantBody = truncateUTF8Bytes(giantBody, 500<<10)
	if len(giantBody) < (500<<10)-16 {
		t.Fatalf("unexpected giantBody len=%d", len(giantBody))
	}

	orch.appendMessage("th_giant", MessageRecord{From: "user", Text: "short before", TS: 1000})
	giantID := orch.appendMessage("th_giant", MessageRecord{From: "agent-1", Engine: protocol.EngineClaude, Text: giantBody, TS: 2000})
	orch.appendMessage("th_giant", MessageRecord{From: "user", Text: "short after", TS: 3000})
	if giantID <= 0 {
		t.Fatalf("expected valid giant message ID, got %d", giantID)
	}

	// 1. Fetch page via thread.messages.fetch -> giant message truncated <= 64 KiB, page <= 512 KiB.
	relay.sendToHost(t, protocol.Envelope{
		V:        1,
		Type:     "thread.messages.fetch",
		ThreadID: "th_giant",
		Body: map[string]any{
			"requestId": "req_giant_page",
			"threadId":  "th_giant",
			"limit":     30,
		},
	})
	pageFrame := relay.waitForFrame(t, 5*time.Second, func(env protocol.Envelope) bool {
		return env.Type == "thread.messages.page" && env.Body["requestId"] == "req_giant_page"
	})
	if len(pageFrame.Raw) > maxMessagesPageBytes {
		t.Fatalf("expected page frame <= 512 KiB, got %d bytes", len(pageFrame.Raw))
	}

	var pageBody struct {
		Messages []MessageRecord `json:"messages"`
	}
	b, _ := json.Marshal(pageFrame.Env.Body)
	if err := json.Unmarshal(b, &pageBody); err != nil {
		t.Fatalf("unmarshal giant page: %v", err)
	}
	var foundGiant *MessageRecord
	for i := range pageBody.Messages {
		if pageBody.Messages[i].ID == giantID {
			foundGiant = &pageBody.Messages[i]
			break
		}
	}
	if foundGiant == nil {
		t.Fatalf("giant message %d missing from page", giantID)
	}
	if !foundGiant.TextTruncated {
		t.Fatal("expected giant message textTruncated=true")
	}
	if len(foundGiant.Text) > maxPageMessageTextBytes {
		t.Fatalf("expected truncated text <= %d bytes, got %d", maxPageMessageTextBytes, len(foundGiant.Text))
	}
	if !utf8.ValidString(foundGiant.Text) {
		t.Fatal("truncated giant text is not valid UTF-8")
	}

	// 2. Fetch full body via message.body.fetch -> exact 500 KiB body returned cleanly!
	relay.sendToHost(t, protocol.Envelope{
		V:        1,
		Type:     "message.body.fetch",
		ThreadID: "th_giant",
		Body: map[string]any{
			"requestId": "req_giant_body",
			"threadId":  "th_giant",
			"messageId": giantID,
		},
	})
	bodyFrame := relay.waitForFrame(t, 5*time.Second, func(env protocol.Envelope) bool {
		return env.Type == "message.body.result" && env.Body["requestId"] == "req_giant_body"
	})
	if ok, _ := bodyFrame.Env.Body["ok"].(bool); !ok {
		t.Fatalf("expected message.body.result ok=true, got %+v", bodyFrame.Env.Body)
	}
	gotText, _ := bodyFrame.Env.Body["text"].(string)
	if gotText != giantBody {
		t.Fatalf("full body mismatch: got len=%d want len=%d", len(gotText), len(giantBody))
	}
}

func TestLightSync_LegacyCompatAndPageByteCapBoundary(t *testing.T) {
	tmp := t.TempDir()
	var mu sync.Mutex
	var lastState protocol.Envelope
	var pages []protocol.Envelope
	orch := New("hst_compat", tmp, tmp, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		switch env.Type {
		case "host.state":
			lastState = env
		case "thread.messages.page":
			pages = append(pages, env)
		}
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()
	orch.SetSyncMinInterval(0)

	orch.mu.Lock()
	th := &ThreadRecord{
		ID:            "th_cap",
		Type:          "dm",
		Name:          "Cap & Compat Thread",
		WorkspacePath: tmp,
		NativeRefs:    map[string]string{},
		SyncedCounts:  map[string]int{},
	}
	orch.threads[th.ID] = th
	orch.persistThreadLocked(th)
	orch.mu.Unlock()

	// Insert 12 messages of 60 KiB each (~720 KiB total > 512 KiB page cap) to exercise byte-cap pagination.
	const totalMsgs = 12
	bigChunk := strings.Repeat("Z", 60<<10)
	for i := 0; i < totalMsgs; i++ {
		orch.appendMessage("th_cap", MessageRecord{
			From: "agent-1",
			Text: fmt.Sprintf("m%02d-%s", i, bigChunk),
			TS:   int64(1000 + i),
		})
	}

	// 1. Legacy host.sync (no capabilities) MUST still receive compacted inline messages.
	legacyReq, _ := json.Marshal(protocol.Envelope{V: 1, Type: "host.sync", Body: map[string]any{}})
	orch.HandleIncoming(context.Background(), legacyReq)
	mu.Lock()
	legacyState := lastState
	mu.Unlock()
	if paged, _ := legacyState.Body["historyPaged"].(bool); paged {
		t.Fatal("expected legacy host.sync NOT to set historyPaged=true")
	}
	legacyThreads, _ := legacyState.Body["threads"].([]*ThreadRecord)
	if len(legacyThreads) != 1 || len(legacyThreads[0].Messages) != totalMsgs {
		t.Fatalf("expected legacy host.state to include all %d inline messages, got %d", totalMsgs, len(legacyThreads[0].Messages))
	}

	// 2. Paged host.sync (capabilities: ["paged_history_v1"]) receives empty messages slice + metadata.
	pagedReq, _ := json.Marshal(protocol.Envelope{
		V:    1,
		Type: "host.sync",
		Body: map[string]any{"capabilities": []string{"paged_history_v1"}},
	})
	orch.HandleIncoming(context.Background(), pagedReq)
	mu.Lock()
	pagedState := lastState
	mu.Unlock()
	if paged, _ := pagedState.Body["historyPaged"].(bool); !paged {
		t.Fatal("expected paged host.sync to set historyPaged=true")
	}
	pagedThreads, _ := pagedState.Body["threads"].([]*ThreadRecord)
	if len(pagedThreads) != 1 || len(pagedThreads[0].Messages) != 0 || !pagedThreads[0].HasMoreBefore || pagedThreads[0].TotalMessages != totalMsgs {
		t.Fatalf("unexpected paged thread metadata: %+v", pagedThreads[0])
	}

	// 3. Page backward with limit=30 -> 512 KiB byte cap MUST split into multiple pages with 0 gaps & 0 dups.
	var collected []MessageRecord
	var beforeID int64
	pageCount := 0
	for {
		orch.handleThreadMessagesFetch(protocol.Envelope{
			V:        1,
			Type:     "thread.messages.fetch",
			ThreadID: "th_cap",
			Body: map[string]any{
				"requestId": fmt.Sprintf("cap_%d", pageCount),
				"threadId":  "th_cap",
				"beforeId":  beforeID,
				"limit":     30,
			},
		})
		mu.Lock()
		env := pages[len(pages)-1]
		mu.Unlock()
		rawEnv, _ := json.Marshal(env)
		if len(rawEnv) > maxMessagesPageBytes {
			t.Fatalf("page %d exceeded 512 KiB cap: %d bytes", pageCount, len(rawEnv))
		}
		msgs, _ := env.Body["messages"].([]MessageRecord)
		hasMore, _ := env.Body["hasMoreBefore"].(bool)
		oldestID, _ := env.Body["oldestId"].(int64)
		if len(msgs) == 0 {
			t.Fatalf("page %d empty", pageCount)
		}
		collected = append(msgs, collected...)
		pageCount++
		if !hasMore {
			break
		}
		beforeID = oldestID
	}
	if pageCount < 2 {
		t.Fatalf("expected 720 KiB of messages to split into >= 2 pages under 512 KiB cap, got %d", pageCount)
	}
	if len(collected) != totalMsgs {
		t.Fatalf("expected all %d messages recovered across byte-capped pages, got %d", totalMsgs, len(collected))
	}
	for i := 1; i < len(collected); i++ {
		if collected[i].ID <= collected[i-1].ID {
			t.Fatalf("byte-capped pages out of order at %d: %d <= %d", i, collected[i].ID, collected[i-1].ID)
		}
	}

	// 4. P2-1: Subsequent internal handleSync(ctx) without explicit caps preserves lastClientPaged=true.
	orch.handleSync(context.Background())
	mu.Lock()
	internalSyncEnv := lastState
	mu.Unlock()
	if hp, _ := internalSyncEnv.Body["historyPaged"].(bool); !hp {
		t.Fatalf("expected internal handleSync to reuse lastClientPaged=true, got historyPaged=%v", hp)
	}

	// 5. P2-2: afterId catch-up returns hasMoreAfter=true when > limit rows exist.
	orch.handleThreadMessagesFetch(protocol.Envelope{
		V:        1,
		Type:     "thread.messages.fetch",
		ThreadID: "th_cap",
		Body: map[string]any{
			"requestId": "after_more",
			"threadId":  "th_cap",
			"afterId":   collected[0].ID,
			"limit":     5,
		},
	})
	mu.Lock()
	afterEnv := pages[len(pages)-1]
	mu.Unlock()
	if hasMoreAfter, _ := afterEnv.Body["hasMoreAfter"].(bool); !hasMoreAfter {
		t.Fatalf("expected hasMoreAfter=true when >5 rows remain after cursor, got %+v", afterEnv.Body)
	}
}
