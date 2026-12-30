package orchestrator

import (
	"encoding/base64"
	"errors"
	"fmt"
	"mime"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	tenantMaxFSReadBytes   = 2 << 20 // 2 MiB text read cap
	tenantMaxFSImageBytes  = 8 << 20 // 8 MiB image read cap
	tenantMaxFSUploadBytes = 8 << 20 // 8 MiB upload cap per file
)

func (o *Orchestrator) handleTenantFS(env protocol.Envelope, clientID string) {
	switch env.Type {
	case "fs.shortcuts":
		o.handleTenantFSShortcuts(clientID)
	case "fs.list":
		rawPath, _ := env.Body["path"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		showHidden, _ := env.Body["showHidden"].(bool)
		o.handleTenantFSList(clientID, rawPath, wsPath, showHidden)
	case "fs.read", "fs.readFile":
		rawPath, _ := env.Body["path"].(string)
		reqID, _ := env.Body["requestId"].(string)
		o.handleTenantFSRead(clientID, rawPath, strings.TrimSpace(reqID))
	case "fs.image", "fs.readImage":
		rawPath, _ := env.Body["path"].(string)
		reqID, _ := env.Body["requestId"].(string)
		o.handleTenantFSReadImage(clientID, rawPath, strings.TrimSpace(reqID))
	case "fs.uploadFile", "fs.upload.init", "fs.upload.chunk", "fs.upload.finish", "fs.upload.cancel", "fs.uploadFile.chunk":
		o.handleTenantFSUpload(clientID, env.Body)
	}
}

func (o *Orchestrator) resolveTenantFSPath(rawPath, wsPath string, allowEmpty bool) (string, error) {
	realRoot, err := evalExistingRealDir(o.tenantRoot)
	if err != nil {
		return "", errors.New("isolated tenant storage unavailable")
	}
	trimmed := strings.TrimSpace(rawPath)
	if trimmed == "" {
		if !allowEmpty {
			return "", errors.New("path is required")
		}
		if strings.TrimSpace(wsPath) != "" {
			return resolvePathStrictlyInsideRoot(realRoot, wsPath)
		}
		base := filepath.Join(realRoot, "workspaces")
		_ = os.MkdirAll(base, 0o700)
		return evalExistingRealDir(base)
	}
	if trimmed == "~" || strings.HasPrefix(trimmed, "~/") || strings.HasPrefix(trimmed, `~\`) {
		return "", errors.New("access denied: home expansion is forbidden in isolated tenant sandbox")
	}
	if err := config.ValidateUnsafeWindowsPath(trimmed); err != nil {
		return "", errors.New("access denied: unsafe path format")
	}
	var candidate string
	if filepath.IsAbs(trimmed) {
		candidate = trimmed
	} else {
		base := filepath.Join(realRoot, "workspaces")
		if strings.TrimSpace(wsPath) != "" {
			if resolvedWS, werr := resolvePathStrictlyInsideRoot(realRoot, wsPath); werr == nil {
				base = resolvedWS
			}
		}
		candidate = filepath.Join(base, trimmed)
	}
	resolved, err := resolvePathStrictlyInsideRoot(realRoot, candidate)
	if err != nil {
		return "", fmt.Errorf("access denied: %w", err)
	}
	if config.IsSensitiveLocalPath(resolved) || config.IsSensitiveFilename(filepath.Base(resolved)) {
		return "", errors.New("access denied: sensitive path is blocked")
	}
	return resolved, nil
}

func (o *Orchestrator) handleTenantFSShortcuts(clientID string) {
	realRoot, err := evalExistingRealDir(o.tenantRoot)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.shortcuts.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	wsDir := filepath.Join(realRoot, "workspaces")
	genDir := filepath.Join(wsDir, "general")
	_ = os.MkdirAll(genDir, 0o700)
	o.sendTargetedEnv(clientID, "fs.shortcuts.result", "", "", map[string]any{
		"ok": true,
		"shortcuts": []map[string]any{
			{"label": "默认空间", "path": genDir},
			{"label": "我的空间目录", "path": wsDir},
		},
	})
}

func (o *Orchestrator) handleTenantFSList(clientID, rawPath, wsPath string, showHidden bool) {
	target, err := o.resolveTenantFSPath(rawPath, wsPath, true)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.list.result", "", "", map[string]any{
			"ok":    false,
			"path":  rawPath,
			"error": err.Error(),
		})
		return
	}
	dirEntries, err := os.ReadDir(target)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.list.result", "", "", map[string]any{
			"ok":    false,
			"path":  target,
			"error": err.Error(),
		})
		return
	}
	realRoot, _ := evalExistingRealDir(o.tenantRoot)
	items := make([]map[string]any, 0, len(dirEntries))
	for _, de := range dirEntries {
		name := de.Name()
		if !showHidden && strings.HasPrefix(name, ".") {
			continue
		}
		if config.IsSensitiveFilename(name) {
			continue
		}
		full := filepath.Join(target, name)
		// Skip symlinks pointing outside tenantRoot.
		if realEntry, rerr := filepath.EvalSymlinks(full); rerr != nil || !config.IsWithinRootCrossPlatform(filepath.Clean(realEntry), realRoot) {
			continue
		}
		var size int64
		var modTime int64
		if info, ierr := de.Info(); ierr == nil {
			size = info.Size()
			modTime = info.ModTime().UnixMilli()
		}
		items = append(items, map[string]any{
			"name":    name,
			"path":    full,
			"isDir":   de.IsDir(),
			"size":    size,
			"modTime": modTime,
		})
	}
	sort.Slice(items, func(i, j int) bool {
		di, _ := items[i]["isDir"].(bool)
		dj, _ := items[j]["isDir"].(bool)
		if di != dj {
			return di
		}
		ni, _ := items[i]["name"].(string)
		nj, _ := items[j]["name"].(string)
		return strings.ToLower(ni) < strings.ToLower(nj)
	})
	o.sendTargetedEnv(clientID, "fs.list.result", "", "", map[string]any{
		"ok":      true,
		"path":    target,
		"entries": items,
	})
}

func (o *Orchestrator) handleTenantFSRead(clientID, rawPath, reqID string) {
	target, err := o.resolveTenantFSPath(rawPath, "", false)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.readFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"path":      rawPath,
			"error":     err.Error(),
		})
		return
	}
	info, err := os.Stat(target)
	if err != nil || info.IsDir() {
		o.sendTargetedEnv(clientID, "fs.readFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"path":      rawPath,
			"error":     "file not found or is a directory",
		})
		return
	}
	if info.Size() > tenantMaxFSReadBytes {
		o.sendTargetedEnv(clientID, "fs.readFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"path":      target,
			"error":     "file exceeds 2 MiB preview limit",
		})
		return
	}
	raw, err := os.ReadFile(target)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.readFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"path":      target,
			"error":     err.Error(),
		})
		return
	}
	o.sendTargetedEnv(clientID, "fs.readFile.result", "", "", map[string]any{
		"ok":        true,
		"requestId": reqID,
		"path":      target,
		"name":      filepath.Base(target),
		"size":      len(raw),
		"content":   string(raw),
	})
}

func (o *Orchestrator) handleTenantFSReadImage(clientID, rawPath, reqID string) {
	target, err := o.resolveTenantFSPath(rawPath, "", false)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.readImage.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"path":      rawPath,
			"error":     err.Error(),
		})
		return
	}
	info, err := os.Stat(target)
	if err != nil || info.IsDir() || info.Size() > tenantMaxFSImageBytes {
		o.sendTargetedEnv(clientID, "fs.readImage.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"path":      rawPath,
			"error":     "image unavailable or exceeds 8 MiB limit",
		})
		return
	}
	raw, err := os.ReadFile(target)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.readImage.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"path":      target,
			"error":     err.Error(),
		})
		return
	}
	mt := mime.TypeByExtension(strings.ToLower(filepath.Ext(target)))
	if mt == "" {
		mt = "application/octet-stream"
	}
	o.sendTargetedEnv(clientID, "fs.readImage.result", "", "", map[string]any{
		"ok":         true,
		"requestId":  reqID,
		"path":       target,
		"mimeType":   mt,
		"dataBase64": base64.StdEncoding.EncodeToString(raw),
	})
}

func (o *Orchestrator) handleTenantFSUpload(clientID string, body map[string]any) {
	reqID, _ := body["requestId"].(string)
	dirPath, _ := body["dirPath"].(string)
	wsPath, _ := body["workspacePath"].(string)
	fileName, _ := body["fileName"].(string)
	dataB64, _ := body["dataBase64"].(string)

	cleanName := filepath.Base(strings.TrimSpace(fileName))
	if cleanName == "" || cleanName == "." || cleanName == ".." || strings.ContainsAny(cleanName, `/\`) || config.IsSensitiveFilename(cleanName) {
		o.sendTargetedEnv(clientID, "fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"error":     "invalid or forbidden filename",
		})
		return
	}
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(dataB64))
	if err != nil || len(decoded) > tenantMaxFSUploadBytes {
		o.sendTargetedEnv(clientID, "fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"error":     "invalid base64 payload or exceeds 8 MiB limit",
		})
		return
	}
	if err := o.tenantQuota.CheckDiskQuota(int64(len(decoded))); err != nil {
		o.sendTargetedEnv(clientID, "fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"code":      protocol.CodeTenantQuotaExceeded,
			"error":     err.Error(),
		})
		return
	}
	targetDir, err := o.resolveTenantFSPath(dirPath, wsPath, true)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"error":     err.Error(),
		})
		return
	}
	destPath := filepath.Join(targetDir, cleanName)
	realRoot, _ := evalExistingRealDir(o.tenantRoot)
	safeDest, err := resolvePathStrictlyInsideRoot(realRoot, destPath)
	if err != nil {
		o.sendTargetedEnv(clientID, "fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"error":     err.Error(),
		})
		return
	}
	if err := os.WriteFile(safeDest, decoded, 0o600); err != nil {
		o.sendTargetedEnv(clientID, "fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": reqID,
			"error":     err.Error(),
		})
		return
	}
	o.sendTargetedEnv(clientID, "fs.uploadFile.result", "", "", map[string]any{
		"ok":        true,
		"requestId": reqID,
		"path":      safeDest,
		"size":      len(decoded),
	})
}
