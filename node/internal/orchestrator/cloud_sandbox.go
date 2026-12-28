package orchestrator

import (
	"fmt"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

const cloudSandboxEngineLockMsg = "cloud_sandbox_restricted: 云端托管模式已锁定托管模型网关，禁止新增、修改、删除或测试自定义引擎"
const cloudSandboxUpgradeLockMsg = "cloud_sandbox_disabled: 云端托管容器由平台统一发版维护，禁止容器内自升级"
const cloudSandboxShellLockMsg = "cloud_sandbox_restricted: 云端托管模式已禁用本机 Shell 与 Git 子进程执行"

func isCloudSandboxMode() bool {
	return config.IsCloudSandboxMode()
}

// validateCloudSandboxFSPath enforces strict tenant chroot semantics (/tenant/workspaces)
// for all local_fs handlers when CLOUD_SANDBOX_MODE=1.
func validateCloudSandboxFSPath(rawPath string) (string, error) {
	if !isCloudSandboxMode() {
		return rawPath, nil
	}
	resolved, err := config.ValidateCloudSandboxPath(rawPath)
	if err != nil {
		return "", fmt.Errorf("出于云端托管安全策略，仅允许访问当前租户工作区目录（%s）内的文件", config.CloudSandboxWorkspaceRoot())
	}
	return resolved, nil
}

// validateCloudSandboxWorkspaceDir enforces that workspace creation / agent workspace binding
// stays strictly inside the tenant workspace root when CLOUD_SANDBOX_MODE=1.
func validateCloudSandboxWorkspaceDir(rawPath string) (string, error) {
	if !isCloudSandboxMode() {
		return rawPath, nil
	}
	trimmed := strings.TrimSpace(rawPath)
	if trimmed == "" {
		return "", fmt.Errorf("云端托管模式下工作区路径不能为空")
	}
	resolved, err := config.ValidateCloudSandboxPath(trimmed)
	if err != nil {
		return "", fmt.Errorf("出于云端托管安全策略，工作区路径必须位于 %s 内", config.CloudSandboxWorkspaceRoot())
	}
	return filepath.Clean(resolved), nil
}

func cloudSandboxShortcuts() []fsShortcut {
	root, err := config.ResolveCloudSandboxRoot()
	if err != nil || root == "" {
		root = config.CloudSandboxWorkspaceRoot()
	}
	return []fsShortcut{
		{Label: "云端工作区", Path: root, Kind: "workspace"},
	}
}

func cloudSandboxUploadRoots() []string {
	root, err := config.ResolveCloudSandboxRoot()
	if err != nil || root == "" {
		return nil
	}
	return []string{root}
}

func cloudSandboxGeneralWorkspacePath(dataDir string) string {
	if isCloudSandboxMode() {
		if root, err := config.ResolveCloudSandboxRoot(); err == nil && root != "" {
			return root
		}
		return config.CloudSandboxWorkspaceRoot()
	}
	return filepath.Join(filepath.Dir(dataDir), "general")
}
