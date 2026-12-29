package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
)

type activeGenesisSession struct {
	genesisID string
	mode      string
	engine    protocol.EngineID
	running   bool
	lastEvent *genesis.Event
	draft     *genesis.Draft
	cancel    context.CancelFunc
	updatedAt time.Time
}

// SetGenesisInvoker overrides the local AI engine invoker used by genesis (for unit tests).
func (o *Orchestrator) SetGenesisInvoker(fn genesis.EngineInvoker) {
	o.genesisMu.Lock()
	o.genesisInvoker = fn
	o.genesisMu.Unlock()
}

// activeGenesisRunningCount returns the count of active local genesis runs
// (interactive UI session + in-flight batch forge items), preventing web self-upgrade
// from interrupting an in-flight genesis session.
func (o *Orchestrator) activeGenesisRunningCount() int {
	count := 0
	o.genesisMu.Lock()
	if o.activeGenesis != nil && o.activeGenesis.running {
		count++
	}
	o.genesisMu.Unlock()
	return count + o.activeGenesisBatchRunningCount()
}

func (o *Orchestrator) ensureGenesisUploadsLocked() *genesis.UploadManager {
	if o.genesisUploads == nil {
		tmpDir := filepath.Join(filepath.Dir(o.dataDir), "tmp", "genesis")
		if strings.TrimSpace(o.dataDir) == "" {
			tmpDir = filepath.Join(".", "tmp", "genesis")
		}
		o.genesisUploads = genesis.NewUploadManager(tmpDir)
	}
	return o.genesisUploads
}

func (o *Orchestrator) handleGenesisUploadChunk(body map[string]any) {
	in := genesis.UploadChunkInput{
		GenesisID:   strings.TrimSpace(strField(body, "genesisId")),
		FileID:      strings.TrimSpace(strField(body, "fileId")),
		FileName:    strField(body, "fileName"),
		TotalSize:   int64Field(body, "totalSize"),
		ChunkIndex:  int(int64Field(body, "chunkIndex")),
		TotalChunks: int(int64Field(body, "totalChunks")),
		DataBase64:  strField(body, "dataBase64"),
	}
	o.genesisMu.Lock()
	mgr := o.ensureGenesisUploadsLocked()
	o.genesisMu.Unlock()

	ack := mgr.AppendChunk(in)
	o.sendEnv("agent.genesis.uploadAck", "", "", map[string]any{
		"ok":            ack.OK,
		"genesisId":     ack.GenesisID,
		"fileId":        ack.FileID,
		"chunkIndex":    ack.ChunkIndex,
		"receivedBytes": ack.ReceivedBytes,
		"done":          ack.Done,
		"error":         ack.Error,
	})
}

func (o *Orchestrator) handleGenesisStart(body map[string]any) {
	genesisID := strings.TrimSpace(strField(body, "genesisId"))
	mode := strings.TrimSpace(strField(body, "mode"))
	if mode != genesis.ModeSpecialize {
		mode = genesis.ModeCreate
	}
	prompt := strings.TrimSpace(strField(body, "prompt"))
	reqEngine := protocol.EngineID(strings.ToLower(strings.TrimSpace(strField(body, "engine"))))
	locale := strings.TrimSpace(strField(body, "locale"))
	if locale == "" {
		locale = "zh-CN"
	}
	var fileIDs []string
	if rawList, ok := body["fileIds"].([]any); ok {
		for _, item := range rawList {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				fileIDs = append(fileIDs, strings.TrimSpace(s))
			}
		}
	}
	var basePreset *genesis.BasePresetInput
	if rawPreset, ok := body["basePreset"]; ok && rawPreset != nil {
		if rawBytes, err := json.Marshal(rawPreset); err == nil {
			var bp genesis.BasePresetInput
			if json.Unmarshal(rawBytes, &bp) == nil && (bp.PresetID != "" || bp.Name != "") {
				basePreset = &bp
			}
		}
	}

	if err := genesis.ValidateGenesisID(genesisID); err != nil {
		o.emitGenesisEvent(genesis.Event{
			GenesisID: genesisID,
			Mode:      mode,
			Act:       genesis.ActIdentity,
			Status:    genesis.StatusError,
			ErrorCode: "invalid_request",
			Message:   err.Error(),
		})
		return
	}
	if prompt == "" && len(fileIDs) == 0 {
		o.emitGenesisEvent(genesis.Event{
			GenesisID: genesisID,
			Mode:      mode,
			Act:       genesis.ActIdentity,
			Status:    genesis.StatusError,
			ErrorCode: "invalid_request",
			Message:   "prompt or local files required",
		})
		return
	}

	// Single-flight concurrency guard per host.
	o.genesisMu.Lock()
	if o.activeGenesis != nil && o.activeGenesis.running {
		cur := o.activeGenesis
		curID := cur.genesisID
		curAct := genesis.ActIdentity
		curProgress := 10
		if cur.lastEvent != nil {
			curAct = cur.lastEvent.Act
			curProgress = cur.lastEvent.Progress
		}
		o.genesisMu.Unlock()
		o.emitGenesisEvent(genesis.Event{
			GenesisID: curID,
			Mode:      cur.mode,
			Act:       curAct,
			Status:    genesis.StatusError,
			Progress:  curProgress,
			ErrorCode: "genesis_in_progress",
			Message:   "Another AI employee genesis is already running on this host",
		})
		return
	}
	// If there was a previous completed/stale unconfirmed genesis, clean up its temp files.
	mgr := o.ensureGenesisUploadsLocked()
	if o.activeGenesis != nil && o.activeGenesis.genesisID != "" && o.activeGenesis.genesisID != genesisID {
		mgr.Cleanup(o.activeGenesis.genesisID)
	}
	invoker := o.genesisInvoker
	o.genesisMu.Unlock()

	// Resolve ready engine (unless custom test invoker is installed).
	engineID := o.resolveGenesisEngine(reqEngine, invoker != nil)
	if engineID == "" {
		mgr.Cleanup(genesisID)
		o.emitGenesisEvent(genesis.Event{
			GenesisID: genesisID,
			Mode:      mode,
			Act:       genesis.ActIdentity,
			Status:    genesis.StatusError,
			ErrorCode: "no_ready_engine",
			Message:   "No ready local AI engine available on this host",
		})
		return
	}

	if invoker == nil {
		invoker = o.invokeEngineIsolated
	}

	runCtx, cancel := context.WithCancel(o.baseCtx)
	sess := &activeGenesisSession{
		genesisID: genesisID,
		mode:      mode,
		engine:    engineID,
		running:   true,
		cancel:    cancel,
		updatedAt: time.Now(),
	}
	o.genesisMu.Lock()
	o.activeGenesis = sess
	o.genesisMu.Unlock()

	files := mgr.ResolveFiles(genesisID, fileIDs)
	officialCatalog := o.listOfficialGenesisSkills()
	existingNames := o.listExistingAgentNames()

	go func() {
		defer cancel()
		startedAt := time.Now()
		draft, err := genesis.Run(runCtx, genesis.RunRequest{
			GenesisID:      genesisID,
			Mode:           mode,
			Prompt:         prompt,
			Engine:         engineID,
			Locale:         locale,
			BasePreset:     basePreset,
			Files:          files,
			OfficialSkills: officialCatalog,
			ExistingNames:  existingNames,
			Invoke:         invoker,
			OnEvent: func(ev genesis.Event) {
				evCopy := ev
				o.genesisMu.Lock()
				if o.activeGenesis == sess {
					sess.lastEvent = &evCopy
					sess.updatedAt = time.Now()
					if evCopy.Draft != nil {
						sess.draft = evCopy.Draft
					}
				}
				o.genesisMu.Unlock()
				o.emitGenesisEvent(ev)
			},
		})
		if err != nil && !errors.Is(err, context.Canceled) {
			slog.Warn("genesis run failed",
				"genesisId", genesisID,
				"mode", mode,
				"engine", engineID,
				"elapsedMs", time.Since(startedAt).Milliseconds(),
				"error", err.Error(),
			)
		}
		var emitFallbackErr bool
		o.genesisMu.Lock()
		if o.activeGenesis == sess {
			sess.running = false
			sess.updatedAt = time.Now()
			if err == nil && draft != nil {
				sess.draft = draft
			} else if err != nil && !errors.Is(err, context.Canceled) {
				if sess.lastEvent == nil || (sess.lastEvent.Status != genesis.StatusError && sess.lastEvent.Status != genesis.StatusCancelled) {
					emitFallbackErr = true
				}
			}
		}
		o.genesisMu.Unlock()
		if emitFallbackErr {
			o.emitGenesisEvent(genesis.Event{
				GenesisID: genesisID,
				Mode:      mode,
				Act:       genesis.ActIdentity,
				Status:    genesis.StatusError,
				Progress:  12,
				ElapsedMs: time.Since(startedAt).Milliseconds(),
				ErrorCode: genesis.ErrCodeAct1EngineError,
				Message:   err.Error(),
			})
		}
		// Clean up raw uploaded files as soon as extraction & genesis run finishes (whether success or error).
		mgr.Cleanup(genesisID)
	}()
}

func (o *Orchestrator) handleGenesisConfirm(body map[string]any) {
	genesisID := strings.TrimSpace(strField(body, "genesisId"))
	name := strings.TrimSpace(strField(body, "name"))
	role := strings.TrimSpace(strField(body, "role"))
	eng := protocol.EngineID(strings.ToLower(strings.TrimSpace(strField(body, "engine"))))
	wsPath := strings.TrimSpace(strField(body, "workspacePath"))
	greeting := strings.TrimSpace(strField(body, "greeting"))
	includeCustomSkill := true
	if v, ok := body["includeCustomSkill"].(bool); ok {
		includeCustomSkill = v
	}

	var parsedProfile *protocol.AgentProfile
	if rawProfile, hasProfile := body["profile"]; hasProfile {
		if p, ok := protocol.ParseAgentProfile(rawProfile); ok {
			parsedProfile = p
		}
	}

	o.genesisMu.Lock()
	sess := o.activeGenesis
	var draft *genesis.Draft
	if sess != nil && (genesisID == "" || sess.genesisID == genesisID) {
		draft = sess.draft
		if eng == "" {
			eng = sess.engine
		}
		if genesisID == "" {
			genesisID = sess.genesisID
		}
	}
	mgr := o.ensureGenesisUploadsLocked()
	o.genesisMu.Unlock()

	if draft == nil {
		o.sendEnv("agent.genesis.confirmed", "", "", map[string]any{
			"ok":        false,
			"genesisId": genesisID,
			"error":     "genesis draft not ready or already consumed",
		})
		return
	}

	if name == "" {
		name = draft.Name
	}
	if role == "" {
		role = draft.Role
	}
	if greeting == "" {
		greeting = draft.Greeting
	}
	if parsedProfile == nil {
		g := draft.Grad
		parsedProfile = &protocol.AgentProfile{
			PresetID:       draft.PresetID,
			Grad:           &g,
			Summary:        draft.Summary,
			Instructions:   draft.Instructions,
			Strengths:      draft.Strengths,
			ExamplePrompts: draft.ExamplePrompts,
			SkillRefs:      draft.SkillRefs,
		}
	} else {
		if parsedProfile.PresetID == "" && draft.PresetID != "" {
			parsedProfile.PresetID = draft.PresetID
		}
		if parsedProfile.Grad == nil {
			g := draft.Grad
			parsedProfile.Grad = &g
		}
	}

	// Ensure non-colliding employee name right before persisting.
	name = genesis.ResolveUniqueName(name, o.listExistingAgentNames())

	agent := o.CreateAgentWithOptions(CreateAgentOptions{
		Name:          name,
		Role:          role,
		Engine:        eng,
		WorkspacePath: wsPath,
		Profile:       parsedProfile,
		Greeting:      greeting,
	})
	if agent == nil {
		o.sendEnv("agent.genesis.confirmed", "", "", map[string]any{
			"ok":        false,
			"genesisId": genesisID,
			"error":     "failed to create agent",
		})
		return
	}

	var writtenSkill *skillhub.Skill
	if includeCustomSkill && draft.CustomSkill != nil && o.skills != nil && strings.TrimSpace(draft.CustomSkill.Markdown) != "" {
		sk, err := o.skills.WriteAgentSkill(agent.ID, draft.CustomSkill.SkillID, draft.CustomSkill.Markdown)
		if err == nil && sk != nil {
			writtenSkill = sk
			// Attach the newly persisted agent-exclusive skill ref and persist agent profile.
			o.mu.Lock()
			if liveAgent := o.agents[agent.ID]; liveAgent != nil {
				cp := protocol.CloneAgentProfile(liveAgent.Profile)
				if cp == nil {
					cp = &protocol.AgentProfile{}
				}
				cp.SkillRefs = append(cp.SkillRefs, protocol.SkillRef{
					ID:      sk.Name,
					Source:  "agent",
					Version: "1.0.0",
				})
				liveAgent.Profile = protocol.NormalizeAgentProfile(cp)
				o.persistAgentLocked(liveAgent)
				agentSnap := *liveAgent
				agentSnap.Profile = protocol.CloneAgentProfile(liveAgent.Profile)
				o.mu.Unlock()
				o.sendEnv("agent.updated", "dm-"+agent.ID, agent.ID, map[string]any{"agent": &agentSnap})
			} else {
				o.mu.Unlock()
			}
			o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
		}
	}

	o.genesisMu.Lock()
	if o.activeGenesis == sess {
		o.activeGenesis = nil
	}
	o.genesisMu.Unlock()
	mgr.Cleanup(genesisID)

	o.mu.Lock()
	var agentSnap *AgentRecord
	var threadSnap *ThreadRecord
	if a := o.agents[agent.ID]; a != nil {
		cp := *a
		cp.Profile = protocol.CloneAgentProfile(a.Profile)
		agentSnap = &cp
	}
	if t := o.threads["dm-"+agent.ID]; t != nil {
		cp := *t
		threadSnap = &cp
	}
	o.mu.Unlock()

	resp := map[string]any{
		"ok":        true,
		"genesisId": genesisID,
		"agent":     agentSnap,
		"thread":    threadSnap,
	}
	if writtenSkill != nil {
		resp["customSkill"] = writtenSkill
	}
	o.sendEnv("agent.genesis.confirmed", "dm-"+agent.ID, agent.ID, resp)
}

func (o *Orchestrator) handleGenesisCancel(body map[string]any) {
	genesisID := strings.TrimSpace(strField(body, "genesisId"))
	o.genesisMu.Lock()
	sess := o.activeGenesis
	var cancelFn context.CancelFunc
	targetID := genesisID
	if sess != nil && (genesisID == "" || sess.genesisID == genesisID) {
		cancelFn = sess.cancel
		targetID = sess.genesisID
		sess.running = false
		o.activeGenesis = nil
	}
	mgr := o.ensureGenesisUploadsLocked()
	o.genesisMu.Unlock()

	if cancelFn != nil {
		cancelFn()
	}
	if targetID != "" {
		mgr.Cleanup(targetID)
	}
	o.sendEnv("agent.genesis.cancelled", "", "", map[string]any{
		"ok":        true,
		"genesisId": targetID,
	})
}

func (o *Orchestrator) handleGenesisStatus() {
	o.genesisMu.Lock()
	sess := o.activeGenesis
	if sess == nil || sess.lastEvent == nil {
		o.genesisMu.Unlock()
		return
	}
	ev := *sess.lastEvent
	if sess.draft != nil {
		ev.Draft = sess.draft
	}
	o.genesisMu.Unlock()
	o.emitGenesisEvent(ev)
}

func (o *Orchestrator) emitGenesisEvent(ev genesis.Event) {
	raw, err := json.Marshal(ev)
	if err != nil {
		return
	}
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil {
		return
	}
	o.sendEnv("agent.genesis.event", "", "", body)
}

func (o *Orchestrator) resolveGenesisEngine(preferred protocol.EngineID, allowUnprobed bool) protocol.EngineID {
	o.mu.Lock()
	defer o.mu.Unlock()

	if preferred != "" {
		if _, ok := o.drivers[preferred]; ok && (allowUnprobed || o.isEngineReadyLocked(preferred)) {
			return preferred
		}
	}
	if best := o.pickBestReadyEngineLocked(); best != "" {
		return best
	}
	if allowUnprobed {
		if preferred != "" {
			return preferred
		}
		return protocol.EngineClaude
	}
	return ""
}

func (o *Orchestrator) isEngineReadyLocked(id protocol.EngineID) bool {
	for _, st := range o.lastEngines {
		if st.Engine == id && st.LoggedIn {
			return true
		}
	}
	return false
}

func (o *Orchestrator) pickBestReadyEngineLocked() protocol.EngineID {
	for _, id := range []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity} {
		if _, ok := o.drivers[id]; ok && o.isEngineReadyLocked(id) {
			return id
		}
	}
	for _, id := range o.customOrder {
		if _, ok := o.drivers[id]; ok && o.isEngineReadyLocked(id) {
			return id
		}
	}
	// Also scan lastEngines in case a driver was registered without customOrder.
	for _, st := range o.lastEngines {
		if st.LoggedIn {
			if _, ok := o.drivers[st.Engine]; ok {
				return st.Engine
			}
		}
	}
	return ""
}

// invokeEngineIsolated opens a single-use read-only, zero-tool isolated session on the local AI engine.
func (o *Orchestrator) invokeEngineIsolated(ctx context.Context, engineID protocol.EngineID, systemPrompt, userPrompt string) (string, error) {
	o.mu.Lock()
	drv := o.drivers[engineID]
	ws := o.defaultWorkspace
	o.mu.Unlock()
	if drv == nil {
		return "", fmt.Errorf("engine driver %q not available", engineID)
	}
	sess, err := drv.OpenSession(ctx, driver.SessionOptions{
		WorkspacePath:  ws,
		Permission:     protocol.PermissionReadOnly,
		SystemAppend:   systemPrompt,
		IsolatedServer: true,
	})
	if err != nil {
		return "", err
	}
	defer func() { _ = sess.Close() }()

	if err := sess.SendPrompt(ctx, userPrompt); err != nil {
		return "", err
	}

	var sb strings.Builder
	var lastErrMsg string
	events := sess.Events()
	for {
		select {
		case <-ctx.Done():
			_ = sess.Interrupt(context.Background())
			return sb.String(), ctx.Err()
		case ev, ok := <-events:
			if !ok {
				if sb.Len() > 0 {
					return sb.String(), nil
				}
				if lastErrMsg != "" {
					return "", fmt.Errorf("%s error: %s", engineID, lastErrMsg)
				}
				return "", fmt.Errorf("%s closed with empty response", engineID)
			}
			switch ev.Kind {
			case "permission.requested":
				if ev.RequestID != "" {
					_ = sess.AnswerPermission(ctx, ev.RequestID, false)
				}
			case "message.delta", "text.delta":
				if ev.Delta != "" {
					sb.WriteString(ev.Delta)
				}
			case "turn.completed":
				if ev.Status == "failed" || ev.Status == "interrupted" {
					if sb.Len() > 0 {
						return sb.String(), nil
					}
					if msg := strings.TrimSpace(ev.Message); msg != "" {
						return "", fmt.Errorf("%s turn %s: %s", engineID, ev.Status, msg)
					}
					if lastErrMsg != "" {
						return "", fmt.Errorf("%s turn %s: %s", engineID, ev.Status, lastErrMsg)
					}
					return "", fmt.Errorf("%s turn %s", engineID, ev.Status)
				}
				if sb.Len() == 0 {
					return "", fmt.Errorf("%s returned empty response", engineID)
				}
				return sb.String(), nil
			case "turn.failed", "error":
				if strings.TrimSpace(ev.Message) != "" {
					lastErrMsg = strings.TrimSpace(ev.Message)
				}
				if sb.Len() > 0 {
					return sb.String(), nil
				}
				return "", fmt.Errorf("%s error: %s", engineID, lastErrMsg)
			}
		}
	}
}

func (o *Orchestrator) listOfficialGenesisSkills() []genesis.OfficialSkillOption {
	if o.skills == nil {
		return nil
	}
	var out []genesis.OfficialSkillOption
	for _, sk := range o.skills.List() {
		if sk.Source != "official" {
			continue
		}
		display := sk.DisplayName
		if display == "" {
			display = sk.Name
		}
		out = append(out, genesis.OfficialSkillOption{
			ID:          sk.Name,
			DisplayName: display,
			Category:    sk.Category,
			Description: sk.Description,
		})
	}
	return out
}

func (o *Orchestrator) listExistingAgentNames() []string {
	o.mu.Lock()
	defer o.mu.Unlock()
	out := make([]string, 0, len(o.agents))
	for _, a := range o.agents {
		if a != nil && a.Name != "" {
			out = append(out, a.Name)
		}
	}
	return out
}

func strField(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	s, _ := m[key].(string)
	return s
}

func int64Field(m map[string]any, key string) int64 {
	if m == nil {
		return 0
	}
	switch v := m[key].(type) {
	case float64:
		return int64(v)
	case int64:
		return v
	case int:
		return int64(v)
	case json.Number:
		n, _ := v.Int64()
		return n
	default:
		return 0
	}
}
