package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) runActiveGenesisAsync(
	runCtx context.Context, cancel context.CancelFunc, sess *activeGenesisSession,
	mgr *genesis.UploadManager, p genesisStartParams, engineID protocol.EngineID, invoker genesis.EngineInvoker,
) {
	files := mgr.ResolveFiles(p.genesisID, p.fileIDs)
	officialCatalog := o.listOfficialGenesisSkills()
	existingNames := o.listExistingAgentNames()

	go func() {
		defer cancel()
		startedAt := time.Now()
		draft, err := genesis.Run(runCtx, genesis.RunRequest{
			GenesisID:      p.genesisID,
			Mode:           p.mode,
			Prompt:         p.prompt,
			Engine:         engineID,
			Locale:         p.locale,
			BasePreset:     p.basePreset,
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
			slog.Warn("genesis run failed", "genesisId", p.genesisID, "mode", p.mode, "engine", engineID, "elapsedMs", time.Since(startedAt).Milliseconds(), "error", err.Error())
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
				GenesisID: p.genesisID,
				Mode:      p.mode,
				Act:       genesis.ActIdentity,
				Status:    genesis.StatusError,
				Progress:  12,
				ElapsedMs: time.Since(startedAt).Milliseconds(),
				ErrorCode: genesis.ErrCodeAct1EngineError,
				Message:   err.Error(),
			})
		}
		// Clean up raw uploaded files as soon as extraction & genesis run finishes (whether success or error).
		mgr.Cleanup(p.genesisID)
	}()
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
