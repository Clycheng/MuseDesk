package orchestrator

import (
	"encoding/base64"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

var fileExtMimeMap = map[string]string{
	".pdf":      "application/pdf",
	".zip":      "application/zip",
	".gz":       "application/gzip",
	".tgz":      "application/gzip",
	".json":     "application/json",
	".jsonl":    "application/json",
	".csv":      "text/csv; charset=utf-8",
	".tsv":      "text/tab-separated-values; charset=utf-8",
	".md":       "text/markdown; charset=utf-8",
	".markdown": "text/markdown; charset=utf-8",
	".txt":      "text/plain; charset=utf-8",
	".log":      "text/plain; charset=utf-8",
	".go":       "text/plain; charset=utf-8",
	".ts":       "text/plain; charset=utf-8",
	".tsx":      "text/plain; charset=utf-8",
	".js":       "text/plain; charset=utf-8",
	".py":       "text/plain; charset=utf-8",
	".yaml":     "text/plain; charset=utf-8",
	".yml":      "text/plain; charset=utf-8",
	".toml":     "text/plain; charset=utf-8",
	".sql":      "text/plain; charset=utf-8",
	".sh":       "text/plain; charset=utf-8",
	".css":      "text/plain; charset=utf-8",
	".html":     "text/plain; charset=utf-8",
	".mp4":      "video/mp4",
	".m4v":      "video/mp4",
	".webm":     "video/webm",
	".mov":      "video/quicktime",
	".mp3":      "audio/mpeg",
	".wav":      "audio/wav",
	".m4a":      "audio/mp4",
	".ogg":      "audio/ogg",
	".docx":     "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xlsx":     "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".pptx":     "application/vnd.openxmlformats-officedocument.presentationml.presentation",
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
	if m, ok := fileExtMimeMap[strings.ToLower(filepath.Ext(p))]; ok {
		return m
	}
	return "application/octet-stream"
}

func validateReadableLocalFile(rawPath string) (clean string, info os.FileInfo, failPath, errMsg string) {
	if err := config.ValidateUnsafeWindowsPath(rawPath); err != nil {
		return "", nil, "", "出于安全策略，已拦截不安全的路径格式"
	}
	clean = resolveLocalPath(rawPath)
	if clean == "" || !filepath.IsAbs(clean) {
		return "", nil, clean, "需要有效的本机文件绝对路径"
	}
	if isSensitiveLocalPath(clean) {
		return "", nil, clean, "出于安全策略，已拦截敏感凭证/密钥文件的远程读取"
	}
	if realPath, rerr := filepath.EvalSymlinks(clean); rerr == nil && isSensitiveLocalPath(realPath) {
		return "", nil, clean, "出于安全策略，已拦截敏感凭证/密钥文件的远程读取"
	}
	if sandboxed, serr := validateCloudSandboxFSPath(clean); serr != nil {
		return "", nil, clean, serr.Error()
	} else if isCloudSandboxMode() {
		clean = sandboxed
	}
	info, err := os.Stat(clean)
	if err != nil {
		return "", nil, clean, "本机找不到该文件"
	}
	if info.IsDir() {
		return "", nil, clean, "目标路径是目录，不是文件"
	}
	if info.Size() <= 0 || info.Size() > maxLocalFileBytes {
		return "", nil, clean, "文件为空或超过 200 MB 直读上限"
	}
	return clean, info, "", ""
}

func (o *Orchestrator) streamLocalFileChunks(clean, requestID, ext, mime string, info os.FileInfo, isImg bool, fail func(string, string)) {
	f, err := os.Open(clean)
	if err != nil {
		fail(clean, "读取本机文件失败，请检查文件权限")
		return
	}
	defer func() { _ = f.Close() }()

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
			"requestId": requestID, "path": clean, "name": filepath.Base(clean),
			"ext": strings.TrimPrefix(ext, "."), "mimeType": mime, "size": totalSize,
			"chunkIndex": idx, "totalChunks": totalChunks, "dataBase64": base64.StdEncoding.EncodeToString(buf[:n]),
		})
	}
	o.sendEnv("fs.readFile.result", "", "", map[string]any{
		"ok": true, "chunked": true, "totalChunks": totalChunks, "requestId": requestID,
		"path": clean, "name": filepath.Base(clean), "ext": strings.TrimPrefix(ext, "."),
		"mimeType": mime, "size": totalSize, "modTimeMs": info.ModTime().UnixMilli(),
		"isImage": isImg, "isText": false,
	})
}

// handleFSReadFile streams a non-sensitive local file on demand (zero cloud storage, zero copying).
func (o *Orchestrator) handleFSReadFile(rawPath, requestID string) {
	fail := func(cleanPath, msg string) {
		o.sendEnv("fs.readFile.result", "", "", map[string]any{
			"ok": false, "requestId": requestID, "path": cleanPath, "error": msg,
		})
	}
	clean, info, failPath, errMsg := validateReadableLocalFile(rawPath)
	if errMsg != "" {
		fail(failPath, errMsg)
		return
	}
	ext := strings.ToLower(filepath.Ext(clean))
	mime := fileMimeFromExt(clean)
	isImg := localImageMime(clean) != ""
	if info.Size() > singleFrameMaxSize {
		o.streamLocalFileChunks(clean, requestID, ext, mime, info, isImg, fail)
		return
	}
	raw, err := os.ReadFile(clean)
	if err != nil {
		fail(clean, "读取本机文件失败，请检查文件权限")
		return
	}
	isText := !isImg && isPreviewableTextExt(ext) && len(raw) <= maxInlineTextBytes
	body := map[string]any{
		"ok": true, "requestId": requestID, "path": clean, "name": filepath.Base(clean),
		"ext": strings.TrimPrefix(ext, "."), "mimeType": mime, "size": int64(len(raw)),
		"modTimeMs": info.ModTime().UnixMilli(), "isImage": isImg, "isText": isText,
		"dataUrl": "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw),
	}
	if isText {
		body["textContent"] = string(raw)
	}
	o.sendEnv("fs.readFile.result", "", "", body)
}

// handleFSReadImage streams a single local image directly from disk over WSS with strict image-only validation.
func (o *Orchestrator) handleFSReadImage(rawPath, requestID string) {
	fail := func(cleanPath, msg string) {
		o.sendEnv("fs.readImage.result", "", "", map[string]any{
			"ok": false, "requestId": requestID, "path": cleanPath, "error": msg,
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
	o.sendEnv("fs.readImage.result", "", "", map[string]any{
		"ok": true, "requestId": requestID, "path": clean, "name": filepath.Base(clean),
		"mimeType": mime, "size": int64(len(raw)), "modTimeMs": info.ModTime().UnixMilli(),
		"dataUrl": "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw),
	})
}
