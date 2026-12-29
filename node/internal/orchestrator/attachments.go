package orchestrator

import (
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func parseSendOptions(body map[string]any) SendOptions {
	var opts SendOptions
	if rawAtts, ok := body["attachments"].([]any); ok {
		for _, item := range rawAtts {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			name, _ := m["name"].(string)
			mime, _ := m["mimeType"].(string)
			b64, _ := m["dataBase64"].(string)
			if b64 == "" {
				continue
			}
			if idx := strings.Index(b64, ","); idx >= 0 && strings.HasPrefix(b64[:idx], "data:") {
				b64 = b64[idx+1:]
			}
			opts.Attachments = append(opts.Attachments, IncomingAttachment{
				Name:       strings.TrimSpace(name),
				MimeType:   strings.TrimSpace(mime),
				DataBase64: b64,
			})
			if len(opts.Attachments) >= maxAttachmentsCount {
				break
			}
		}
	}
	if rawCites, ok := body["citedSessionIds"].([]any); ok {
		for _, item := range rawCites {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				opts.CitedSessionIDs = append(opts.CitedSessionIDs, strings.TrimSpace(s))
			}
		}
	}
	if rawCID, ok := body["clientMsgId"].(string); ok {
		opts.ClientMsgID = sanitizeClientMsgID(rawCID)
	}
	opts.VoiceOrigin = parseVoiceOriginFlag(body)
	return opts
}

func (o *Orchestrator) persistIncomingAttachments(in []IncomingAttachment) ([]protocol.Attachment, []driver.PromptAttachment) {
	if len(in) == 0 {
		return nil, nil
	}
	dir := o.attachmentsDir()
	var meta []protocol.Attachment
	var promptAtts []driver.PromptAttachment
	for idx, a := range in {
		raw, err := base64.StdEncoding.DecodeString(a.DataBase64)
		if err != nil || len(raw) == 0 || len(raw) > maxAttachmentBytes {
			continue
		}
		mime := a.MimeType
		if mime == "" {
			mime = "image/png"
		}
		name := sanitizeAttachmentName(a.Name, mime, idx)
		id := fmt.Sprintf("att_%d_%d", time.Now().UnixNano(), idx)
		fullPath := filepath.Join(dir, id+"-"+name)
		if err := os.WriteFile(fullPath, raw, 0o600); err != nil {
			continue
		}
		meta = append(meta, protocol.Attachment{
			ID:       id,
			Name:     name,
			MimeType: mime,
			Path:     fullPath,
			Size:     int64(len(raw)),
		})
		promptAtts = append(promptAtts, driver.PromptAttachment{
			ID:         id,
			Name:       name,
			MimeType:   mime,
			Path:       fullPath,
			Size:       int64(len(raw)),
			DataBase64: a.DataBase64,
		})
	}
	return meta, promptAtts
}

func sanitizeAttachmentName(name, mime string, idx int) string {
	base := filepath.Base(strings.TrimSpace(name))
	var out strings.Builder
	for _, r := range base {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' {
			out.WriteRune(r)
		}
	}
	clean := strings.Trim(out.String(), ".-_")
	if clean == "" {
		ext := ".bin"
		switch strings.ToLower(mime) {
		case "image/png":
			ext = ".png"
		case "image/jpeg", "image/jpg":
			ext = ".jpg"
		case "image/webp":
			ext = ".webp"
		case "image/gif":
			ext = ".gif"
		case "application/pdf":
			ext = ".pdf"
		case "text/plain", "text/markdown":
			ext = ".txt"
		}
		clean = fmt.Sprintf("attachment-%d%s", idx+1, ext)
	}
	return clean
}

func (o *Orchestrator) handleAttachmentRead(attachmentID string) {
	if !isSafeAttachmentID(attachmentID) {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "无效的附件编号",
		})
		return
	}
	dir := o.attachmentsDir()
	entries, err := os.ReadDir(dir)
	if err != nil {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "附件目录不可读",
		})
		return
	}
	prefix := attachmentID + "-"
	var matchedPath, matchedName string
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if strings.HasPrefix(e.Name(), prefix) {
			matchedPath = filepath.Join(dir, e.Name())
			matchedName = strings.TrimPrefix(e.Name(), prefix)
			break
		}
	}
	if matchedPath == "" {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "附件不存在或已被清理",
		})
		return
	}
	info, err := os.Stat(matchedPath)
	if err != nil || info.IsDir() || info.Size() <= 0 || info.Size() > maxAttachmentBytes {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "附件过大或不可读取",
		})
		return
	}
	raw, err := os.ReadFile(matchedPath)
	if err != nil {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "读取附件失败",
		})
		return
	}
	mime := fileMimeFromExt(matchedName)
	dataURL := "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw)
	body := map[string]any{
		"ok":           true,
		"attachmentId": attachmentID,
		"name":         matchedName,
		"mimeType":     mime,
		"size":         int64(len(raw)),
		"dataUrl":      dataURL,
	}
	if localImageMime(matchedName) == "" && isPreviewableTextExt(filepath.Ext(matchedName)) && len(raw) <= maxInlineTextBytes {
		body["isText"] = true
		body["textContent"] = string(raw)
	}
	o.sendEnv("attachment.read.result", "", "", body)
}

func isSafeAttachmentRune(r rune) bool {
	return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-'
}

func isSafeAttachmentID(id string) bool {
	if !strings.HasPrefix(id, "att_") || len(id) < 8 || len(id) > 80 {
		return false
	}
	for _, r := range id {
		if !isSafeAttachmentRune(r) {
			return false
		}
	}
	return true
}

func imageMimeFromExt(p string) string {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".svg":
		return "image/svg+xml"
	default:
		return ""
	}
}

func loadOutgoingImageBytes(srcPath, name, mime, inlineDataURL string) ([]byte, string, string, bool) {
	if srcPath != "" {
		info, stErr := os.Stat(srcPath)
		if stErr != nil || info.IsDir() || info.Size() <= 0 || info.Size() > maxAttachmentBytes {
			return nil, "", "", false
		}
		raw, err := os.ReadFile(srcPath)
		if err != nil || len(raw) == 0 {
			return nil, "", "", false
		}
		if mime == "" {
			mime = imageMimeFromExt(srcPath)
		}
		if name == "" {
			name = filepath.Base(srcPath)
		}
		return raw, name, mime, true
	}
	if inlineDataURL == "" {
		return nil, "", "", false
	}
	b64 := inlineDataURL
	if comma := strings.Index(inlineDataURL, ","); comma >= 0 && strings.HasPrefix(inlineDataURL, "data:") {
		header := inlineDataURL[5:comma]
		if semi := strings.Index(header, ";"); semi > 0 && mime == "" {
			mime = header[:semi]
		}
		b64 = inlineDataURL[comma+1:]
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(raw) == 0 || len(raw) > maxAttachmentBytes {
		return nil, "", "", false
	}
	return raw, name, mime, true
}

func (o *Orchestrator) persistOutgoingImageAttachment(srcPath, name, mime, inlineDataURL string, idx int) (*protocol.Attachment, string) {
	raw, name, mime, ok := loadOutgoingImageBytes(srcPath, name, mime, inlineDataURL)
	if !ok {
		return nil, ""
	}
	if mime == "" {
		mime = "image/png"
	}
	if !strings.HasPrefix(strings.ToLower(mime), "image/") {
		return nil, ""
	}
	cleanName := sanitizeAttachmentName(name, mime, idx)
	id := fmt.Sprintf("att_%d_%d", time.Now().UnixNano(), idx)
	fullPath := filepath.Join(o.attachmentsDir(), id+"-"+cleanName)
	if err := os.WriteFile(fullPath, raw, 0o600); err != nil {
		return nil, ""
	}
	meta := &protocol.Attachment{
		ID:       id,
		Name:     cleanName,
		MimeType: mime,
		Path:     fullPath,
		Size:     int64(len(raw)),
	}
	preview := ""
	if len(raw) <= maxInlinePreviewBytes {
		preview = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw)
	}
	return meta, preview
}

var (
	reMarkdownFileImg = regexp.MustCompile(`!?\[[^\]]*\]\((file://)?(/[^)\s]+?\.(?:png|jpe?g|webp|gif))\)`)
	rePlainAbsImgPath = regexp.MustCompile(`(?:^|[\s` + "`" + `"'(])(/[^)\s` + "`" + `"']+\.(?:png|jpe?g|webp|gif))`)
)

func extractLocalImagePaths(text string) []string {
	if text == "" {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	add := func(p string) {
		p = strings.TrimSpace(p)
		if p == "" || seen[p] {
			return
		}
		if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Size() > 0 && st.Size() <= maxAttachmentBytes {
			seen[p] = true
			out = append(out, p)
		}
	}
	for _, m := range reMarkdownFileImg.FindAllStringSubmatch(text, -1) {
		if len(m) >= 3 {
			add(m[2])
		}
	}
	for _, m := range rePlainAbsImgPath.FindAllStringSubmatch(text, -1) {
		if len(m) >= 2 {
			add(m[1])
		}
	}
	return out
}

func discoverRecentCodexImages(nativeThreadID string, since time.Time) []string {
	if strings.TrimSpace(nativeThreadID) == "" {
		return nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	dir := filepath.Join(home, ".codex", "generated_images", nativeThreadID)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	cutoff := since.Add(-3 * time.Second)
	var out []string
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if imageMimeFromExt(e.Name()) == "" {
			continue
		}
		info, err := e.Info()
		if err != nil || info.ModTime().Before(cutoff) || info.Size() <= 0 || info.Size() > maxAttachmentBytes {
			continue
		}
		out = append(out, filepath.Join(dir, e.Name()))
	}
	return out
}

func (o *Orchestrator) buildManualCitations(sessionIDs []string) (string, []protocol.MemoryCitation) {
	if o.store == nil || len(sessionIDs) == 0 {
		return "", nil
	}
	var sb strings.Builder
	var cits []protocol.MemoryCitation
	for _, sid := range sessionIDs {
		if sess, err := o.store.GetImportedSession(sid); err == nil && sess != nil {
			cits = append(cits, protocol.MemoryCitation{
				Kind:    "session",
				ID:      sess.ID,
				Title:   sess.Title,
				Engine:  sess.SourceEngine,
				Summary: sess.WorkspaceName,
			})
			fmt.Fprintf(&sb, "### Cited Session: %s (%s)\n", sess.Title, engineDisplayCN(sess.SourceEngine))
			if o.harvester != nil {
				if msgs, rerr := o.harvester.ReadSessionMessages(sess, 10); rerr == nil {
					for _, m := range msgs {
						fmt.Fprintf(&sb, "- [%s]: %s\n", m.From, truncateRunes(strings.TrimSpace(m.Text), 500))
					}
				}
			}
			sb.WriteString("\n")
		} else if th, msgs, err := o.store.GetThreadWithMessages(sid, 10); err == nil && th != nil {
			title := th.Name
			if title == "" {
				title = th.ID
			}
			cits = append(cits, protocol.MemoryCitation{
				Kind:   "session",
				ID:     th.ID,
				Title:  title,
				Engine: "musedesk",
			})
			fmt.Fprintf(&sb, "### Cited MuseDesk Thread: %s\n", title)
			for _, m := range msgs {
				if m.From == "system" {
					continue
				}
				fmt.Fprintf(&sb, "- [%s]: %s\n", m.From, truncateRunes(strings.TrimSpace(m.Text), 500))
			}
			sb.WriteString("\n")
		}
	}
	if len(cits) == 0 {
		return "", nil
	}
	return "<cited_sessions>\nThe user explicitly referenced these historical session(s) for this turn:\n\n" + strings.TrimSpace(sb.String()) + "\n</cited_sessions>", cits
}

func detectMCPCitation(name, summary string) *protocol.MemoryCitation {
	normName := strings.ToLower(strings.TrimSpace(name))
	if normName == "skill_read" {
		lowSum := strings.ToLower(strings.TrimSpace(summary))
		if lowSum == "skill_read · list" || strings.HasSuffix(lowSum, "· list") {
			return nil
		}
		skillName := ""
		if idx := strings.Index(summary, "·"); idx >= 0 {
			skillName = strings.TrimSpace(summary[idx+len("·"):])
		}
		if skillName != "" && !strings.EqualFold(skillName, "list") {
			return &protocol.MemoryCitation{
				Kind:    "skill",
				ID:      "skill:" + skillName,
				Title:   "已加载 Skill：" + skillName,
				Summary: summary,
			}
		}
		return &protocol.MemoryCitation{Kind: "skill", ID: "auto_skill", Title: "已自动调用全局 Skill", Summary: summary}
	}
	if normName == "memory_search" {
		return &protocol.MemoryCitation{
			Kind:    "session",
			ID:      "auto_memory_search",
			Title:   "已检索跨端历史与共享文档",
			Summary: summary,
		}
	}

	low := strings.ToLower(name + " " + summary)
	switch {
	case strings.Contains(low, "musedesk_read_skill"):
		return &protocol.MemoryCitation{Kind: "skill", ID: "auto_skill", Title: "已自动调用全局 Skill", Summary: summary}
	case strings.Contains(low, "musedesk_read_session"):
		return &protocol.MemoryCitation{Kind: "session", ID: "auto_session", Title: "已按需查阅跨端历史会话", Summary: summary}
	case strings.Contains(low, "musedesk_search_sessions"):
		return &protocol.MemoryCitation{Kind: "session", ID: "auto_search", Title: "已检索全局会话索引", Summary: summary}
	case strings.Contains(low, "musedesk_read_turn"):
		return &protocol.MemoryCitation{Kind: "session", ID: "auto_read_turn", Title: "已按需回查原始对话轮次", Summary: summary}
	case strings.Contains(low, "musedesk_get_working_memory"):
		return &protocol.MemoryCitation{Kind: "doc", ID: "auto_working_memory", Title: "已查阅结构化工作记忆账本", Summary: summary}
	case strings.Contains(low, "musedesk_search_docs"):
		return &protocol.MemoryCitation{Kind: "doc", ID: "auto_doc", Title: "已检索共享文档与附件", Summary: summary}
	default:
		return nil
	}
}
