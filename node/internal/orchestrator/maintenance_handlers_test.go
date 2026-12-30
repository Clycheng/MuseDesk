package orchestrator

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestMaintenanceWS_OwnerHappyPath(t *testing.T) {
	base := t.TempDir()
	dataDir := filepath.Join(base, "data")
	wsDir := filepath.Join(base, "general")
	_ = os.MkdirAll(wsDir, 0o700)

	var mu sync.Mutex
	var emitted []protocol.Envelope
	orch := New("host_maint", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{}, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	waitForEvent := func(evtType string) protocol.Envelope {
		t.Helper()
		deadline := time.Now().Add(3 * time.Second)
		for time.Now().Before(deadline) {
			mu.Lock()
			for _, e := range emitted {
				if e.Type == evtType {
					mu.Unlock()
					return e
				}
			}
			mu.Unlock()
			time.Sleep(15 * time.Millisecond)
		}
		t.Fatalf("timed out waiting for %s", evtType)
		return protocol.Envelope{}
	}

	sendCmd := func(cmdType string, body map[string]any) {
		raw, _ := json.Marshal(protocol.Envelope{
			V:    protocol.ProtocolVersion,
			Type: cmdType,
			Body: body,
		})
		orch.HandleIncoming(context.Background(), raw)
	}

	sendCmd(protocol.CmdMaintenanceStatus, map[string]any{})
	stEnv := waitForEvent(protocol.EvtMaintenanceState)
	if ok, _ := stEnv.Body["ok"].(bool); !ok {
		t.Fatalf("expected maintenance.state ok=true, got %+v", stEnv.Body)
	}

	sendCmd(protocol.CmdMaintenanceDryRun, map[string]any{"includeDevCaches": false})
	dryEnv := waitForEvent(protocol.EvtMaintenanceDryRunResult)
	if ok, _ := dryEnv.Body["ok"].(bool); !ok {
		t.Fatalf("expected maintenance.dry_run.result ok=true, got %+v", dryEnv.Body)
	}

	sendCmd(protocol.CmdMaintenanceConfigUpdate, map[string]any{"autoEnabled": false})
	cfgEnv := waitForEvent(protocol.EvtMaintenanceConfigResult)
	if ok, _ := cfgEnv.Body["ok"].(bool); !ok {
		t.Fatalf("expected maintenance.config.result ok=true, got %+v", cfgEnv.Body)
	}

	sendCmd(protocol.CmdMaintenanceRun, map[string]any{})
	runEnv := waitForEvent(protocol.EvtMaintenanceRunResult)
	if ok, _ := runEnv.Body["ok"].(bool); !ok {
		t.Fatalf("expected maintenance.run.result ok=true, got %+v", runEnv.Body)
	}
}
