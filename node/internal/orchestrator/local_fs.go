package orchestrator

import (
	"encoding/base64"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const (
	maxLocalImageBytes = 20 << 20  // 20 MiB max single streamed image
	maxLocalFileBytes  = 200 << 20 // 200 MiB max streamed file via 1 MiB chunks
	singleFrameMaxSize = 4 << 20   // files <= 4 MiB return in one frame; larger stream in chunks
	localFileChunkSize = 1 << 20   // 1 MiB raw (~1.33 MiB base64) per WS frame
	maxInlineTextBytes = 2 << 20   // 2 MiB max inline text preview
	maxFSListEntries   = 300
)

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

func resolveLocalPath(raw string) string {
	p := strings.TrimSpace(raw)
	if strings.HasPrefix(p, "file://") {
		p = strings.TrimPrefix(p, "file://")
	}
	// Strip optional :line or #L12 suffix if clicked from markdown link
	if idx := strings.Index(p, "#"); idx > 0 {
		p = p[:idx]
	}
	if p == "" {
		return ""
	}
	if p == "~" || strings.HasPrefix(p, "~/") {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if p == "~" {
				p = home
			} else {
				p = filepath.Join(home, p[2:])
			}
		}
	}
	return filepath.Clean(p)
}

func (o *Orchestrator) buildFSShortcuts(workspacePath string) []fsShortcut {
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
	target := resolveLocalPath(rawPath)
	if target == "" {
		if len(shortcuts) > 0 {
			target = shortcuts[0].Path
		} else if home, err := os.UserHomeDir(); err == nil {
			target = home
		}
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
		"shortcuts":  shortcuts,
		"entries":    entries,
		"imageCount": len(images),
		"truncated":  truncated,
	})
}

func isSensitiveLocalPath(cleanPath string) bool {
	low := strings.ToLower(filepath.ToSlash(cleanPath))
	base := strings.ToLower(filepath.Base(cleanPath))
	if base == ".env" || strings.HasPrefix(base, ".env.") || strings.HasSuffix(base, ".env") {
		return true
	}
	if base == "node.json" || base == "channels.json" || base == "credentials.json" ||
		base == ".netrc" || base == ".npmrc" || base == ".pypirc" ||
		base == "id_rsa" || base == "id_ed25519" || base == "id_ecdsa" || base == "id_dsa" {
		return true
	}
	ext := strings.ToLower(filepath.Ext(base))
	if ext == ".pem" || ext == ".key" || ext == ".p12" || ext == ".pfx" || ext == ".kdbx" || ext == ".jks" {
		return true
	}
	for _, seg := range []string{"/.ssh/", "/.aws/", "/.gnupg/", "/.kube/", "/keychains/"} {
		if strings.Contains(low, seg) {
			return true
		}
	}
	return false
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
	clean := resolveLocalPath(rawPath)
	fail := func(msg string) {
		o.sendEnv("fs.readFile.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"path":      clean,
			"error":     msg,
		})
	}
	if clean == "" || !filepath.IsAbs(clean) {
		fail("需要有效的本机文件绝对路径")
		return
	}
	if isSensitiveLocalPath(clean) {
		fail("出于安全策略，已拦截敏感凭证/密钥文件的远程读取")
		return
	}
	info, err := os.Stat(clean)
	if err != nil {
		fail("本机找不到该文件")
		return
	}
	if info.IsDir() {
		fail("目标路径是目录，不是文件")
		return
	}
	if info.Size() <= 0 || info.Size() > maxLocalFileBytes {
		fail("文件为空或超过 200 MB 直读上限")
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
			fail("读取本机文件失败，请检查文件权限")
			return
		}
		defer f.Close()

		totalSize := info.Size()
		totalChunks := int((totalSize + localFileChunkSize - 1) / localFileChunkSize)
		buf := make([]byte, localFileChunkSize)
		for idx := 0; idx < totalChunks; idx++ {
			n, rerr := io.ReadFull(f, buf)
			if rerr != nil && rerr != io.EOF && rerr != io.ErrUnexpectedEOF {
				fail("分片读取本机文件失败")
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
		fail("读取本机文件失败，请检查文件权限")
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
	clean := resolveLocalPath(rawPath)
	fail := func(msg string) {
		o.sendEnv("fs.readImage.result", "", "", map[string]any{
			"ok":        false,
			"requestId": requestID,
			"path":      clean,
			"error":     msg,
		})
	}
	if clean == "" || !filepath.IsAbs(clean) {
		fail("需要有效的本机图片绝对路径")
		return
	}
	mime := localImageMime(clean)
	if mime == "" {
		fail("仅支持预览图片文件（PNG / JPG / WebP / GIF / SVG / AVIF）")
		return
	}
	info, err := os.Stat(clean)
	if err != nil {
		fail("本机找不到该图片文件")
		return
	}
	if info.IsDir() {
		fail("目标路径是目录，不是图片文件")
		return
	}
	if info.Size() <= 0 || info.Size() > maxLocalImageBytes {
		fail("图片超过 12 MB 直读上限或为空文件")
		return
	}
	raw, err := os.ReadFile(clean)
	if err != nil {
		fail("读取本机图片失败，请检查文件权限")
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
