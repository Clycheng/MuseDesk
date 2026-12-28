package orchestrator

import (
	"encoding/base64"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
)

const (
	maxLocalImageBytes   = 20 << 20  // 20 MiB max single streamed image
	maxLocalFileBytes    = 200 << 20 // 200 MiB max streamed file via 1 MiB chunks
	singleFrameMaxSize   = 4 << 20   // files <= 4 MiB return in one frame; larger stream in chunks
	localFileChunkSize   = 1 << 20   // 1 MiB raw (~1.33 MiB base64) per WS frame
	maxInlineTextBytes   = 2 << 20   // 2 MiB max inline text preview
	maxFSListEntries     = 300
	maxLocalUploadBytes  = 25 << 20 // 25 MiB hard cap for direct browser-to-node uploads
	uploadSingleFrameMax = 4 << 20  // <= 4 MiB single frame upload
	uploadChunkSize      = 1 << 20  // 1 MiB raw (~1.33 MiB base64) per WS upload chunk
	maxUploadTotalChunks = 32
	uploadSessionTTL     = 5 * time.Minute
	uploadTmpPrefix      = ".musedesk-upload-"
)

type pendingFSUpload struct {
	requestID   string
	realDir     string
	safeName    string
	totalSize   int64
	totalChunks int
	nextChunk   int
	written     int64
	tmpPath     string
	file        *os.File
	updatedAt   time.Time
}

type fsShortcut struct {
	Label string `json:"label"`
	Path  string `json:"path"`
	Kind  string `json:"kind"` // "workspace" | "desktop" | "downloads" | "pictures" | "documents" | "home"
}

type fsEntry struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	IsDir     bool   `json:"isDir"`
	IsImage   bool   `json:"isImage"`
	Ext       string `json:"ext,omitempty"`
	MimeType  string `json:"mimeType,omitempty"`
	Size      int64  `json:"size"`
	ModTimeMs int64  `json:"modTimeMs"`
}

func localImageMime(p string) string {
	if m := imageMimeFromExt(p); m != "" {
		return m
	}
	switch strings.ToLower(filepath.Ext(p)) {
	case ".avif":
		return "image/avif"
	case ".bmp":
		return "image/bmp"
	case ".ico":
		return "image/x-icon"
	default:
		return ""
	}
}

func isASCIIAlphaByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

func resolveLocalPath(raw string) string {
	p := strings.TrimSpace(raw)
	if p == "" {
		return ""
	}
	if strings.HasPrefix(strings.ToLower(p), "file://") {
		rest := p[len("file://"):]
		lowRest := strings.ToLower(rest)
		switch {
		case strings.HasPrefix(lowRest, "localhost/"):
			p = rest[len("localhost"):]
		case strings.HasPrefix(rest, "/"):
			p = rest
		case len(rest) >= 3 && isASCIIAlphaByte(rest[0]) && rest[1] == ':' && (rest[2] == '/' || rest[2] == '\\'):
			p = rest
		default:
			return ""
		}
		if len(p) >= 4 && p[0] == '/' && isASCIIAlphaByte(p[1]) && p[2] == ':' && (p[3] == '/' || p[3] == '\\') {
			p = p[1:]
		}
	}
	// Strip optional :line or #L12 suffix if clicked from markdown link
	if idx := strings.Index(p, "#"); idx > 0 {
		p = p[:idx]
	}
	p = strings.TrimSpace(p)
	if p == "" {
		return ""
	}
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if p == "~" {
				p = home
			} else {
				p = filepath.Join(home, filepath.FromSlash(strings.ReplaceAll(p[2:], "\\", "/")))
			}
		}
	}
	if err := config.ValidateUnsafeWindowsPath(p); err != nil {
		return ""
	}
	return filepath.Clean(p)
}

func (o *Orchestrator) buildFSShortcuts(workspacePath string) []fsShortcut {
	if isCloudSandboxMode() {
		return cloudSandboxShortcuts()
	}
	out := make([]fsShortcut, 0, 6)
	seen := map[string]bool{}
	add := func(label, p, kind string) {
		p = resolveLocalPath(p)
		if p == "" || seen[p] {
			return
		}
		if st, err := os.Stat(p); err != nil || !st.IsDir() {
			return
		}
		seen[p] = true
		out = append(out, fsShortcut{Label: label, Path: p, Kind: kind})
	}

	if workspacePath != "" {
		add(filepath.Base(workspacePath), workspacePath, "workspace")
	} else if o.defaultWorkspace != "" {
		add(filepath.Base(o.defaultWorkspace), o.defaultWorkspace, "workspace")
	}

	if home, err := os.UserHomeDir(); err == nil && home != "" {
		add("Desktop", filepath.Join(home, "Desktop"), "desktop")
		add("Downloads", filepath.Join(home, "Downloads"), "downloads")
		add("Pictures", filepath.Join(home, "Pictures"), "pictures")
		add("Documents", filepath.Join(home, "Documents"), "documents")
		add("Home", home, "home")
	}
	return out
}

// handleFSList lists a local directory on demand without reading or persisting any file contents.
func (o *Orchestrator) handleFSList(rawPath, workspacePath string, showHidden bool) {
	shortcuts := o.buildFSShortcuts(workspacePath)
	if strings.TrimSpace(rawPath) != "" {
		if err := config.ValidateUnsafeWindowsPath(rawPath); err != nil {
			o.sendEnv("fs.list.result", "", "", map[string]any{
				"ok":        false,
				"path":      "",
				"shortcuts": shortcuts,
				"entries":   []fsEntry{},
				"error":     "出于安全策略，已拦截不安全的路径格式",
			})
			return
		}
	}
	target := resolveLocalPath(rawPath)
	if strings.TrimSpace(rawPath) != "" && target == "" {
		o.sendEnv("fs.list.result", "", "", map[string]any{
			"ok":        false,
			"path":      "",
			"shortcuts": shortcuts,
			"entries":   []fsEntry{},
			"error":     "出于安全策略，已拦截不安全的路径格式",
		})
		return
	}
	if target == "" {
		if len(shortcuts) > 0 {
			target = shortcuts[0].Path
		} else if !isCloudSandboxMode() {
			if home, err := os.UserHomeDir(); err == nil {
				target = home
			}
		}
	}
	if sandboxed, serr := validateCloudSandboxFSPath(target); serr != nil {
		o.sendEnv("fs.list.result", "", "", map[string]any{
			"ok":        false,
			"path":      "",
			"shortcuts": shortcuts,
			"entries":   []fsEntry{},
			"error":     serr.Error(),
		})
		return
	} else if isCloudSandboxMode() {
		target = sandboxed
	}

	st, err := os.Stat(target)
	if err != nil {
		o.sendEnv("fs.list.result", "", "", map[string]any{
			"ok":        false,
			"path":      target,
			"shortcuts": shortcuts,
			"entries":   []fsEntry{},
			"error":     "目录不存在或无访问权限",
		})
		return
	}
	if !st.IsDir() {
		target = filepath.Dir(target)
	}

	rawEntries, err := os.ReadDir(target)
	if err != nil {
		o.sendEnv("fs.list.result", "", "", map[string]any{
			"ok":        false,
			"path":      target,
			"shortcuts": shortcuts,
			"entries":   []fsEntry{},
			"error":     "无法读取该目录",
		})
		return
	}

	dirs := make([]fsEntry, 0)
	images := make([]fsEntry, 0)
	others := make([]fsEntry, 0)

	for _, de := range rawEntries {
		name := de.Name()
		if strings.HasPrefix(name, uploadTmpPrefix) {
			continue
		}
		if !showHidden && strings.HasPrefix(name, ".") {
			continue
		}
		info, err := de.Info()
		if err != nil {
			continue
		}
		full := filepath.Join(target, name)
		isDir := de.IsDir()
		if !isDir && info.Mode()&os.ModeSymlink != 0 {
			if targetInfo, serr := os.Stat(full); serr == nil {
				isDir = targetInfo.IsDir()
				info = targetInfo
			}
		}
		if isDir {
			dirs = append(dirs, fsEntry{
				Name:      name,
				Path:      full,
				IsDir:     true,
				ModTimeMs: info.ModTime().UnixMilli(),
			})
			continue
		}
		mime := localImageMime(name)
		ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
		item := fsEntry{
			Name:      name,
			Path:      full,
			IsDir:     false,
			IsImage:   mime != "",
			Ext:       ext,
			MimeType:  mime,
			Size:      info.Size(),
			ModTimeMs: info.ModTime().UnixMilli(),
		}
		if item.IsImage {
			images = append(images, item)
		} else {
			others = append(others, item)
		}
	}

	sort.Slice(dirs, func(i, j int) bool {
		return strings.ToLower(dirs[i].Name) < strings.ToLower(dirs[j].Name)
	})
	// Sort images newest first so recent screenshots & generated visuals surface immediately.
	sort.Slice(images, func(i, j int) bool {
		if images[i].ModTimeMs != images[j].ModTimeMs {
			return images[i].ModTimeMs > images[j].ModTimeMs
		}
		return strings.ToLower(images[i].Name) < strings.ToLower(images[j].Name)
	})
	sort.Slice(others, func(i, j int) bool {
		return strings.ToLower(others[i].Name) < strings.ToLower(others[j].Name)
	})

	entries := make([]fsEntry, 0, len(dirs)+len(images)+len(others))
	entries = append(entries, dirs...)
	entries = append(entries, images...)
	entries = append(entries, others...)
	truncated := false
	if len(entries) > maxFSListEntries {
		entries = entries[:maxFSListEntries]
		truncated = true
	}

	parent := filepath.Dir(target)
	if parent == target {
		parent = ""
	}

	o.sendEnv("fs.list.result", "", "", map[string]any{
		"ok":         true,
		"path":       target,
		"parentPath": parent,
		"isGitRepo":  isGitRepoDir(target),
		"shortcuts":  shortcuts,
		"entries":    entries,
		"imageCount": len(images),
		"truncated":  truncated,
	})
}

// isGitRepoDir checks whether rawPath (or any of its ancestors, up to 32 levels) contains a .git directory or file.
// Uses pure os.Stat with microsecond latency and zero git subprocess spawning.
func isGitRepoDir(rawPath string) bool {
	p := resolveLocalPath(rawPath)
	if p == "" {
		return false
	}
	st, err := os.Stat(p)
	if err != nil {
		return false
	}
	cur := p
	if !st.IsDir() {
		cur = filepath.Dir(cur)
	}
	for i := 0; i < 32; i++ {
		if _, err := os.Stat(filepath.Join(cur, ".git")); err == nil {
			return true
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
	return false
}

func isSensitiveUploadDir(cleanPath string) bool {
	return config.IsSensitiveDir(cleanPath)
}

func isSensitiveLocalPath(cleanPath string) bool {
	base := strings.ToLower(filepath.Base(cleanPath))
	if strings.HasPrefix(base, uploadTmpPrefix) {
		return true
	}
	return config.IsSensitiveLocalPath(cleanPath)
}

func isPreviewableTextExt(ext string) bool {
	switch strings.ToLower(ext) {
	case ".md", ".markdown", ".txt", ".log", ".csv", ".tsv", ".json", ".jsonl",
		".yaml", ".yml", ".toml", ".ini", ".xml", ".html", ".htm", ".css", ".scss",
		".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".go", ".py", ".rs", ".java",
		".kt", ".swift", ".c", ".cc", ".cpp", ".h", ".hpp", ".rb", ".php", ".sql",
		".sh", ".zsh", ".bash", ".dockerfile", ".makefile", ".gitignore", ".svg":
		return true
	default:
		return false
	}
}

func fileMimeFromExt(p string) string {
	if m := localImageMime(p); m != "" {
		return m
	}
	switch strings.ToLower(filepath.Ext(p)) {
	case ".pdf":
		return "application/pdf"
	case ".zip":
		return "application/zip"
	case ".gz", ".tgz":
		return "application/gzip"
	case ".json", ".jsonl":
		return "application/json"
	case ".csv":
		return "text/csv; charset=utf-8"
	case ".tsv":
		return "text/tab-separated-values; charset=utf-8"
	case ".md", ".markdown":
		return "text/markdown; charset=utf-8"
	case ".txt", ".log", ".go", ".ts", ".tsx", ".js", ".py", ".yaml", ".yml", ".toml", ".sql", ".sh", ".css", ".html":
		return "text/plain; charset=utf-8"
	case ".mp4", ".m4v":
		return "video/mp4"
	case ".webm":
		return "video/webm"
	case ".mov":
		return "video/quicktime"
	case ".mp3":
		return "audio/mpeg"
	case ".wav":
		return "audio/wav"
	case ".m4a":
		return "audio/mp4"
	case ".ogg":
		return "audio/ogg"
	case ".docx":
		return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	case ".xlsx":
		return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	case ".pptx":
		return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
	default:
		return "application/octet-stream"
	}
}

// handleFSReadFile streams a non-sensitive local file on demand (zero cloud storage, zero copying).
// Text/code/markdown files up to 2 MiB return UTF-8 textContent for instant rich preview;
// binary documents (PDF, ZIP, Office) up to 12 MiB return a dataUrl for 1-click download/preview.
func (o *Orchestrator) handleFSReadFile(rawPath, requestID string) {
	fail := func(cleanPath, msg string) {
		o.sendEnv("fs.readFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"path":      cleanPath,
			"error":     msg,
		})
	}
	if err := config.ValidateUnsafeWindowsPath(rawPath); err != nil {
		fail("", "出于安全策略，已拦截不安全的路径格式")
		return
	}
	clean := resolveLocalPath(rawPath)
	if clean == "" || !filepath.IsAbs(clean) {
		fail(clean, "需要有效的本机文件绝对路径")
		return
	}
	if isSensitiveLocalPath(clean) {
		fail(clean, "出于安全策略，已拦截敏感凭证/密钥文件的远程读取")
		return
	}
	if realPath, rerr := filepath.EvalSymlinks(clean); rerr == nil && isSensitiveLocalPath(realPath) {
		fail(clean, "出于安全策略，已拦截敏感凭证/密钥文件的远程读取")
		return
	}
	if sandboxed, serr := validateCloudSandboxFSPath(clean); serr != nil {
		fail(clean, serr.Error())
		return
	} else if isCloudSandboxMode() {
		clean = sandboxed
	}
	info, err := os.Stat(clean)
	if err != nil {
		fail(clean, "本机找不到该文件")
		return
	}
	if info.IsDir() {
		fail(clean, "目标路径是目录，不是文件")
		return
	}
	if info.Size() <= 0 || info.Size() > maxLocalFileBytes {
		fail(clean, "文件为空或超过 200 MB 直读上限")
		return
	}
	ext := strings.ToLower(filepath.Ext(clean))
	mime := fileMimeFromExt(clean)
	isImg := localImageMime(clean) != ""

	// Large files (> 4 MiB) stream incrementally in 1 MiB chunks so every WS frame stays
	// well under the 16 MiB relay frame cap and memory stays bounded on both ends.
	if info.Size() > singleFrameMaxSize {
		f, err := os.Open(clean)
		if err != nil {
			fail(clean, "读取本机文件失败，请检查文件权限")
			return
		}
		defer f.Close()

		totalSize := info.Size()
		totalChunks := int((totalSize + localFileChunkSize - 1) / localFileChunkSize)
		buf := make([]byte, localFileChunkSize)
		for idx := 0; idx < totalChunks; idx++ {
			n, rerr := io.ReadFull(f, buf)
			if rerr != nil && rerr != io.EOF && rerr != io.ErrUnexpectedEOF {
				fail(clean, "分片读取本机文件失败")
				return
			}
			if n <= 0 {
				break
			}
			o.sendEnv("fs.readFile.chunk", "", "", map[string]any{
				"requestId":   requestID,
				"path":        clean,
				"name":        filepath.Base(clean),
				"ext":         strings.TrimPrefix(ext, "."),
				"mimeType":    mime,
				"size":        totalSize,
				"chunkIndex":  idx,
				"totalChunks": totalChunks,
				"dataBase64":  base64.StdEncoding.EncodeToString(buf[:n]),
			})
		}
		o.sendEnv("fs.readFile.result", "", "", map[string]any{
			"ok":          true,
			"chunked":     true,
			"totalChunks": totalChunks,
			"requestId":   requestID,
			"path":        clean,
			"name":        filepath.Base(clean),
			"ext":         strings.TrimPrefix(ext, "."),
			"mimeType":    mime,
			"size":        totalSize,
			"modTimeMs":   info.ModTime().UnixMilli(),
			"isImage":     isImg,
			"isText":      false,
		})
		return
	}

	raw, err := os.ReadFile(clean)
	if err != nil {
		fail(clean, "读取本机文件失败，请检查文件权限")
		return
	}
	isText := !isImg && isPreviewableTextExt(ext) && len(raw) <= maxInlineTextBytes

	body := map[string]any{
		"ok":        true,
		"requestId": requestID,
		"path":      clean,
		"name":      filepath.Base(clean),
		"ext":       strings.TrimPrefix(ext, "."),
		"mimeType":  mime,
		"size":      int64(len(raw)),
		"modTimeMs": info.ModTime().UnixMilli(),
		"isImage":   isImg,
		"isText":    isText,
	}
	if isText {
		body["textContent"] = string(raw)
	}
	body["dataUrl"] = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw)
	o.sendEnv("fs.readFile.result", "", "", body)
}

// handleFSReadImage streams a single local image directly from disk over WSS with
// zero copying, zero database persistence, and strict image-only validation.
func (o *Orchestrator) handleFSReadImage(rawPath, requestID string) {
	fail := func(cleanPath, msg string) {
		o.sendEnv("fs.readImage.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"path":      cleanPath,
			"error":     msg,
		})
	}
	if err := config.ValidateUnsafeWindowsPath(rawPath); err != nil {
		fail("", "出于安全策略，已拦截不安全的路径格式")
		return
	}
	clean := resolveLocalPath(rawPath)
	if clean == "" || !filepath.IsAbs(clean) {
		fail(clean, "需要有效的本机图片绝对路径")
		return
	}
	if sandboxed, serr := validateCloudSandboxFSPath(clean); serr != nil {
		fail(clean, serr.Error())
		return
	} else if isCloudSandboxMode() {
		clean = sandboxed
	}
	mime := localImageMime(clean)
	if mime == "" {
		fail(clean, "仅支持预览图片文件（PNG / JPG / WebP / GIF / SVG / AVIF）")
		return
	}
	info, err := os.Stat(clean)
	if err != nil {
		fail(clean, "本机找不到该图片文件")
		return
	}
	if info.IsDir() {
		fail(clean, "目标路径是目录，不是图片文件")
		return
	}
	if info.Size() <= 0 || info.Size() > maxLocalImageBytes {
		fail(clean, "图片超过 12 MB 直读上限或为空文件")
		return
	}
	raw, err := os.ReadFile(clean)
	if err != nil {
		fail(clean, "读取本机图片失败，请检查文件权限")
		return
	}
	dataURL := "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw)
	o.sendEnv("fs.readImage.result", "", "", map[string]any{
		"ok":        true,
		"requestId": requestID,
		"path":      clean,
		"name":      filepath.Base(clean),
		"mimeType":  mime,
		"size":      int64(len(raw)),
		"modTimeMs": info.ModTime().UnixMilli(),
		"dataUrl":   dataURL,
	})
}

func (o *Orchestrator) allowedUploadRoots() []string {
	if isCloudSandboxMode() {
		return cloudSandboxUploadRoots()
	}
	candidates := make([]string, 0, 12)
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

	homeReal := ""
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		if hr, rerr := filepath.EvalSymlinks(home); rerr == nil {
			homeReal = filepath.Clean(hr)
		} else {
			homeReal = filepath.Clean(home)
		}
		candidates = append(candidates,
			filepath.Join(home, "Desktop"),
			filepath.Join(home, "Downloads"),
			filepath.Join(home, "Pictures"),
			filepath.Join(home, "Documents"),
		)
	}

	out := make([]string, 0, len(candidates))
	seen := map[string]bool{}
	for _, raw := range candidates {
		p := resolveLocalPath(raw)
		if p == "" || !filepath.IsAbs(p) {
			continue
		}
		st, err := os.Stat(p)
		if err != nil || !st.IsDir() {
			continue
		}
		realPath, err := filepath.EvalSymlinks(p)
		if err != nil {
			continue
		}
		realPath = filepath.Clean(realPath)
		if config.IsFilesystemRoot(realPath) || (homeReal != "" && realPath == homeReal) {
			continue
		}
		if isSensitiveUploadDir(realPath) {
			continue
		}
		if !seen[realPath] {
			seen[realPath] = true
			out = append(out, realPath)
		}
	}
	return out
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
	p := strings.TrimSpace(rawPath)
	p = strings.TrimPrefix(p, "file://")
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
	roots := o.allowedUploadRoots()
	if !isWithinAnyRoot(realDir, roots) {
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
		stem = safeName
		ext = ""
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

func (o *Orchestrator) cleanupExpiredUploadsLocked(now time.Time) {
	for id, sess := range o.fsUploads {
		if sess == nil {
			delete(o.fsUploads, id)
			continue
		}
		if now.Sub(sess.updatedAt) > uploadSessionTTL {
			if sess.file != nil {
				_ = sess.file.Close()
			}
			if sess.tmpPath != "" {
				_ = os.Remove(sess.tmpPath)
			}
			delete(o.fsUploads, id)
		}
	}
}

func (o *Orchestrator) abortUploadSessionLocked(requestID string) {
	if o.fsUploads == nil {
		return
	}
	if sess, ok := o.fsUploads[requestID]; ok {
		if sess != nil {
			if sess.file != nil {
				_ = sess.file.Close()
			}
			if sess.tmpPath != "" {
				_ = os.Remove(sess.tmpPath)
			}
		}
		delete(o.fsUploads, requestID)
	}
}

// handleFSUploadFile writes a single-frame (<= 4 MiB) direct upload to an allowlisted local directory.
func (o *Orchestrator) handleFSUploadFile(requestID, dirPath, workspacePath, fileName string, declaredSize int64, dataBase64 string) {
	fail := func(msg string) {
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"error":     msg,
		})
	}
	if strings.TrimSpace(requestID) == "" {
		fail("缺少上传请求标识")
		return
	}
	if declaredSize <= 0 {
		fail("不支持上传空文件（0 B）")
		return
	}
	if declaredSize > maxLocalUploadBytes {
		fail("文件超过 25 MiB 直传上限")
		return
	}
	realDir, err := o.validateUploadDir(dirPath, workspacePath)
	if err != nil {
		fail(err.Error())
		return
	}
	safeName, err := sanitizeUploadFileName(fileName)
	if err != nil {
		fail(err.Error())
		return
	}
	if isSensitiveLocalPath(filepath.Join(realDir, safeName)) {
		fail("出于安全策略，已拦截敏感凭证/密钥文件的上传")
		return
	}
	raw, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		fail("文件内容解码失败")
		return
	}
	if len(raw) <= 0 {
		fail("不支持上传空文件（0 B）")
		return
	}
	if int64(len(raw)) > maxLocalUploadBytes {
		fail("文件超过 25 MiB 直传上限")
		return
	}
	if int64(len(raw)) != declaredSize {
		fail("文件大小校验不一致，请重试")
		return
	}

	finalPath, savedName, renamed, f, err := allocateUniqueUploadFile(realDir, safeName)
	if err != nil {
		fail(err.Error())
		return
	}
	if _, werr := f.Write(raw); werr != nil {
		_ = f.Close()
		_ = os.Remove(finalPath)
		fail("写入本机文件失败，请检查磁盘空间与权限")
		return
	}
	if cerr := f.Close(); cerr != nil {
		_ = os.Remove(finalPath)
		fail("保存本机文件失败")
		return
	}

	var modTimeMs int64
	if st, serr := os.Stat(finalPath); serr == nil {
		modTimeMs = st.ModTime().UnixMilli()
	}
	o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
		"ok":        true,
		"requestId": requestID,
		"dirPath":   realDir,
		"savedName": savedName,
		"savedPath": finalPath,
		"renamed":   renamed,
		"size":      int64(len(raw)),
		"modTimeMs": modTimeMs,
	})
}

// handleFSUploadChunk receives sequential 1 MiB raw chunks for direct uploads up to 25 MiB.
// Must be invoked serially from HandleIncoming (no concurrent goroutine per chunk) to preserve ordering.
func (o *Orchestrator) handleFSUploadChunk(
	requestID, dirPath, workspacePath, fileName string,
	totalSize int64,
	chunkIndex, totalChunks int,
	dataBase64 string,
) {
	fail := func(msg string) {
		o.fsUploadsMu.Lock()
		o.abortUploadSessionLocked(requestID)
		o.fsUploadsMu.Unlock()
		o.sendEnv("fs.uploadFile.ack", "", "", map[string]any{
			"ok":         false,
			"requestId":  requestID,
			"chunkIndex": chunkIndex,
			"error":      msg,
		})
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"error":     msg,
		})
	}

	if strings.TrimSpace(requestID) == "" {
		fail("缺少上传请求标识")
		return
	}
	if totalSize <= 0 {
		fail("不支持上传空文件（0 B）")
		return
	}
	if totalSize > maxLocalUploadBytes {
		fail("文件超过 25 MiB 直传上限")
		return
	}
	if totalChunks < 1 || totalChunks > maxUploadTotalChunks || chunkIndex < 0 || chunkIndex >= totalChunks {
		fail("上传分片参数无效")
		return
	}
	raw, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		fail("分片数据解码失败")
		return
	}
	if len(raw) == 0 {
		fail("不支持上传空分片")
		return
	}

	o.fsUploadsMu.Lock()
	if o.fsUploads == nil {
		o.fsUploads = map[string]*pendingFSUpload{}
	}
	now := time.Now()
	o.cleanupExpiredUploadsLocked(now)

	var sess *pendingFSUpload
	if chunkIndex == 0 {
		o.abortUploadSessionLocked(requestID)
		o.fsUploadsMu.Unlock()

		realDir, verr := o.validateUploadDir(dirPath, workspacePath)
		if verr != nil {
			fail(verr.Error())
			return
		}
		safeName, nerr := sanitizeUploadFileName(fileName)
		if nerr != nil {
			fail(nerr.Error())
			return
		}
		if isSensitiveLocalPath(filepath.Join(realDir, safeName)) {
			fail("出于安全策略，已拦截敏感凭证/密钥文件的上传")
			return
		}
		tmpFile, terr := os.CreateTemp(realDir, uploadTmpPrefix+"*.tmp")
		if terr != nil {
			fail("无法在目标目录创建上传临时文件，请检查目录权限")
			return
		}
		_ = os.Chmod(tmpFile.Name(), 0o600)
		sess = &pendingFSUpload{
			requestID:   requestID,
			realDir:     realDir,
			safeName:    safeName,
			totalSize:   totalSize,
			totalChunks: totalChunks,
			nextChunk:   0,
			written:     0,
			tmpPath:     tmpFile.Name(),
			file:        tmpFile,
			updatedAt:   now,
		}
		o.fsUploadsMu.Lock()
		o.fsUploads[requestID] = sess
	} else {
		var ok bool
		sess, ok = o.fsUploads[requestID]
		if !ok || sess == nil {
			o.fsUploadsMu.Unlock()
			fail("上传会话不存在或已过期，请重试")
			return
		}
	}

	if chunkIndex != sess.nextChunk || totalChunks != sess.totalChunks || totalSize != sess.totalSize {
		o.fsUploadsMu.Unlock()
		fail("上传分片顺序异常，请重试")
		return
	}
	if sess.written+int64(len(raw)) > maxLocalUploadBytes || sess.written+int64(len(raw)) > sess.totalSize {
		o.fsUploadsMu.Unlock()
		fail("文件超过 25 MiB 直传上限")
		return
	}

	if _, werr := sess.file.Write(raw); werr != nil {
		o.fsUploadsMu.Unlock()
		fail("写入分片数据失败，请检查磁盘空间与权限")
		return
	}
	sess.written += int64(len(raw))
	sess.nextChunk++
	sess.updatedAt = now
	receivedBytes := sess.written
	isFinal := sess.nextChunk == sess.totalChunks
	if isFinal {
		delete(o.fsUploads, requestID)
	}
	o.fsUploadsMu.Unlock()

	o.sendEnv("fs.uploadFile.ack", "", "", map[string]any{
		"ok":            true,
		"requestId":     requestID,
		"chunkIndex":    chunkIndex,
		"receivedBytes": receivedBytes,
	})

	if !isFinal {
		return
	}

	if cerr := sess.file.Close(); cerr != nil {
		_ = os.Remove(sess.tmpPath)
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"error":     "关闭上传临时文件失败",
		})
		return
	}
	defer os.Remove(sess.tmpPath)

	if sess.written != sess.totalSize {
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"error":     "文件分片大小校验不一致，请重试",
		})
		return
	}

	finalPath, savedName, renamed, dst, aerr := allocateUniqueUploadFile(sess.realDir, sess.safeName)
	if aerr != nil {
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"error":     aerr.Error(),
		})
		return
	}
	src, serr := os.Open(sess.tmpPath)
	if serr != nil {
		_ = dst.Close()
		_ = os.Remove(finalPath)
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"error":     "读取上传临时文件失败",
		})
		return
	}
	copied, cpyErr := io.Copy(dst, src)
	_ = src.Close()
	closeErr := dst.Close()
	if cpyErr != nil || closeErr != nil || copied != sess.written {
		_ = os.Remove(finalPath)
		o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"error":     "保存最终上传文件失败",
		})
		return
	}

	var modTimeMs int64
	if st, statErr := os.Stat(finalPath); statErr == nil {
		modTimeMs = st.ModTime().UnixMilli()
	}
	o.sendEnv("fs.uploadFile.result", "", "", map[string]any{
		"ok":        true,
		"requestId": requestID,
		"dirPath":   sess.realDir,
		"savedName": savedName,
		"savedPath": finalPath,
		"renamed":   renamed,
		"size":      copied,
		"modTimeMs": modTimeMs,
	})
}
