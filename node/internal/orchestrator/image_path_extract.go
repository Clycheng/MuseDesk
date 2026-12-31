package orchestrator

import (
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const maxExtractedImagesPerMessage = 12

var (
	reSafeMarkdownImg = regexp.MustCompile(`(?i)!?\[[^\]]*\]\((file://)?([^)\s]+)\)`)
	reSafeBareFileURL = regexp.MustCompile(`(?i)file://([^\s)"'<>]+)`)
	reSafePlainAbsImg = regexp.MustCompile(`(?i)(?:^|[\s` + "`" + `"'(])(/[^)\s` + "`" + `"']+\.(?:png|jpe?g|webp|gif))`)
)

func isBlockedImagePath(cleanPath string) bool {
	low := strings.ToLower(filepath.ToSlash(cleanPath))
	base := strings.ToLower(filepath.Base(cleanPath))
	if base == ".env" || strings.HasPrefix(base, ".env.") || base == "node.json" || base == "channels.json" ||
		base == "id_rsa" || base == "id_ed25519" {
		return true
	}
	switch strings.ToLower(filepath.Ext(base)) {
	case ".pem", ".key", ".p12", ".pfx":
		return true
	}
	for _, seg := range []string{"/.ssh/", "/.aws/", "/.gnupg/", "/.kube/"} {
		if strings.Contains(low, seg) {
			return true
		}
	}
	return false
}

func isAllowedRasterImageExt(p string) bool {
	ext := strings.ToLower(filepath.Ext(p))
	return ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".webp" || ext == ".gif"
}

func evalRealOrClean(p string) string {
	if real, err := filepath.EvalSymlinks(p); err == nil {
		return real
	}
	return filepath.Clean(p)
}

func isRealPathWithinRoots(realPath string, allowedRoots []string) bool {
	if realPath == "" || len(allowedRoots) == 0 {
		return false
	}
	sep := string(filepath.Separator)
	for _, rawRoot := range allowedRoots {
		root := strings.TrimSpace(rawRoot)
		if root == "" {
			continue
		}
		if strings.HasSuffix(root, "*") {
			prefix := strings.TrimSuffix(filepath.Base(root), "*")
			if prefix == "" {
				continue
			}
			rel, err := filepath.Rel(evalRealOrClean(filepath.Dir(root)), realPath)
			if err == nil && rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+sep) && !filepath.IsAbs(rel) &&
				strings.HasPrefix(strings.SplitN(filepath.ToSlash(rel), "/", 2)[0], prefix) {
				return true
			}
			continue
		}
		if rel, err := filepath.Rel(evalRealOrClean(root), realPath); err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+sep) && !filepath.IsAbs(rel) {
			return true
		}
	}
	return false
}

func resolveSafeImageCandidate(raw string, allowedRoots []string, blockedCheck func(string) bool) (string, bool) {
	cand := strings.TrimSpace(raw)
	if i := strings.IndexAny(cand, "#?"); i >= 0 {
		cand = cand[:i]
	}
	cand = strings.TrimPrefix(cand, "file://")
	if decoded, err := url.PathUnescape(cand); err == nil {
		cand = decoded
	}
	if cand == "" || strings.ContainsRune(cand, '\x00') || !filepath.IsAbs(cand) {
		return "", false
	}
	cleanCand := filepath.Clean(cand)
	if !isAllowedRasterImageExt(cleanCand) || (blockedCheck != nil && blockedCheck(cleanCand)) {
		return "", false
	}
	realPath, err := filepath.EvalSymlinks(cleanCand)
	if err != nil || !isAllowedRasterImageExt(realPath) || (blockedCheck != nil && blockedCheck(realPath)) || !isRealPathWithinRoots(realPath, allowedRoots) {
		return "", false
	}
	if info, err := os.Stat(realPath); err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxAttachmentBytes {
		return "", false
	}
	return realPath, true
}

func extractSafeLocalImagePaths(text string, allowedRoots []string, blockedCheck func(string) bool) []string {
	if text == "" || len(allowedRoots) == 0 {
		return nil
	}
	if blockedCheck == nil {
		blockedCheck = isBlockedImagePath
	}
	seen, out := map[string]bool{}, make([]string, 0, 4)
	tryAdd := func(raw string) {
		if len(out) >= maxExtractedImagesPerMessage {
			return
		}
		if realPath, ok := resolveSafeImageCandidate(raw, allowedRoots, blockedCheck); ok && !seen[realPath] {
			seen[realPath] = true
			out = append(out, realPath)
		}
	}
	for _, m := range reSafeMarkdownImg.FindAllStringSubmatch(text, -1) {
		tryAdd(m[2])
	}
	for _, re := range []*regexp.Regexp{reSafeBareFileURL, reSafePlainAbsImg} {
		for _, m := range re.FindAllStringSubmatch(text, -1) {
			tryAdd(m[1])
		}
	}
	return out
}

func (o *Orchestrator) allowedImageRootsForThread(threadID, wsPath string) []string {
	if strings.TrimSpace(o.tenantRoot) != "" {
		return []string{o.tenantRoot, o.attachmentsDir()}
	}
	roots := make([]string, 0, 12)
	add := func(p string) {
		if clean := strings.TrimSpace(p); clean != "" && filepath.IsAbs(clean) {
			roots = append(roots, clean)
		}
	}
	add(wsPath)
	if threadID != "" {
		o.mu.Lock()
		if th, ok := o.threads[threadID]; ok && th != nil {
			add(th.WorkspacePath)
		}
		o.mu.Unlock()
		if row := o.resolveWorkspaceRowForThread(threadID, wsPath); row != nil {
			add(row.RootPath)
			for _, ar := range row.AllowedRoots {
				add(ar)
			}
		}
	} else if o.store != nil {
		if list, err := o.store.ListWorkspaces(); err == nil {
			for _, w := range list {
				add(w.RootPath)
				for _, ar := range w.AllowedRoots {
					add(ar)
				}
			}
		}
	}
	roots = append(roots, o.attachmentsDir(), o.generalWorkspaceDir(), filepath.Join(o.dataDir, "general"))
	if home, err := os.UserHomeDir(); err == nil && strings.TrimSpace(home) != "" {
		roots = append(roots, filepath.Join(home, ".gemini", "antigravity-cli", "brain"), filepath.Join(home, ".codex", "generated_images"))
	}
	if tmp := strings.TrimSpace(os.TempDir()); tmp != "" {
		roots = append(roots, filepath.Join(tmp, "musedesk-*"))
	}
	return roots
}

// AllowedMediaRootsForThread implements channel.MediaRootsProvider.
func (o *Orchestrator) AllowedMediaRootsForThread(threadID string) []string {
	return o.allowedImageRootsForThread(strings.TrimSpace(threadID), "")
}
