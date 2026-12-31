package orchestrator

import (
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

func stripFileURIScheme(p string) (string, bool) {
	if !strings.HasPrefix(strings.ToLower(p), "file://") {
		return p, true
	}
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
		return "", false
	}
	if len(p) >= 4 && p[0] == '/' && isASCIIAlphaByte(p[1]) && p[2] == ':' && (p[3] == '/' || p[3] == '\\') {
		p = p[1:]
	}
	return p, true
}

func resolveLocalPath(raw string) string {
	p := strings.TrimSpace(raw)
	if p == "" {
		return ""
	}
	var ok bool
	if p, ok = stripFileURIScheme(p); !ok {
		return ""
	}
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

func resolveFSListTarget(rawPath string, shortcuts []fsShortcut) (target, failPath, errMsg string) {
	if strings.TrimSpace(rawPath) != "" {
		if err := config.ValidateUnsafeWindowsPath(rawPath); err != nil {
			return "", "", "出于安全策略，已拦截不安全的路径格式"
		}
	}
	target = resolveLocalPath(rawPath)
	if strings.TrimSpace(rawPath) != "" && target == "" {
		return "", "", "出于安全策略，已拦截不安全的路径格式"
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
		return "", "", serr.Error()
	} else if isCloudSandboxMode() {
		target = sandboxed
	}
	st, err := os.Stat(target)
	if err != nil {
		return "", target, "目录不存在或无访问权限"
	}
	if !st.IsDir() {
		target = filepath.Dir(target)
	}
	return target, "", ""
}

func scanAndSortFSEntries(target string, rawEntries []os.DirEntry, showHidden bool) (entries []fsEntry, imageCount int, truncated bool) {
	var dirs, images, others []fsEntry
	for _, de := range rawEntries {
		name := de.Name()
		if strings.HasPrefix(name, uploadTmpPrefix) || (!showHidden && strings.HasPrefix(name, ".")) {
			continue
		}
		info, err := de.Info()
		if err != nil {
			continue
		}
		full, isDir := filepath.Join(target, name), de.IsDir()
		if !isDir && info.Mode()&os.ModeSymlink != 0 {
			if targetInfo, serr := os.Stat(full); serr == nil {
				isDir, info = targetInfo.IsDir(), targetInfo
			}
		}
		if isDir {
			dirs = append(dirs, fsEntry{Name: name, Path: full, IsDir: true, ModTimeMs: info.ModTime().UnixMilli()})
			continue
		}
		mime := localImageMime(name)
		item := fsEntry{
			Name: name, Path: full, IsImage: mime != "",
			Ext: strings.ToLower(strings.TrimPrefix(filepath.Ext(name), ".")), MimeType: mime,
			Size: info.Size(), ModTimeMs: info.ModTime().UnixMilli(),
		}
		if item.IsImage {
			images = append(images, item)
		} else {
			others = append(others, item)
		}
	}
	sort.Slice(dirs, func(i, j int) bool { return strings.ToLower(dirs[i].Name) < strings.ToLower(dirs[j].Name) })
	sort.Slice(images, func(i, j int) bool {
		if images[i].ModTimeMs != images[j].ModTimeMs {
			return images[i].ModTimeMs > images[j].ModTimeMs
		}
		return strings.ToLower(images[i].Name) < strings.ToLower(images[j].Name)
	})
	sort.Slice(others, func(i, j int) bool { return strings.ToLower(others[i].Name) < strings.ToLower(others[j].Name) })
	entries = make([]fsEntry, 0, len(dirs)+len(images)+len(others))
	entries = append(append(append(entries, dirs...), images...), others...)
	if len(entries) > maxFSListEntries {
		entries, truncated = entries[:maxFSListEntries], true
	}
	return entries, len(images), truncated
}

// handleFSList lists a local directory on demand without reading or persisting any file contents.
func (o *Orchestrator) handleFSList(rawPath, workspacePath string, showHidden bool) {
	shortcuts := o.buildFSShortcuts(workspacePath)
	fail := func(path, msg string) {
		o.sendEnv("fs.list.result", "", "", map[string]any{
			"ok": false, "path": path, "shortcuts": shortcuts, "entries": []fsEntry{}, "error": msg,
		})
	}
	target, failPath, errMsg := resolveFSListTarget(rawPath, shortcuts)
	if errMsg != "" {
		fail(failPath, errMsg)
		return
	}
	rawEntries, err := os.ReadDir(target)
	if err != nil {
		fail(target, "无法读取该目录")
		return
	}
	entries, imageCount, truncated := scanAndSortFSEntries(target, rawEntries, showHidden)
	parent := filepath.Dir(target)
	if parent == target {
		parent = ""
	}
	o.sendEnv("fs.list.result", "", "", map[string]any{
		"ok": true, "path": target, "parentPath": parent, "isGitRepo": isGitRepoDir(target),
		"shortcuts": shortcuts, "entries": entries, "imageCount": imageCount, "truncated": truncated,
	})
}

// isGitRepoDir checks whether rawPath (or any ancestor, up to 32 levels) contains a .git entry.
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
