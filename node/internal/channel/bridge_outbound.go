package channel

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (b *Bridge) sendReply(target OutboundTarget, title, text string) {
	b.mu.Lock()
	adapter := b.adapters[target.Channel]
	b.mu.Unlock()
	if adapter == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := adapter.SendText(ctx, target, title, text); err != nil {
		slog.Warn("channel send reply failed", "channel", target.Channel, "err", err)
	}
}

func (b *Bridge) sendMediaItems(target OutboundTarget, items []outboundMediaItem) {
	b.mu.Lock()
	adapter := b.adapters[target.Channel]
	b.mu.Unlock()
	if adapter == nil || len(items) == 0 {
		return
	}
	seen := map[string]bool{}
	sent := 0
	for _, it := range items {
		p := strings.TrimSpace(it.Path)
		if p == "" || seen[p] || sent >= 4 {
			continue
		}
		seen[p] = true
		if isBlockedChannelFilePath(p) {
			continue
		}
		st, err := os.Stat(p)
		if err != nil || st.IsDir() || st.Size() <= 0 || st.Size() > maxChannelMediaBytes {
			continue
		}
		// If this is a local HTML file, render a visual PNG preview first (best-effort)
		// so mobile IM users (WeChat / Feishu) immediately see the rendered page in chat.
		if isHTMLFilePath(p) {
			if pngPath, cleanup, rerr := renderHTMLPreviewPNG(context.Background(), p); rerr == nil && pngPath != "" {
				previewName := strings.TrimSuffix(filepath.Base(p), filepath.Ext(p)) + "-preview.png"
				pctx, pcancel := context.WithTimeout(context.Background(), 30*time.Second)
				if perr := adapter.SendMedia(pctx, target, pngPath, previewName, "image/png"); perr != nil {
					slog.Warn("channel send html preview failed", "channel", target.Channel, "path", p, "err", perr)
				}
				pcancel()
				if cleanup != nil {
					cleanup()
				}
			}
		}

		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		err = adapter.SendMedia(ctx, target, p, it.Name, it.MimeType)
		cancel()
		if err != nil {
			slog.Warn("channel send media failed", "channel", target.Channel, "path", p, "err", err)
		} else {
			sent++
		}
	}
}

func isBlockedChannelFilePath(cleanPath string) bool {
	low := strings.ToLower(filepath.ToSlash(cleanPath))
	base := strings.ToLower(filepath.Base(cleanPath))
	if base == ".env" || strings.HasPrefix(base, ".env.") || base == "node.json" || base == "channels.json" ||
		base == "id_rsa" || base == "id_ed25519" {
		return true
	}
	ext := strings.ToLower(filepath.Ext(base))
	if ext == ".pem" || ext == ".key" || ext == ".p12" || ext == ".pfx" {
		return true
	}
	for _, seg := range []string{"/.ssh/", "/.aws/", "/.gnupg/", "/.kube/"} {
		if strings.Contains(low, seg) {
			return true
		}
	}
	return false
}

func extractFileLinksFromText(text string) []outboundMediaItem {
	matches := fileLinkRe.FindAllStringSubmatch(text, -1)
	if len(matches) == 0 {
		return nil
	}
	out := make([]outboundMediaItem, 0, len(matches))
	for _, m := range matches {
		if len(m) < 2 {
			continue
		}
		p := decodeChannelPath(m[1])
		if !filepath.IsAbs(p) || !isChannelDeliverableExt(filepath.Ext(p)) {
			continue
		}
		out = append(out, outboundMediaItem{Path: p, Name: filepath.Base(p)})
	}
	return out
}
