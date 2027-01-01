package orchestrator

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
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

type genesisStartParams struct {
	genesisID  string
	mode       string
	prompt     string
	reqEngine  protocol.EngineID
	locale     string
	fileIDs    []string
	basePreset *genesis.BasePresetInput
}

func parseGenesisStartRequest(body map[string]any) genesisStartParams {
	mode := strings.TrimSpace(strField(body, "mode"))
	if mode != genesis.ModeSpecialize {
		mode = genesis.ModeCreate
	}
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
	return genesisStartParams{
		genesisID:  strings.TrimSpace(strField(body, "genesisId")),
		mode:       mode,
		prompt:     strings.TrimSpace(strField(body, "prompt")),
		reqEngine:  protocol.EngineID(strings.ToLower(strings.TrimSpace(strField(body, "engine")))),
		locale:     locale,
		fileIDs:    fileIDs,
		basePreset: basePreset,
	}
}

func (o *Orchestrator) checkGenesisSingleFlightLocked(newGenesisID string) (*genesis.Event, *genesis.UploadManager, genesis.EngineInvoker) {
	if o.activeGenesis != nil && o.activeGenesis.running {
		cur := o.activeGenesis
		curAct, curProgress := genesis.ActIdentity, 10
		if cur.lastEvent != nil {
			curAct, curProgress = cur.lastEvent.Act, cur.lastEvent.Progress
		}
		return &genesis.Event{
			GenesisID: cur.genesisID, Mode: cur.mode, Act: curAct,
			Status: genesis.StatusError, Progress: curProgress,
			ErrorCode: "genesis_in_progress",
			Message:   "Another AI employee genesis is already running on this host",
		}, nil, nil
	}
	mgr := o.ensureGenesisUploadsLocked()
	if o.activeGenesis != nil && o.activeGenesis.genesisID != "" && o.activeGenesis.genesisID != newGenesisID {
		mgr.Cleanup(o.activeGenesis.genesisID)
	}
	return nil, mgr, o.genesisInvoker
}

func (o *Orchestrator) handleGenesisStart(body map[string]any) {
	p := parseGenesisStartRequest(body)
	if err := genesis.ValidateGenesisID(p.genesisID); err != nil {
		o.emitGenesisEvent(genesis.Event{
			GenesisID: p.genesisID, Mode: p.mode, Act: genesis.ActIdentity,
			Status: genesis.StatusError, ErrorCode: "invalid_request", Message: err.Error(),
		})
		return
	}
	if p.prompt == "" && len(p.fileIDs) == 0 {
		o.emitGenesisEvent(genesis.Event{
			GenesisID: p.genesisID, Mode: p.mode, Act: genesis.ActIdentity,
			Status: genesis.StatusError, ErrorCode: "invalid_request", Message: "prompt or local files required",
		})
		return
	}

	// Single-flight concurrency guard per host.
	o.genesisMu.Lock()
	busyEv, mgr, invoker := o.checkGenesisSingleFlightLocked(p.genesisID)
	o.genesisMu.Unlock()
	if busyEv != nil {
		o.emitGenesisEvent(*busyEv)
		return
	}

	engineID := o.resolveGenesisEngine(p.reqEngine, invoker != nil)
	if engineID == "" {
		mgr.Cleanup(p.genesisID)
		o.emitGenesisEvent(genesis.Event{
			GenesisID: p.genesisID, Mode: p.mode, Act: genesis.ActIdentity,
			Status: genesis.StatusError, ErrorCode: "no_ready_engine",
			Message: "No ready local AI engine available on this host",
		})
		return
	}
	if invoker == nil {
		invoker = o.invokeEngineIsolated
	}

	runCtx, cancel := context.WithCancel(o.baseCtx)
	sess := &activeGenesisSession{
		genesisID: p.genesisID, mode: p.mode, engine: engineID,
		running: true, cancel: cancel, updatedAt: time.Now(),
	}
	o.genesisMu.Lock()
	o.activeGenesis = sess
	o.genesisMu.Unlock()

	o.runActiveGenesisAsync(runCtx, cancel, sess, mgr, p, engineID, invoker)
}
