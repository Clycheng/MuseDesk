package orchestrator

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/syncvault"
)

func resolveSyncPassphrase(passphrase string, cfg SyncLocalConfig) (string, error) {
	pass := strings.TrimSpace(passphrase)
	if pass == "" {
		pass = strings.TrimSpace(cfg.Passphrase)
	}
	if pass == "" {
		return "", syncvault.ErrEmptyPassphrase
	}
	return pass, nil
}

func (o *Orchestrator) syncEndpointSnapshot() (serverURL, deviceToken string, err error) {
	o.syncMu.Lock()
	serverURL = o.syncServerURL
	deviceToken = o.syncDeviceToken
	o.syncMu.Unlock()
	if serverURL == "" || deviceToken == "" {
		return "", "", errors.New("当前主机尚未连接云端同步端点，请确认已配对 MuseDesk 服务端")
	}
	return serverURL, deviceToken, nil
}

func (o *Orchestrator) newSyncVaultRequest(ctx context.Context, method, pathSuffix string, body io.Reader, contentType string) (*http.Request, error) {
	serverURL, token, err := o.syncEndpointSnapshot()
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, serverURL+pathSuffix, body)
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Host-ID", o.hostID)
	return req, nil
}

// FetchCloudVaultMeta queries ONLY the encrypted vault metadata (never downloads ciphertext).
func (o *Orchestrator) FetchCloudVaultMeta(ctx context.Context) CloudVaultMeta {
	req, err := o.newSyncVaultRequest(ctx, http.MethodGet, "/api/sync/vault?meta=1", nil, "")
	if err != nil {
		return CloudVaultMeta{Error: err.Error()}
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return CloudVaultMeta{Error: err.Error()}
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return CloudVaultMeta{Error: fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))}
	}
	var meta CloudVaultMeta
	if err := json.NewDecoder(resp.Body).Decode(&meta); err != nil {
		return CloudVaultMeta{Error: err.Error()}
	}
	return meta
}

// PushVaultToCloud encrypts local working memory with passphrase and uploads ONLY ciphertext.
func (o *Orchestrator) PushVaultToCloud(ctx context.Context, passphrase string, savePass bool, setAuto *bool) (*syncvault.VaultEnvelope, int, error) {
	cfg := o.loadSyncConfig()
	pass, err := resolveSyncPassphrase(passphrase, cfg)
	if err != nil {
		return nil, 0, err
	}
	if _, _, err := o.syncEndpointSnapshot(); err != nil {
		return nil, 0, err
	}
	payload, err := o.BuildVaultPayload()
	if err != nil {
		return nil, 0, err
	}
	env, err := syncvault.Seal(payload, pass)
	if err != nil {
		return nil, 0, err
	}
	raw, err := json.Marshal(env)
	if err != nil {
		return nil, 0, err
	}
	req, err := o.newSyncVaultRequest(ctx, http.MethodPut, "/api/sync/vault", bytes.NewReader(raw), "application/json")
	if err != nil {
		return nil, 0, err
	}
	client := &http.Client{Timeout: 45 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("上传密文失败: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return nil, 0, fmt.Errorf("服务端拒绝同步 (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	if savePass || cfg.Passphrase != "" {
		cfg.Passphrase = pass
	}
	if setAuto != nil {
		cfg.AutoSync = *setAuto
	}
	cfg.LastPushAt, cfg.LastSHA256, cfg.LastSourceHost = time.Now().UnixMilli(), env.SHA256, env.SourceHost
	_ = o.saveSyncConfig(cfg)
	o.syncDirty.Store(false)
	return env, len(raw), nil
}

// PullVaultFromCloud downloads the ciphertext envelope, decrypts it locally using passphrase,
// and smart-merges it into local SQLite storage.
func (o *Orchestrator) PullVaultFromCloud(ctx context.Context, passphrase string, savePass bool) (SyncImportReport, *syncvault.VaultEnvelope, error) {
	var rep SyncImportReport
	cfg := o.loadSyncConfig()
	pass, err := resolveSyncPassphrase(passphrase, cfg)
	if err != nil {
		return rep, nil, err
	}
	req, err := o.newSyncVaultRequest(ctx, http.MethodGet, "/api/sync/vault", nil, "")
	if err != nil {
		return rep, nil, err
	}
	client := &http.Client{Timeout: 45 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return rep, nil, fmt.Errorf("拉取云端密文失败: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return rep, nil, fmt.Errorf("拉取失败 (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var res struct {
		Exists   bool                     `json:"exists"`
		Envelope *syncvault.VaultEnvelope `json:"envelope"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return rep, nil, fmt.Errorf("解析密文信封失败: %w", err)
	}
	if !res.Exists || res.Envelope == nil {
		return rep, nil, errors.New("云端暂无加密备份，请先在旧电脑点击「加密备份到云端」")
	}
	payload, err := syncvault.Open(res.Envelope, pass)
	if err != nil {
		return rep, nil, err
	}
	rep, err = o.ImportVaultPayload(ctx, payload)
	if err != nil {
		return rep, nil, err
	}
	if savePass || cfg.Passphrase != "" {
		cfg.Passphrase = pass
	}
	cfg.LastPullAt, cfg.LastSHA256, cfg.LastSourceHost = time.Now().UnixMilli(), res.Envelope.SHA256, res.Envelope.SourceHost
	_ = o.saveSyncConfig(cfg)
	o.syncDirty.Store(false)
	return rep, res.Envelope, nil
}

// DeleteCloudVault removes the ciphertext blob from the server.
func (o *Orchestrator) DeleteCloudVault(ctx context.Context) error {
	req, err := o.newSyncVaultRequest(ctx, http.MethodDelete, "/api/sync/vault", nil, "")
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("删除云端密文失败 (HTTP %d)", resp.StatusCode)
	}
	return nil
}

// StartAutoSyncLoop periodically encrypts & pushes changes when autoSync is enabled.
func (o *Orchestrator) StartAutoSyncLoop(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(90 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if !o.syncDirty.Load() {
					continue
				}
				cfg := o.loadSyncConfig()
				if !cfg.AutoSync || strings.TrimSpace(cfg.Passphrase) == "" {
					continue
				}
				if _, size, err := o.PushVaultToCloud(ctx, cfg.Passphrase, true, nil); err != nil {
					slog.Warn("auto-sync vault push failed", "err", err)
				} else {
					slog.Info("auto-sync E2EE vault pushed", "bytes", size)
				}
			}
		}
	}()
}
