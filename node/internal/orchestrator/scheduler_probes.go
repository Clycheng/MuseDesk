package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	ProbeTypeNone        = ""
	ProbeTypeStalledTask = "stalled_task"
	ProbeTypeGitChanged  = "git_changed"
	ProbeTypeDiagError   = "diag_error"
)

type scheduleProbeConfig struct {
	StallThresholdSec int    `json:"stallThresholdSec,omitempty"`
	SubPath           string `json:"subPath,omitempty"`
}

func normalizeScheduleProbeType(raw string) (string, error) {
	p := strings.ToLower(strings.TrimSpace(raw))
	switch p {
	case ProbeTypeNone, ProbeTypeStalledTask, ProbeTypeGitChanged, ProbeTypeDiagError:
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

// evaluateScheduleProbe executes a pure 0-Token local Go/SQL/Git check.
// Returns (hit, newFingerprint, humanSummary). When hit is false, callers MUST NOT wake any LLM.
func (o *Orchestrator) evaluateScheduleProbe(ctx context.Context, job storage.ScheduleRow) (bool, string, string) {
	probeType := strings.ToLower(strings.TrimSpace(job.ProbeType))
	if probeType == ProbeTypeNone {
		return true, "", ""
	}
	cfg := parseScheduleProbeConfig(job.ProbeConfigJSON)

	o.mu.Lock()
	th := o.threads[job.ThreadID]
	var wsScope, wsPath string
	if th != nil {
		wsScope = o.resolveThreadWorkspaceScopeLocked(th)
		wsPath = th.WorkspacePath
	}
	o.mu.Unlock()
	if wsScope == "" {
		return false, job.LastProbeFingerprint, ""
	}

	switch probeType {
	case ProbeTypeStalledTask:
		return o.probeStalledTasks(wsScope, cfg, job.LastProbeFingerprint)
	case ProbeTypeGitChanged:
		return o.probeGitChanged(ctx, wsPath, cfg, job.LastProbeFingerprint)
	case ProbeTypeDiagError:
		return o.probeDiagErrors(job.LastProbeFingerprint)
	default:
		return false, job.LastProbeFingerprint, ""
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

// runConditionalScheduleProbe performs the 0-Token check before any LLM session is opened.
// Synchronously updates in-memory job.LastCheckedAt and job.LastProbeFingerprint so subsequent
// UpsertSchedule(*job) calls never overwrite the newly recorded fingerprint with stale values.
func (o *Orchestrator) runConditionalScheduleProbe(ctx context.Context, job *storage.ScheduleRow, manual bool) (bool, string) {
	if job == nil || strings.TrimSpace(job.ProbeType) == ProbeTypeNone {
		return true, ""
	}
	nowMs := time.Now().UnixMilli()
	hit, fp, summary := o.evaluateScheduleProbe(ctx, *job)
	_ = o.store.UpdateScheduleProbeCheck(job.ID, nowMs, fp)
	job.LastCheckedAt = nowMs
	job.LastProbeFingerprint = fp
	if !hit && !manual {
		return false, ""
	}
	return true, summary
}

// dispatchSystemScheduleTurn wakes a thread from a conditional probe strictly under
// TriggerMode="system" (HopCount=1), never spoofing a direct human "user" turn.
func (o *Orchestrator) dispatchSystemScheduleTurn(ctx context.Context, threadID, prompt string) {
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
	turnCtx, cancel := context.WithCancel(ctx)
	gen := o.setTurnCancel(threadID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(threadID, gen)
	}()
	o.dispatchChainWithMeta(turnCtx, threadID, prompt, recipients, 0, nil, nil, a2aTurnMeta{
		TriggerMode: TriggerModeSystem,
		HopCount:    1,
	})
}
