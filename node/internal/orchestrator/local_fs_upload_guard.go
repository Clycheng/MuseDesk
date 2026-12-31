package orchestrator

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

func (o *Orchestrator) collectUploadRootCandidates() (candidates []string, homeReal string) {
	candidates = make([]string, 0, 12)
	if strings.TrimSpace(o.defaultWorkspace) != "" {
		candidates = append(candidates, o.defaultWorkspace)
	}
	if strings.TrimSpace(o.dataDir) != "" {
		candidates = append(candidates, filepath.Join(filepath.Dir(o.dataDir), "general"))
	}
	o.mu.Lock()
	for _, a := range o.agents {
		if a != nil && strings.TrimSpace(a.WorkspacePath) != "" {
			candidates = append(candidates, a.WorkspacePath)
		}
	}
	for _, t := range o.threads {
		if t != nil && strings.TrimSpace(t.WorkspacePath) != "" {
			candidates = append(candidates, t.WorkspacePath)
		}
	}
	o.mu.Unlock()
	if o.store != nil {
		if wsList, err := o.store.ListWorkspaces(); err == nil {
			for _, w := range wsList {
				if strings.TrimSpace(w.RootPath) != "" {
					candidates = append(candidates, w.RootPath)
				}
			}
		}
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		if hr, rerr := filepath.EvalSymlinks(home); rerr == nil {
			homeReal = filepath.Clean(hr)
		} else {
			homeReal = filepath.Clean(home)
		}
		candidates = append(candidates,
			filepath.Join(home, "Desktop"), filepath.Join(home, "Downloads"),
			filepath.Join(home, "Pictures"), filepath.Join(home, "Documents"),
		)
	}
	return candidates, homeReal
}

func filterSafeUploadRoots(candidates []string, homeReal string) []string {
	out := make([]string, 0, len(candidates))
	seen := map[string]bool{}
	for _, raw := range candidates {
		p := resolveLocalPath(raw)
		if p == "" || !filepath.IsAbs(p) {
			continue
		}
		if st, err := os.Stat(p); err != nil || !st.IsDir() {
			continue
		}
		realPath, err := filepath.EvalSymlinks(p)
		if err != nil {
			continue
		}
		realPath = filepath.Clean(realPath)
		if config.IsFilesystemRoot(realPath) || (homeReal != "" && realPath == homeReal) || isSensitiveUploadDir(realPath) {
			continue
		}
		if !seen[realPath] {
			seen[realPath] = true
			out = append(out, realPath)
		}
	}
	return out
}

func (o *Orchestrator) allowedUploadRoots() []string {
	if isCloudSandboxMode() {
		return cloudSandboxUploadRoots()
	}
	candidates, homeReal := o.collectUploadRootCandidates()
	return filterSafeUploadRoots(candidates, homeReal)
}

func isWithinAnyRoot(realDir string, roots []string) bool {
	if strings.TrimSpace(realDir) == "" {
		return false
	}
	for _, root := range roots {
		if strings.TrimSpace(root) == "" || config.IsFilesystemRoot(root) {
			continue
		}
		if config.IsWithinRootCrossPlatform(realDir, root) {
			return true
		}
	}
	return false
}

func hasPathTraversalSegment(rawPath string) bool {
	p := strings.TrimPrefix(strings.TrimSpace(rawPath), "file://")
	for _, seg := range strings.FieldsFunc(p, func(r rune) bool { return r == '/' || r == '\\' }) {
		if seg == ".." {
			return true
		}
	}
	return false
}

func (o *Orchestrator) validateUploadDir(rawDir, _ string) (string, error) {
	trimmed := strings.TrimSpace(rawDir)
	if trimmed == "" {
		return "", fmt.Errorf("目标目录不能为空")
	}
	if err := config.ValidateUnsafeWindowsPath(trimmed); err != nil {
		return "", fmt.Errorf("出于安全策略，已拦截不安全的路径格式")
	}
	if hasPathTraversalSegment(trimmed) {
		return "", fmt.Errorf("出于安全策略，不允许使用包含 .. 的目录路径")
	}
	cleanDir := resolveLocalPath(trimmed)
	if cleanDir == "" || !filepath.IsAbs(cleanDir) {
		return "", fmt.Errorf("需要有效的本机目录绝对路径")
	}
	st, err := os.Stat(cleanDir)
	if err != nil || !st.IsDir() {
		return "", fmt.Errorf("目标目录不存在或不可写")
	}
	realDir, err := filepath.EvalSymlinks(cleanDir)
	if err != nil {
		return "", fmt.Errorf("无法解析目标目录真实路径")
	}
	realDir = filepath.Clean(realDir)
	if isSensitiveUploadDir(realDir) {
		return "", fmt.Errorf("出于安全策略，不允许向敏感配置目录上传文件")
	}
	if sandboxed, serr := validateCloudSandboxFSPath(realDir); serr != nil {
		return "", serr
	} else if isCloudSandboxMode() {
		realDir = sandboxed
	}
	if !isWithinAnyRoot(realDir, o.allowedUploadRoots()) {
		return "", fmt.Errorf("出于安全策略，仅允许上传至工作区或常用个人目录（桌面/下载/图片/文稿）")
	}
	return realDir, nil
}

func sanitizeUploadFileName(rawName string) (string, error) {
	name := strings.TrimSpace(rawName)
	if name == "" || name == "." || name == ".." {
		return "", fmt.Errorf("文件名无效")
	}
	if len(name) > 255 {
		return "", fmt.Errorf("文件名过长（上限 255 字节）")
	}
	for i := 0; i < len(name); i++ {
		c := name[i]
		if c == '/' || c == '\\' || c == ':' || c == 0 || c < 0x20 || c == 0x7f {
			return "", fmt.Errorf("文件名包含非法路径或控制字符")
		}
	}
	if config.IsWindowsReservedName(name) {
		return "", fmt.Errorf("出于安全策略，不允许使用 Windows 保留设备名作为文件名")
	}
	if config.IsSensitiveFilename(name) {
		return "", fmt.Errorf("出于安全策略，已拦截敏感凭证/密钥文件的上传")
	}
	return name, nil
}

func allocateUniqueUploadFile(realDir, safeName string) (finalPath, savedName string, renamed bool, f *os.File, err error) {
	ext := filepath.Ext(safeName)
	stem := strings.TrimSuffix(safeName, ext)
	if stem == "" {
		stem, ext = safeName, ""
	}
	for i := 0; i <= 999; i++ {
		candName := safeName
		if i > 0 {
			candName = fmt.Sprintf("%s (%d)%s", stem, i, ext)
		}
		candPath := filepath.Join(realDir, candName)
		if isSensitiveLocalPath(candPath) {
			return "", "", false, nil, fmt.Errorf("出于安全策略，已拦截敏感凭证/密钥文件的上传")
		}
		file, openErr := os.OpenFile(candPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if openErr == nil {
			return candPath, candName, i > 0, file, nil
		}
		if !os.IsExist(openErr) {
			return "", "", false, nil, fmt.Errorf("写入目标目录失败，请检查目录权限")
		}
	}
	return "", "", false, nil, fmt.Errorf("同名文件过多，请重命名后再上传")
}
