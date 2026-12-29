package orchestrator

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	writeConflictTTL          = 5 * time.Minute
	writeConflictDedupTTL     = 60 * time.Second
	maxTrackedWriteEntries    = 512
	multiMentionNoticePrefix  = "[多成员协同]"
	writeConflictNoticePrefix = "[协作写冲突提醒]"
)

// WriteConflictEvent describes overlapping writes by two distinct agents on the same workspace file.
type WriteConflictEvent struct {
	WorkspaceScope    string    `json:"workspaceScope"`
	Path              string    `json:"path"`
	PreviousAgentID   string    `json:"previousAgentId"`
	PreviousAgentName string    `json:"previousAgentName"`
	CurrentAgentID    string    `json:"currentAgentId"`
	CurrentAgentName  string    `json:"currentAgentName"`
	ThreadID          string    `json:"threadId"`
	DetectedAt        time.Time `json:"detectedAt"`
}

type writeTrackEntry struct {
	agentID, agentName, threadID string
	updatedAt                    time.Time
}
type workspaceWriteTracker struct {
	mu            sync.Mutex
	ttl, dedupTTL time.Duration
	maxEntries    int
	entries       map[string]writeTrackEntry
	dedup         map[string]time.Time
}

func newWorkspaceWriteTracker() *workspaceWriteTracker {
	return &workspaceWriteTracker{ttl: writeConflictTTL, dedupTTL: writeConflictDedupTTL, maxEntries: maxTrackedWriteEntries, entries: make(map[string]writeTrackEntry), dedup: make(map[string]time.Time)}
}
func (o *Orchestrator) getWriteTracker() *workspaceWriteTracker {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.writeTracker == nil {
		o.writeTracker = newWorkspaceWriteTracker()
	}
	return o.writeTracker
}

// BuildMultiMentionCoordPrompt builds a deterministic coordination suffix for multi-agent group turns.
func BuildMultiMentionCoordPrompt(targetNames []string, selfName string) string {
	cleaned := dedupeTrimmedNames(targetNames)
	if len(cleaned) < 2 {
		return ""
	}
	self, peers := strings.TrimSpace(selfName), make([]string, 0, len(cleaned))
	for _, name := range cleaned {
		if self == "" || !strings.EqualFold(name, self) {
			peers = append(peers, "@"+name)
		}
	}
	if len(peers) == 0 {
		return ""
	}
	who := "Teammate(s) " + strings.Join(peers, ", ")
	if self != "" {
		who = fmt.Sprintf("You (%s) and teammate(s) %s", self, strings.Join(peers, ", "))
	}
	return "<multi_mention_coordination>\n" + who + " were @-mentioned together in this turn.\n" +
		"Coordination rules:\n1. Focus strictly on your own domain responsibility.\n" +
		"2. Avoid repeating conclusions or details already covered by other mentioned teammates.\n" +
		"3. Before editing shared workspace files, inspect the latest file state or git diff and coordinate to avoid overwriting peer edits.\n" +
		"</multi_mention_coordination>"
}

// FormatMultiMentionNotice builds the compact system notice emitted once per multi-mention turn.
func FormatMultiMentionNotice(targetNames []string) string {
	cleaned := dedupeTrimmedNames(targetNames)
	if len(cleaned) < 2 {
		return ""
	}
	return fmt.Sprintf("%s 本轮已同时分配给 %d 位成员（@%s），将按各自职责接力协作。",
		multiMentionNoticePrefix, len(cleaned), strings.Join(cleaned, "、@"))
}

// FormatWriteConflictNotice builds the non-blocking system notice for a same-workspace file conflict.
func FormatWriteConflictNotice(ev *WriteConflictEvent) string {
	if ev == nil {
		return ""
	}
	return fmt.Sprintf("%s 文件 %s 刚被「%s」修改，当前「%s」正在写入同一文件；建议先查看最新 diff 或同步修改后再覆盖。",
		writeConflictNoticePrefix, ev.Path, firstNonEmpty(ev.PreviousAgentName, ev.PreviousAgentID), firstNonEmpty(ev.CurrentAgentName, ev.CurrentAgentID))
}
func dedupeTrimmedNames(names []string) []string {
	out, seen := make([]string, 0, len(names)), make(map[string]struct{}, len(names))
	for _, raw := range names {
		n := strings.TrimSpace(raw)
		if key := strings.ToLower(n); key != "" {
			if _, dup := seen[key]; !dup {
				seen[key], out = struct{}{}, append(out, n)
			}
		}
	}
	return out
}

func (o *Orchestrator) resolveMultiMentionDispatch(threadID string, agentIDs []string, hop int, meta a2aTurnMeta) ([]string, map[string]string, bool) {
	if hop != 0 || (meta.TriggerMode != "" && meta.TriggerMode != "user") || len(agentIDs) < 2 {
		return nil, nil, false
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	th := o.threads[threadID]
	if th == nil || th.Type != "group" {
		return nil, nil, false
	}
	agentNames, targetNames := make(map[string]string, len(agentIDs)), make([]string, 0, len(agentIDs))
	for _, aid := range agentIDs {
		if _, dup := agentNames[aid]; !dup {
			name := aid
			if a := o.agents[aid]; a != nil {
				name = firstNonEmpty(a.Name, aid)
			}
			agentNames[aid], targetNames = name, append(targetNames, name)
		}
	}
	coordTargets := dedupeTrimmedNames(targetNames)
	if len(coordTargets) < 2 {
		return nil, nil, false
	}
	for i := len(th.Messages) - 1; i >= 0 && th.Messages[i].From != "user"; i-- {
		if th.Messages[i].From == "system" && strings.HasPrefix(strings.TrimSpace(th.Messages[i].Text), multiMentionNoticePrefix) {
			return coordTargets, agentNames, true
		}
	}
	return coordTargets, agentNames, false
}

func (o *Orchestrator) prepareDispatchQueue(threadID, prompt string, agentIDs []string, hop int, attachments []driver.PromptAttachment, citedSessionIDs []string, meta a2aTurnMeta) []relayStep {
	coordTargets, agentNames, alreadyNoticed := o.resolveMultiMentionDispatch(threadID, agentIDs, hop, meta)
	multiActive := len(coordTargets) >= 2
	if multiActive && !alreadyNoticed {
		if notice := FormatMultiMentionNotice(coordTargets); notice != "" {
			o.emitCollabSystemNotice(threadID, notice, time.Now().UnixMilli())
			o.sendEnv("agent.event", threadID, "", map[string]any{"kind": "collab.multi_mention", "targets": coordTargets, "message": notice})
		}
	}
	queue := make([]relayStep, 0, len(agentIDs))
	for _, aid := range agentIDs {
		stepPrompt := prompt
		if multiActive && !strings.Contains(prompt, "<multi_mention_coordination>") {
			if suffix := BuildMultiMentionCoordPrompt(coordTargets, agentNames[aid]); suffix != "" {
				stepPrompt = strings.TrimRight(prompt, "\n") + "\n\n" + suffix
			}
		}
		queue = append(queue, relayStep{prompt: stepPrompt, agentID: aid, hop: hop, attachments: attachments, citedSessionIDs: citedSessionIDs})
	}
	return queue
}

func (o *Orchestrator) emitCollabSystemNotice(threadID, notice string, ts int64) {
	o.appendMessage(threadID, MessageRecord{From: "system", Text: notice, TS: ts})
	o.sendEnv("agent.event", threadID, "", map[string]any{"kind": "system.notice", "message": notice})
}
func normalizeWorkspaceScope(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if !strings.HasPrefix(trimmed, "path:") && !filepath.IsAbs(trimmed) && !strings.ContainsAny(trimmed, "/\\") {
		return trimmed
	}
	if p := canonicalScopePath(strings.TrimPrefix(trimmed, "path:")); p != "" {
		return "path:" + p
	}
	return ""
}

func canonicalScopePath(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	abs, err := filepath.Abs(trimmed)
	if err != nil {
		abs = filepath.Clean(trimmed)
	}
	for cur, tail := abs, []string(nil); ; {
		if resolved, rerr := filepath.EvalSymlinks(cur); rerr == nil && resolved != "" {
			for i := len(tail) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, tail[i])
			}
			abs = filepath.Clean(resolved)
			break
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		tail, cur = append(tail, filepath.Base(cur)), parent
	}
	if norm := filepath.ToSlash(filepath.Clean(abs)); norm != "/" {
		return strings.TrimRight(norm, "/")
	}
	return "/"
}

// normalizeTrackedPath normalizes rawPath within workspaceRoot (when given), rejecting escapes.
func normalizeTrackedPath(rawPath, workspaceRoot string) string {
	cleaned := strings.TrimSpace(strings.Trim(rawPath, "\"'`"))
	if cleaned == "" {
		return ""
	}
	slashPath := strings.ReplaceAll(cleaned, "\\", "/")
	if root := canonicalScopePath(workspaceRoot); root != "" {
		rootFS := filepath.FromSlash(root)
		candidate := filepath.Join(rootFS, filepath.FromSlash(slashPath))
		if filepath.IsAbs(cleaned) || strings.HasPrefix(slashPath, "/") {
			candidate = cleaned
		}
		target := filepath.FromSlash(canonicalScopePath(candidate))
		rel, err := filepath.Rel(rootFS, target)
		if target == "" || err != nil || !config.IsWithinRootCrossPlatform(target, rootFS) {
			return ""
		}
		slashPath = filepath.ToSlash(filepath.Clean(rel))
	} else {
		slashPath = strings.TrimPrefix(filepath.ToSlash(filepath.Clean(slashPath)), "./")
	}
	if slashPath == "" || slashPath == "." || slashPath == "/" || slashPath == ".." || strings.HasPrefix(slashPath, "../") {
		return ""
	}
	return slashPath
}

func (t *workspaceWriteTracker) RecordFileWrite(workspaceScope, rawPath, agentID, agentName, threadID string, now time.Time) *WriteConflictEvent {
	scope, aid := normalizeWorkspaceScope(workspaceScope), strings.TrimSpace(agentID)
	normPath := normalizeTrackedPath(rawPath, "")
	if strings.HasPrefix(scope, "path:") {
		normPath = normalizeTrackedPath(rawPath, strings.TrimPrefix(scope, "path:"))
	}
	if scope == "" || aid == "" || normPath == "" {
		return nil
	}
	if now.IsZero() {
		now = time.Now()
	}
	aName, tid := firstNonEmpty(agentName, aid), strings.TrimSpace(threadID)
	t.mu.Lock()
	defer t.mu.Unlock()
	entryKey := scope + "\x00" + normPath
	pruneAndCap(t.entries, t.maxEntries, t.ttl, now, entryKey, func(e writeTrackEntry) time.Time { return e.updatedAt })
	prev, exists := t.entries[entryKey]
	var conflict *WriteConflictEvent
	if exists && prev.agentID != aid && now.Sub(prev.updatedAt) <= t.ttl {
		dedupKey := entryKey + "\x00" + prev.agentID + "\x00" + aid
		pruneAndCap(t.dedup, t.maxEntries, t.dedupTTL, now, dedupKey, func(ts time.Time) time.Time { return ts })
		if lastEmit, dup := t.dedup[dedupKey]; !dup || now.Sub(lastEmit) >= t.dedupTTL {
			t.dedup[dedupKey] = now
			conflict = &WriteConflictEvent{
				WorkspaceScope: scope, Path: normPath, PreviousAgentID: prev.agentID, PreviousAgentName: prev.agentName,
				CurrentAgentID: aid, CurrentAgentName: aName, ThreadID: tid, DetectedAt: now,
			}
		}
	}
	t.entries[entryKey] = writeTrackEntry{agentID: aid, agentName: aName, threadID: tid, updatedAt: now}
	return conflict
}
func pruneAndCap[V any](m map[string]V, capLimit int, ttl time.Duration, now time.Time, preserveKey string, tsOf func(V) time.Time) {
	oldestKey, oldestTS := "", time.Time{}
	for k, v := range m {
		if ts := tsOf(v); now.Sub(ts) >= ttl {
			delete(m, k)
		} else if k != preserveKey && (oldestKey == "" || ts.Before(oldestTS)) {
			oldestKey, oldestTS = k, ts
		}
	}
	if _, exists := m[preserveKey]; !exists && len(m) >= capLimit && oldestKey != "" {
		delete(m, oldestKey)
	}
}

var (
	fileWriteToolNames = map[string]bool{
		"edit": true, "write": true, "multiedit": true, "multi_edit": true, "notebookedit": true, "notebook_edit": true,
		"edit_file": true, "write_file": true, "write_to_file": true, "create_file": true, "patch_file": true, "apply_patch": true,
		"replace_file_content": true, "multi_replace_file_content": true, "fs_write": true, "filechange": true, "file_change": true, "str_replace": true, "str_replace_editor": true,
	}
	kvPathExtractRe = regexp.MustCompile(`(?i)(?:^|[\s,{])"?(?:file_path|filepath|targetfile|notebook_path|path)"?\s*[:=]\s*"?([^"\s,}]+)"?`)
	knownNamedFiles = map[string]bool{"makefile": true, "dockerfile": true, "license": true, "procfile": true, "gemfile": true, "rakefile": true, "justfile": true}
)

// extractWriteFilePathsFromToolEvent extracts candidate file paths from write/edit/patch tool events.
func extractWriteFilePathsFromToolEvent(toolName, summary string) []string {
	low, trimmed := strings.ToLower(strings.TrimSpace(toolName)), strings.TrimSpace(summary)
	if parts := strings.SplitN(low, "__", 3); strings.HasPrefix(low, "mcp__") && len(parts) == 3 && parts[2] != "" {
		low = parts[2]
	}
	if !fileWriteToolNames[low] || trimmed == "" {
		return nil
	}
	seen, out := make(map[string]struct{}), []string(nil)
	add := func(cand string) {
		c := strings.Trim(strings.TrimSpace(cand), "\"'`()[]{}<>,;:!?，。：；！？")
		if c != "" && !strings.EqualFold(c, strings.TrimSpace(toolName)) && looksLikeFilePath(c) {
			if _, dup := seen[c]; !dup {
				seen[c], out = struct{}{}, append(out, c)
			}
		}
	}
	for _, m := range kvPathExtractRe.FindAllStringSubmatch(trimmed, -1) {
		add(m[1])
	}
	if len(out) > 0 {
		return out
	}
	body := trimmed
	if tn := strings.TrimSpace(toolName); tn != "" && strings.HasPrefix(strings.ToLower(body), strings.ToLower(tn)) {
		body = strings.TrimLeft(strings.TrimSpace(body[len(tn):]), ":·-— ")
	}
	for _, rawTok := range strings.Fields(body) {
		tok := strings.Trim(rawTok, "\"'`()[]{}<>,;:!?，。：；！？")
		if _, after, ok := strings.Cut(tok, "="); ok && after != "" {
			tok = after
		}
		add(tok)
	}
	return out
}
func looksLikeFilePath(tok string) bool {
	if tok == "" || tok == "." || tok == ".." || strings.HasPrefix(tok, "-") || strings.Contains(tok, "://") {
		return false
	}
	base := strings.ToLower(filepath.Base(tok))
	ext := filepath.Ext(base)
	return strings.ContainsAny(tok, "/\\") || knownNamedFiles[base] || (len(ext) >= 2 && len(ext) <= 12 && !strings.HasPrefix(base, "."))
}
func (o *Orchestrator) trackToolFileWrite(threadID, wsID, wsPath, agentID string, ev protocol.AgentEvent) {
	paths := extractWriteFilePathsFromToolEvent(ev.Name, ev.Summary)
	if len(paths) == 0 || (strings.TrimSpace(wsID) == "" && strings.TrimSpace(wsPath) == "") {
		return
	}
	scope := normalizeWorkspaceScope(o.resolveEffectiveScope(wsID, wsPath))
	if scope == "" {
		return
	}
	agentName := agentID
	o.mu.Lock()
	if a := o.agents[agentID]; a != nil {
		agentName = firstNonEmpty(a.Name, agentID)
	}
	o.mu.Unlock()
	tracker, now := o.getWriteTracker(), time.Now()
	for _, rawPath := range paths {
		if c := tracker.RecordFileWrite(scope, normalizeTrackedPath(rawPath, wsPath), agentID, agentName, threadID, now); c != nil {
			notice := FormatWriteConflictNotice(c)
			o.emitCollabSystemNotice(threadID, notice, c.DetectedAt.UnixMilli())
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind": "collab.write_conflict", "workspaceScope": c.WorkspaceScope, "path": c.Path,
				"previousAgentId": c.PreviousAgentID, "previousAgentName": c.PreviousAgentName,
				"currentAgentId": c.CurrentAgentID, "currentAgentName": c.CurrentAgentName, "message": notice,
			})
		}
	}
}
