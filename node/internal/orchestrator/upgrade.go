package orchestrator

import (
	"context"
	"fmt"

	"github.com/musedesk/musedesk/node/internal/upgrade"
)

// SetBeforeUpgradeRestart registers a cleanup hook (e.g. stopping IM channel bridge
// and closing SQLite/IPC) invoked right before the node replaces its binary and restarts.
func (o *Orchestrator) SetBeforeUpgradeRestart(fn func() error) {
	o.upgradeMu.Lock()
	o.onBeforeUpgradeRestart = fn
	o.upgradeMu.Unlock()
}

// SetUpgradeRunner overrides the upgrade runner in unit tests.
func (o *Orchestrator) SetUpgradeRunner(fn func(context.Context, upgrade.Config) error) {
	o.upgradeMu.Lock()
	o.upgradeRunner = fn
	o.upgradeMu.Unlock()
}

func (o *Orchestrator) activeTurnCount() int {
	o.mu.Lock()
	turns := len(o.liveTurns)
	o.mu.Unlock()
	return turns + o.activeGenesisRunningCount()
}

func (o *Orchestrator) emitUpgradeProgress(ev upgrade.ProgressEvent) {
	body := map[string]any{
		"stage": ev.Stage,
	}
	if ev.Percent > 0 || ev.Stage == "downloading" || ev.Stage == "verifying" || ev.Stage == "restarting" || ev.Stage == "completed" {
		body["percent"] = ev.Percent
	}
	if ev.CurrentVersion != "" {
		body["currentVersion"] = ev.CurrentVersion
	}
	if ev.TargetVersion != "" {
		body["targetVersion"] = ev.TargetVersion
	}
	if ev.Message != "" {
		body["message"] = ev.Message
	}
	if ev.Code != "" {
		body["code"] = ev.Code
	}
	if ev.ActiveTurns > 0 {
		body["activeTurns"] = ev.ActiveTurns
	}
	o.sendEnv("node.upgrade.progress", "", "", body)
}

// HandleNodeUpgrade executes an authenticated, single-flight self-upgrade.
// Security invariant: it accepts NO URL, filename, or SHA-256 from the WebSocket payload;
// it exclusively downloads from the paired syncServerURL's /downloads/manifest.json.
func (o *Orchestrator) HandleNodeUpgrade(ctx context.Context) {
	if isCloudSandboxMode() {
		o.emitUpgradeProgress(upgrade.ProgressEvent{
			Stage:          "failed",
			CurrentVersion: o.getNodeVersion(),
			Code:           "cloud_sandbox_disabled",
			Message:        cloudSandboxUpgradeLockMsg,
		})
		return
	}
	o.upgradeMu.Lock()
	if o.upgrading {
		o.upgradeMu.Unlock()
		o.emitUpgradeProgress(upgrade.ProgressEvent{
			Stage:          "failed",
			CurrentVersion: o.getNodeVersion(),
			Code:           "upgrade_in_progress",
			Message:        "An upgrade is already in progress on this host",
		})
		return
	}
	if active := o.activeTurnCount(); active > 0 {
		o.upgradeMu.Unlock()
		o.emitUpgradeProgress(upgrade.ProgressEvent{
			Stage:          "failed",
			CurrentVersion: o.getNodeVersion(),
			Code:           "busy_active_turns",
			Message:        fmt.Sprintf("%d active conversation turn(s) in progress", active),
			ActiveTurns:    active,
		})
		return
	}
	o.upgrading = true
	runner := o.upgradeRunner
	if runner == nil {
		runner = upgrade.Run
	}
	beforeRestart := o.onBeforeUpgradeRestart
	if beforeRestart == nil {
		beforeRestart = func() error { return o.Close() }
	}
	o.upgradeMu.Unlock()

	defer func() {
		o.upgradeMu.Lock()
		o.upgrading = false
		o.upgradeMu.Unlock()
	}()

	o.syncMu.Lock()
	serverURL := o.syncServerURL
	o.syncMu.Unlock()

	_ = runner(ctx, upgrade.Config{
		ServerURL:        serverURL,
		CurrentVersion:   o.getNodeVersion(),
		CheckActiveTurns: o.activeTurnCount,
		OnProgress:       o.emitUpgradeProgress,
		OnBeforeRestart:  beforeRestart,
	})
}

func (o *Orchestrator) getNodeVersion() string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.nodeVersion
}
