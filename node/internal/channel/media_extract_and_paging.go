package channel

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	maxMediaPerSend, maxCachedMediaItems, maxCachedMediaChats = 4, 20, 200
	mediaPageCacheTTL                                         = 30 * time.Minute
)

var (
	reViewMediaCmd       = regexp.MustCompile(`^看图\s*(\d+)(?:\s*[-~至到]\s*(\d+))?$`)
	reChannelMarkdownImg = regexp.MustCompile(`(?i)!?\[[^\]]*\]\((file://)?([^)\s]+)\)`)
	reChannelPlainAbsImg = regexp.MustCompile(`(?i)(?:^|[\s` + "`" + `"'(])(/[^)\s` + "`" + `"']+\.(?:png|jpe?g|webp|gif))`)
	deliverableExts      = map[string]bool{".png": true, ".jpg": true, ".jpeg": true, ".webp": true, ".gif": true, ".html": true, ".htm": true, ".pdf": true, ".zip": true, ".csv": true, ".xlsx": true, ".docx": true, ".pptx": true}
)

// MediaRootsProvider enforces strict workspace/artifact allowlist roots for outbound channel media.
type MediaRootsProvider interface {
	AllowedMediaRootsForThread(threadID string) []string
}
type mediaPageCacheEntry struct {
	items    []outboundMediaItem
	cachedAt time.Time
}

func decodeChannelPath(raw string) string {
	p := strings.TrimPrefix(strings.TrimSpace(raw), "file://")
	if i := strings.IndexAny(p, "#?"); i >= 0 {
		p = p[:i]
	}
	if decoded, err := url.PathUnescape(p); err == nil {
		p = decoded
	}
	return strings.TrimSpace(p)
}

func isChannelDeliverableExt(ext string) bool { return deliverableExts[strings.ToLower(ext)] }

func evalChannelRealOrClean(p string) string {
	if real, err := filepath.EvalSymlinks(p); err == nil {
		return real
	}
	return filepath.Clean(p)
}

func isPathWithinChannelRoots(realPath string, allowedRoots []string) bool {
	sep := string(filepath.Separator)
	for _, rawRoot := range allowedRoots {
		root := strings.TrimSpace(rawRoot)
		if root == "" {
			continue
		}
		if prefix, ok := strings.CutSuffix(filepath.Base(root), "*"); ok && strings.HasSuffix(root, "*") {
			if rel, err := filepath.Rel(evalChannelRealOrClean(filepath.Dir(root)), realPath); prefix != "" && err == nil &&
				rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+sep) && !filepath.IsAbs(rel) &&
				strings.HasPrefix(strings.SplitN(filepath.ToSlash(rel), "/", 2)[0], prefix) {
				return true
			}
			continue
		}
		if rel, err := filepath.Rel(evalChannelRealOrClean(root), realPath); err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+sep) && !filepath.IsAbs(rel) {
			return true
		}
	}
	return false
}

func collectChannelMediaCandidates(text string, existing []outboundMediaItem) []outboundMediaItem {
	candidates := append(append([]outboundMediaItem(nil), existing...), extractFileLinksFromText(text)...)
	for _, m := range reChannelMarkdownImg.FindAllStringSubmatch(text, -1) {
		if p := decodeChannelPath(m[2]); filepath.IsAbs(p) && isChannelImageExt(p, "") {
			candidates = append(candidates, outboundMediaItem{Path: p, Name: filepath.Base(p)})
		}
	}
	for _, m := range reChannelPlainAbsImg.FindAllStringSubmatch(text, -1) {
		if p := decodeChannelPath(m[1]); filepath.IsAbs(p) && isChannelImageExt(p, "") {
			candidates = append(candidates, outboundMediaItem{Path: p, Name: filepath.Base(p)})
		}
	}
	return candidates
}

func resolveSafeChannelMediaItem(it outboundMediaItem, seen map[string]bool, allowedRoots []string, enforceRoots bool) (outboundMediaItem, bool, bool) {
	p := decodeChannelPath(it.Path)
	if p == "" || strings.ContainsRune(p, '\x00') || !filepath.IsAbs(p) {
		return outboundMediaItem{}, false, false
	}
	cleanP := filepath.Clean(p)
	realP, err := filepath.EvalSymlinks(cleanP)
	if err != nil || seen[realP] || isBlockedChannelFilePath(cleanP) || isBlockedChannelFilePath(realP) {
		return outboundMediaItem{}, false, false
	}
	if enforceRoots && !isPathWithinChannelRoots(realP, allowedRoots) {
		return outboundMediaItem{}, false, false
	}
	if st, err := os.Stat(realP); err != nil || !st.Mode().IsRegular() || st.Size() <= 0 || st.Size() > maxChannelMediaBytes {
		return outboundMediaItem{}, false, false
	}
	seen[realP] = true
	name := strings.TrimSpace(it.Name)
	if name == "" || !strings.EqualFold(filepath.Ext(name), filepath.Ext(realP)) {
		name = filepath.Base(realP)
	}
	item := outboundMediaItem{Path: realP, Name: name, MimeType: it.MimeType}
	if isChannelImageExt(realP, "") {
		return item, true, true
	}
	return item, false, isChannelDeliverableExt(filepath.Ext(realP))
}

func extractPrioritizedChannelMedia(text string, existing []outboundMediaItem, allowedRoots []string, enforceRoots bool) []outboundMediaItem {
	seen, images, docs := map[string]bool{}, make([]outboundMediaItem, 0, 4), make([]outboundMediaItem, 0, 2)
	for _, it := range collectChannelMediaCandidates(text, existing) {
		item, isImg, ok := resolveSafeChannelMediaItem(it, seen, allowedRoots, enforceRoots)
		if !ok {
			continue
		}
		if isImg {
			images = append(images, item)
		} else {
			docs = append(docs, item)
		}
	}
	out := append(images, docs...)
	return out[:min(len(out), maxCachedMediaItems)]
}

func (b *Bridge) preparePagedMediaForChat(key, threadID, text string, existing []outboundMediaItem) ([]outboundMediaItem, string) {
	var roots []string
	var enforce bool
	if prov, ok := b.backend.(MediaRootsProvider); ok {
		roots, enforce = prov.AllowedMediaRootsForThread(threadID), true
	}
	valid := extractPrioritizedChannelMedia(text, existing, roots, enforce)
	if len(valid) == 0 {
		return nil, ""
	}
	b.mu.Lock()
	if b.cachedMedia == nil {
		b.cachedMedia = map[string]mediaPageCacheEntry{}
	}
	now := b.currentTimeLocked()
	for k, e := range b.cachedMedia {
		if len(b.cachedMedia) >= maxCachedMediaChats && now.Sub(e.cachedAt) >= mediaPageCacheTTL {
			delete(b.cachedMedia, k)
		}
	}
	b.cachedMedia[key] = mediaPageCacheEntry{items: append([]outboundMediaItem(nil), valid...), cachedAt: now}
	b.mu.Unlock()
	if len(valid) <= maxMediaPerSend {
		return valid, ""
	}
	return valid[:maxMediaPerSend], fmt.Sprintf("📷 已自动发送前 %d 张（共 %d 张），回复「看图 5」或「看图 5-%d」按需查看其余截图", maxMediaPerSend, len(valid), min(8, len(valid)))
}

func (b *Bridge) sendReplyWithPagedMedia(target OutboundTarget, threadID, title, rawSource, formattedBody string, existing []outboundMediaItem) {
	firstBatch, mediaHint := b.preparePagedMediaForChat(chatKey(target.Channel, target.ChatID), threadID, rawSource, existing)
	if mediaHint != "" && formattedBody != "" {
		formattedBody += "\n\n" + mediaHint
	} else if mediaHint != "" {
		formattedBody = mediaHint
	}
	if formattedBody != "" {
		b.sendReply(target, title, formattedBody)
	}
	if len(firstBatch) > 0 {
		b.sendMediaItems(target, firstBatch)
	}
}

func (b *Bridge) handleMediaPageCommand(target OutboundTarget, key, text string) bool {
	m := reViewMediaCmd.FindStringSubmatch(strings.TrimSpace(text))
	if len(m) < 2 {
		return false
	}
	startIdx, err1 := strconv.Atoi(m[1])
	endIdx := startIdx
	if v, err2 := strconv.Atoi(m[2]); len(m) >= 3 && m[2] != "" && err2 == nil {
		endIdx = v
	}
	b.mu.Lock()
	entry, ok := b.cachedMedia[key]
	expired := ok && b.currentTimeLocked().Sub(entry.cachedAt) > mediaPageCacheTTL
	if expired {
		delete(b.cachedMedia, key)
	}
	b.mu.Unlock()
	if !ok || expired || len(entry.items) == 0 {
		b.sendReply(target, "MuseDesk 看图", "暂无可拉取的截图缓存（或已超过 30 分钟有效期），请重新触发回复或前往工作台查看。")
		return true
	}
	total := len(entry.items)
	if err1 != nil || startIdx < 1 || startIdx > total || endIdx < startIdx {
		b.sendReply(target, "MuseDesk 看图", fmt.Sprintf("序号越界：当前共有 %d 张截图，请回复「看图 1-%d」内的有效序号。", total, total))
		return true
	}
	endIdx = min(endIdx, total)
	truncated := endIdx-startIdx+1 > maxMediaPerSend
	if truncated {
		endIdx = startIdx + maxMediaPerSend - 1
	}
	batch := entry.items[startIdx-1 : endIdx]
	go func() {
		b.sendMediaItems(target, batch)
		if truncated && endIdx < total {
			b.sendReply(target, "MuseDesk 看图", fmt.Sprintf("📷 本次已发送第 %d-%d 张（单次上限 %d 张，共 %d 张），回复「看图 %d-%d」继续查看。", startIdx, endIdx, maxMediaPerSend, total, endIdx+1, total))
		}
	}()
	return true
}
