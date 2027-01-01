package orchestrator

import (
	"context"
	"os"
	"strings"
)

func (o *Orchestrator) handleSyncStatus(ctx context.Context) {
	cfg := o.loadSyncConfig()
	local := o.localVaultStats()
	cloud := o.FetchCloudVaultMeta(ctx)
	o.syncMu.Lock()
	hostName := o.syncHostName
	o.syncMu.Unlock()
	if hostName == "" {
		hostName, _ = os.Hostname()
	}
	o.sendEnv("sync.status.result", "", "", map[string]any{
		"hostName":      hostName,
		"hasPassphrase": strings.TrimSpace(cfg.Passphrase) != "",
		"autoSync":      cfg.AutoSync,
		"lastPushAt":    cfg.LastPushAt,
		"lastPullAt":    cfg.LastPullAt,
		"lastSha256":    cfg.LastSHA256,
		"inSync":        cloud.Exists && cloud.SHA256 != "" && cloud.SHA256 == cfg.LastSHA256,
		"local":         local,
		"cloud":         cloud,
	})
}

func (o *Orchestrator) handleSyncPush(ctx context.Context, passphrase string, savePass bool, autoSync *bool) {
	env, sizeBytes, err := o.PushVaultToCloud(ctx, passphrase, savePass, autoSync)
	if err != nil {
		o.sendEnv("sync.push.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.sendEnv("sync.push.result", "", "", map[string]any{
		"ok": true, "sizeBytes": sizeBytes, "sha256": env.SHA256,
		"sourceHost": env.SourceHost, "updatedAt": env.UpdatedAt, "stats": env.Stats,
	})
	o.handleSyncStatus(ctx)
}

func (o *Orchestrator) handleSyncPull(ctx context.Context, passphrase string, savePass bool) {
	rep, env, err := o.PullVaultFromCloud(ctx, passphrase, savePass)
	if err != nil {
		o.sendEnv("sync.pull.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.sendEnv("sync.pull.result", "", "", map[string]any{
		"ok": true, "report": rep, "sourceHost": env.SourceHost,
		"updatedAt": env.UpdatedAt, "stats": env.Stats,
	})
	o.handleSyncStatus(ctx)
}

func (o *Orchestrator) handleSyncSetAuto(ctx context.Context, autoSync bool, passphrase string) {
	cfg := o.loadSyncConfig()
	if strings.TrimSpace(passphrase) != "" {
		cfg.Passphrase = strings.TrimSpace(passphrase)
	}
	if autoSync && strings.TrimSpace(cfg.Passphrase) == "" {
		o.sendEnv("sync.setAuto.result", "", "", map[string]any{
			"ok": false, "error": "开启自动加密同步前，请先设置一次同步口令",
		})
		return
	}
	cfg.AutoSync = autoSync
	_ = o.saveSyncConfig(cfg)
	o.sendEnv("sync.setAuto.result", "", "", map[string]any{"ok": true, "autoSync": cfg.AutoSync})
	o.handleSyncStatus(ctx)
}

func (o *Orchestrator) handleSyncDeleteCloud(ctx context.Context) {
	if err := o.DeleteCloudVault(ctx); err != nil {
		o.sendEnv("sync.deleteCloud.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.sendEnv("sync.deleteCloud.result", "", "", map[string]any{"ok": true})
	o.handleSyncStatus(ctx)
}
