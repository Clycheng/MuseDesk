package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	ProbeTypeNone                 = ""
	ProbeTypeStalledTask          = "stalled_task"
	ProbeTypeGitChanged           = "git_changed"
	ProbeTypeDiagError            = "diag_error"
	ProbeTypeWorkspaceFileChanged = "workspace_file_changed"

	MaxWorkspaceFileScanDepth    = 3
	MaxWorkspaceFileScanCount    = 500
	maxWorkspaceWalkEntryBudget  = 5000
	maxDiffSummaryItemsPerBucket = 20
)

var defaultWorkspaceMaterialExts = map[string]bool{
	".md": true, ".txt": true, ".csv": true, ".json": true,
	".pdf": true, ".docx": true, ".xlsx": true,
}

var ignoredWorkspaceScanDirs = map[string]bool{
	".git": true, "node_modules": true, ".musedesk": true,
	"__pycache__": true, "vendor": true, "dist": true, "build": true,
}

type scheduleProbeConfig struct {
	StallThresholdSec int      `json:"stallThresholdSec,omitempty"`
	SubPath           string   `json:"subPath,omitempty"`
	Extensions        []string `json:"extensions,omitempty"`
}

func normalizeScheduleProbeType(raw string) (string, error) {
	p := strings.ToLower(strings.TrimSpace(raw))
	switch p {
	case ProbeTypeNone, ProbeTypeStalledTask, ProbeTypeGitChanged, ProbeTypeDiagError, ProbeTypeWorkspaceFileChanged:
		return p, nil
	default:
		return "", fmt.Errorf("unsupported probeType %q", raw)
	}
}

func parseScheduleProbeConfig(raw string) scheduleProbeConfig {
	var cfg scheduleProbeConfig
	trimmed := strings.TrimSpace(raw)
	if trimmed != "" && trimmed != "{}" {
		_ = json.Unmarshal([]byte(trimmed), &cfg)
	}
	if cfg.StallThresholdSec <= 0 {
		cfg.StallThresholdSec = storage.DefaultStallTimeoutSec
	}
	return cfg
}

// evaluateScheduleProbe executes a pure 0-Token local Go/SQL/Git/FS check.
// Returns (hit, newFingerprint, humanSummary). When hit is false, callers MUST NOT wake any LLM.
func (o *Orchestrator) evaluateScheduleProbe(ctx context.Context, job storage.ScheduleRow) (bool, string, string) {
	hit, fp, summary, _, _ := o.evaluateScheduleProbeDetailed(ctx, job)
	return hit, fp, summary
}

func (o *Orchestrator) evaluateScheduleProbeDetailed(ctx context.Context, job storage.ScheduleRow) (hit bool, fp, summary, snapshotJSON, wsScope string) {
	probeType := strings.ToLower(strings.TrimSpace(job.ProbeType))
	if probeType == ProbeTypeNone {
		return true, "", "", "", ""
	}
	cfg := parseScheduleProbeConfig(job.ProbeConfigJSON)

	o.mu.Lock()
	th := o.threads[job.ThreadID]
	var wsPath string
	if th != nil {
		wsScope = o.resolveThreadWorkspaceScopeLocked(th)
		wsPath = th.WorkspacePath
	}
	o.mu.Unlock()
	if wsScope == "" {
		return false, job.LastProbeFingerprint, "", "", ""
	}

	switch probeType {
	case ProbeTypeStalledTask:
		hit, fp, summary = o.probeStalledTasks(wsScope, cfg, job.LastProbeFingerprint)
		return hit, fp, summary, "", wsScope
	case ProbeTypeGitChanged:
		hit, fp, summary = o.probeGitChanged(ctx, wsPath, cfg, job.LastProbeFingerprint)
		return hit, fp, summary, "", wsScope
	case ProbeTypeDiagError:
		hit, fp, summary = o.probeDiagErrors(job.LastProbeFingerprint)
		return hit, fp, summary, "", wsScope
	case ProbeTypeWorkspaceFileChanged:
		hit, fp, summary, snapshotJSON = o.probeWorkspaceFileChanged(job.ID, wsPath, cfg, job.LastProbeFingerprint)
		return hit, fp, summary, snapshotJSON, wsScope
	default:
		return false, job.LastProbeFingerprint, "", "", wsScope
	}
}

func (o *Orchestrator) probeStalledTasks(wsScope string, cfg scheduleProbeConfig, prevFingerprint string) (bool, string, string) {
	if o.store == nil {
		return false, "none", ""
	}
	cutoffMs := time.Now().Add(-time.Duration(cfg.StallThresholdSec) * time.Second).UnixMilli()
	stalledTasks, _ := o.store.ListStalledTaskRuns(wsScope, cutoffMs)
	threadRuns, _ := o.store.ListThreadRuns(wsScope)

	var stalledThreads []storage.ThreadRunRow
	for _, tr := range threadRuns {
		if tr.Status == storage.RunStatusStalled {
			stalledThreads = append(stalledThreads, tr)
		}
	}
	if len(stalledTasks) == 0 && len(stalledThreads) == 0 {
		return false, "none", ""
	}

	var fpBuilder, summaryBuilder strings.Builder
	summaryBuilder.WriteString("检测到空间内存在停滞/阻塞项：\n")
	for _, t := range stalledTasks {
		fmt.Fprintf(&fpBuilder, "task:%s:%s:%d;", t.ID, t.Status, t.UpdatedAt)
		fmt.Fprintf(&summaryBuilder, "- [task:%s] %s（状态：%s，阶段：%s，打回：%d/%d）\n",
			t.ID, t.Title, t.Status, t.Stage, t.QABounces, t.MaxBounces)
	}
	for _, tr := range stalledThreads {
		fmt.Fprintf(&fpBuilder, "thread:%s:%s:%d;", tr.ThreadID, tr.Status, tr.UpdatedAt)
		fmt.Fprintf(&summaryBuilder, "- [thread_run:%s] 线程停滞（原因：%s）\n", tr.ThreadID, tr.PausedReason)
	}
	fp := sha256HexString(fpBuilder.String())
	if prevFingerprint != "" && fp == prevFingerprint {
		return false, fp, ""
	}
	return true, fp, strings.TrimSpace(summaryBuilder.String())
}

func (o *Orchestrator) probeGitChanged(ctx context.Context, wsPath string, cfg scheduleProbeConfig, prevFingerprint string) (bool, string, string) {
	dir := strings.TrimSpace(wsPath)
	if dir == "" || storage.IsPseudoWorkspace("", dir) {
		return false, prevFingerprint, ""
	}
	targetDir := dir
	if sub := strings.TrimSpace(cfg.SubPath); sub != "" {
		cand := filepath.Clean(filepath.Join(dir, sub))
		if config.IsWithinRootCrossPlatform(cand, dir) {
			targetDir = cand
		}
	}

	gctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	headOut, headErr := exec.CommandContext(gctx, "git", "-C", targetDir, "rev-parse", "HEAD").Output()
	statusOut, statusErr := exec.CommandContext(gctx, "git", "-C", targetDir, "status", "--porcelain").Output()
	if headErr != nil && statusErr != nil {
		return false, prevFingerprint, ""
	}
	head := strings.TrimSpace(string(headOut))
	porcelain := strings.TrimSpace(string(statusOut))
	fp := sha256HexString(head + "\n" + porcelain)

	if prevFingerprint == "" {
		if porcelain == "" {
			// Record clean baseline without burning any LLM tokens.
			return false, fp, ""
		}
		summary := fmt.Sprintf("检测到工作区 Git 变更（HEAD=%s，变更文件数=%d）。", truncateRunes(head, 12), len(strings.Split(porcelain, "\n")))
		return true, fp, summary
	}
	if fp == prevFingerprint {
		return false, fp, ""
	}
	changedCount := 0
	if porcelain != "" {
		changedCount = len(strings.Split(porcelain, "\n"))
	}
	summary := fmt.Sprintf("检测到工作区 Git 状态变化（HEAD=%s，工作区改动条目=%d）。", truncateRunes(head, 12), changedCount)
	return true, fp, summary
}

func (o *Orchestrator) probeDiagErrors(prevFingerprint string) (bool, string, string) {
	if o.recentErrors == nil {
		return false, prevFingerprint, ""
	}
	snaps := o.recentErrors.Snapshot()
	if len(snaps) == 0 {
		return false, "0", ""
	}
	latest := snaps[len(snaps)-1]
	fp := sha256HexString(fmt.Sprintf("%d:%d:%s:%s", len(snaps), latest.TS, latest.Code, latest.Message))
	if fp == prevFingerprint {
		return false, fp, ""
	}
	summary := fmt.Sprintf("检测到诊断报错增量（累计 %d 条，最新：%s — %s）。", len(snaps), latest.Code, truncateRunes(latest.Message, 120))
	return true, fp, summary
}

func resolveAllowedMaterialExts(configured []string) map[string]bool {
	if len(configured) == 0 {
		return defaultWorkspaceMaterialExts
	}
	exts := make(map[string]bool, len(configured))
	for _, raw := range configured {
		e := strings.ToLower(strings.TrimSpace(raw))
		if e == "" {
			continue
		}
		if !strings.HasPrefix(e, ".") {
			e = "." + e
		}
		exts[e] = true
	}
	if len(exts) == 0 {
		return defaultWorkspaceMaterialExts
	}
	return exts
}

func scanWorkspaceMaterialFiles(targetDir string, allowedExts map[string]bool) (map[string]string, map[string]string, error) {
	canonRoot := canonicalProbePath(targetDir)
	entries, absByRel := make(map[string]string), make(map[string]string)
	walked := 0
	err := filepath.WalkDir(canonRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || path == canonRoot {
			return nil
		}
		walked++
		if walked > maxWorkspaceWalkEntryBudget || len(entries) >= MaxWorkspaceFileScanCount {
			return fs.SkipAll
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") || d.Type()&os.ModeSymlink != 0 {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(canonRoot, path)
		if err != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		if d.IsDir() {
			if ignoredWorkspaceScanDirs[strings.ToLower(name)] || strings.Count(relSlash, "/")+1 > MaxWorkspaceFileScanDepth {
				return filepath.SkipDir
			}
			return nil
		}
		if !allowedExts[strings.ToLower(filepath.Ext(name))] {
			return nil
		}
		info, err := d.Info()
		if err != nil || info.IsDir() {
			return nil
		}
		entries[relSlash] = fileStatSignature(info)
		absByRel[relSlash] = path
		return nil
	})
	return entries, absByRel, err
}

func computeWorkspaceFileFingerprint(entries map[string]string) string {
	keys := make([]string, 0, len(entries))
	for k := range entries {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	for _, k := range keys {
		fmt.Fprintf(&b, "%s:%s\n", k, entries[k])
	}
	return sha256HexString(b.String())
}

func (o *Orchestrator) probeWorkspaceFileChanged(jobID, wsPath string, cfg scheduleProbeConfig, prevFingerprint string) (bool, string, string, string) {
	dir := strings.TrimSpace(wsPath)
	if dir == "" || storage.IsPseudoWorkspace("", dir) {
		return false, prevFingerprint, "", ""
	}
	targetDir := dir
	if sub := strings.TrimSpace(cfg.SubPath); sub != "" {
		if cand := filepath.Clean(filepath.Join(dir, sub)); config.IsWithinRootCrossPlatform(cand, dir) {
			targetDir = cand
		}
	}
	if !isExistingDir(targetDir) {
		return false, prevFingerprint, "", ""
	}
	entries, absByRel, err := scanWorkspaceMaterialFiles(targetDir, resolveAllowedMaterialExts(cfg.Extensions))
	if err != nil {
		return false, prevFingerprint, "", ""
	}
	fp := computeWorkspaceFileFingerprint(entries)
	snapBytes, _ := json.Marshal(entries)
	snapJSON := string(snapBytes)
	if prevFingerprint == "" {
		return false, fp, "", snapJSON
	}
	if fp == prevFingerprint {
		return false, fp, "", ""
	}
	var prevEntries map[string]string
	if o.store != nil {
		if rawSnap, serr := o.store.GetProbeSnapshot(jobID); serr == nil && strings.TrimSpace(rawSnap) != "" {
			_ = json.Unmarshal([]byte(rawSnap), &prevEntries)
		}
	}
	added, modified, removed := o.diffWorkspaceFileEntries(prevEntries, entries, absByRel)
	if len(added) == 0 && len(modified) == 0 && len(removed) == 0 {
		return false, fp, "", snapJSON
	}
	return true, fp, formatWorkspaceFileDiffSummary(added, modified, removed), snapJSON
}

func (o *Orchestrator) diffWorkspaceFileEntries(prevEntries, curEntries, absByRel map[string]string) (added, modified, removed []string) {
	for rel, sig := range curEntries {
		prevSig, existed := prevEntries[rel]
		if (existed && prevSig == sig) || o.IsSelfWrite(absByRel[rel], sig) {
			continue
		}
		if existed {
			modified = append(modified, rel)
		} else {
			added = append(added, rel)
		}
	}
	for rel := range prevEntries {
		if _, ok := curEntries[rel]; !ok {
			removed = append(removed, rel)
		}
	}
	sort.Strings(added)
	sort.Strings(modified)
	sort.Strings(removed)
	return added, modified, removed
}

func formatWorkspaceFileDiffSummary(added, modified, removed []string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "检测到工作区资料文件发生变更（新增 %d 个，修改 %d 个，删除 %d 个）：\n",
		len(added), len(modified), len(removed))
	appendDiffBucket(&b, "新增", added)
	appendDiffBucket(&b, "修改", modified)
	appendDiffBucket(&b, "删除", removed)
	b.WriteString("请仅基于上述真实变更文件展开只读核查；如需执行写入或立项，请提交 draft_plan 等待 Owner 审批，严禁直接写盘或编造未观测状态。")
	return strings.TrimSpace(b.String())
}

func appendDiffBucket(b *strings.Builder, label string, items []string) {
	if len(items) == 0 {
		return
	}
	shown := items
	if len(items) > maxDiffSummaryItemsPerBucket {
		shown = items[:maxDiffSummaryItemsPerBucket]
	}
	fmt.Fprintf(b, "- %s：%s", label, strings.Join(shown, ", "))
	if len(items) > maxDiffSummaryItemsPerBucket {
		fmt.Fprintf(b, "（等共 %d 个）", len(items))
	}
	b.WriteByte('\n')
}

// runConditionalScheduleProbe performs the 0-Token check and autonomous safety guardrails
// before any LLM session is opened. Synchronously updates in-memory job.LastCheckedAt and
// job.LastProbeFingerprint so subsequent UpsertSchedule(*job) calls never overwrite newly
// recorded fingerprints with stale values.
func (o *Orchestrator) runConditionalScheduleProbe(ctx context.Context, job *storage.ScheduleRow, manual bool) (bool, string) {
	if job == nil || strings.TrimSpace(job.ProbeType) == ProbeTypeNone {
		return true, ""
	}
	now := o.probeNow()
	nowMs := now.UnixMilli()

	// Fast emergency-stop check before even scanning workspace disk (0-Token).
	if !manual && o.isTargetThreadUserStopped(job.ThreadID) {
		slog.Info("schedule probe auto-wake skipped by guardrail",
			"scheduleId", job.ID, "threadId", job.ThreadID, "probeType", job.ProbeType, "reason", "user_stopped")
		_ = o.store.UpdateScheduleProbeCheck(job.ID, nowMs, job.LastProbeFingerprint)
		job.LastCheckedAt = nowMs
		return false, ""
	}

	hit, fp, summary, snapshotJSON, wsScope := o.evaluateScheduleProbeDetailed(ctx, *job)
	if !hit && !manual {
		if snapshotJSON != "" {
			_ = o.store.SaveProbeSnapshot(job.ID, snapshotJSON, nowMs)
		}
		_ = o.store.UpdateScheduleProbeCheck(job.ID, nowMs, fp)
		job.LastCheckedAt = nowMs
		job.LastProbeFingerprint = fp
		return false, ""
	}

	if !manual {
		if allowed, reason := o.checkAndConsumeProbeWakeGuardrails(*job, wsScope, now); !allowed {
			slog.Info("schedule probe auto-wake skipped by guardrail",
				"scheduleId", job.ID, "threadId", job.ThreadID, "workspaceId", wsScope,
				"probeType", job.ProbeType, "reason", reason)
			// Preserve prior fingerprint & snapshot so unacknowledged changes can still wake once caps clear.
			_ = o.store.UpdateScheduleProbeCheck(job.ID, nowMs, job.LastProbeFingerprint)
			job.LastCheckedAt = nowMs
			return false, ""
		}
	}

	if snapshotJSON != "" {
		_ = o.store.SaveProbeSnapshot(job.ID, snapshotJSON, nowMs)
	}
	_ = o.store.UpdateScheduleProbeCheck(job.ID, nowMs, fp)
	job.LastCheckedAt = nowMs
	job.LastProbeFingerprint = fp
	return true, summary
}

// dispatchSystemScheduleTurn wakes a thread from a conditional probe strictly under
// TriggerMode="system" (HopCount=1), ReadOnlyOverride=true, and <= MaxProbeRelayHops.
func (o *Orchestrator) dispatchSystemScheduleTurn(ctx context.Context, threadID, prompt string) {
	if o.isTargetThreadUserStopped(threadID) {
		return
	}
	th := o.getThread(threadID)
	if th == nil {
		return
	}
	o.appendMessage(threadID, MessageRecord{
		From: "system",
		Text: prompt,
		TS:   time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", threadID, "", map[string]any{
		"kind":    "system.notice",
		"message": prompt,
	})
	recipients := o.ResolveRecipients(threadID, prompt)
	if len(recipients) == 0 {
		return
	}
	thMu := o.getThreadTurnMutex(threadID)
	thMu.Lock()
	defer thMu.Unlock()
	if o.isTargetThreadUserStopped(threadID) {
		return
	}
	turnCtx, cancel := context.WithCancel(ctx)
	gen := o.setTurnCancel(threadID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(threadID, gen)
	}()
	o.dispatchProbeChain(turnCtx, threadID, prompt, recipients, a2aTurnMeta{
		TriggerMode:      TriggerModeSystem,
		HopCount:         1,
		ReadOnlyOverride: true,
		ChainMinPerm:     protocol.PermissionReadOnly,
		SkipRunRecord:    true,
	})
}
