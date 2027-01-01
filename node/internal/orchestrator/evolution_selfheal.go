package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

const evoSelfHealTimeout = 45 * time.Second

var evoDefectIDRe = regexp.MustCompile(`^def_[0-9a-f]{16}$`)

func (o *Orchestrator) reserveSelfHealSlot(ctx context.Context, wsID, defectID string) (*storage.EvolutionDefectRow, string, *storage.EvolutionSelfHealRunRow, error) {
	if isCloudSandboxMode() {
		return nil, "", nil, errors.New("云端托管沙箱模式下已永久禁用受控自愈")
	}
	if !evoDefectIDRe.MatchString(defectID) {
		return nil, "", nil, errors.New("非法缺陷编号格式，拒绝创建隔离工作树")
	}
	o.evoHealth.selfHealMu.Lock()
	defer o.evoHealth.selfHealMu.Unlock()
	if o.evoHealth.selfHealActive == nil {
		o.evoHealth.selfHealActive = map[string]bool{}
	}
	if o.evoHealth.selfHealActive[wsID] {
		return nil, "", nil, errors.New("当前空间已有自愈任务运行中，请稍候")
	}
	if cfg, err := o.store.GetEvolutionPatrolConfig(wsID); err != nil || !cfg.SelfHealEnabled {
		return nil, "", nil, errors.New("受控自愈默认关闭，请先由 Owner 显式开启后再触发")
	}
	nowMs := o.evoHealth.now().UnixMilli()
	if runs24h, err := o.store.CountSelfHealRunsSince(wsID, nowMs-24*3600*1000); err != nil || runs24h >= storage.EvolutionSelfHealDailyLimit {
		return nil, "", nil, errors.New("当前空间今日自愈配额已用尽（硬上限 <= 1 次/24h）")
	}
	defect, err := o.store.GetEvolutionDefect(wsID, defectID)
	if err != nil || defect.Status != storage.EvolutionDefectStatusOpen {
		return nil, "", nil, errors.New("目标缺陷不存在或非 open 状态")
	}
	wsRoot, _, err := o.resolveEvolutionWorkspaceDir(wsID)
	if err != nil {
		return nil, "", nil, err
	}
	checkCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if out, gErr := runManagedGit(checkCtx, wsRoot, "rev-parse", "--is-inside-work-tree"); gErr != nil || out != "true" {
		return nil, "", nil, errors.New("当前工作区不是有效的 Git 仓库，拒绝创建隔离工作树")
	}
	if dirty, gErr := runManagedGit(checkCtx, wsRoot, "status", "--porcelain"); gErr != nil || dirty != "" {
		return nil, "", nil, errors.New("当前工作区存在未提交改动，拒绝在脏主干上启动自愈")
	}
	baseDir := filepath.Join(wsRoot, ".musedesk", "selfheal")
	wtPath := filepath.Join(baseDir, defectID)
	if !isEvolutionSubpath(wsRoot, wtPath) || !isEvolutionSubpath(baseDir, wtPath) {
		return nil, "", nil, errors.New("隔离工作树路径越界，已拦截")
	}
	runRow := storage.EvolutionSelfHealRunRow{
		ID: fmt.Sprintf("shr_%d", o.evoHealth.now().UnixNano()), WorkspaceID: wsID, DefectID: defectID,
		BranchName: "selfheal/" + defectID, WorktreePath: wtPath, Stage: storage.SelfHealStageWorktreeReady, StartedAt: nowMs,
	}
	if err := o.store.CreateSelfHealRun(runRow); err != nil {
		return nil, "", nil, err
	}
	_ = o.store.UpdateEvolutionDefectStatus(wsID, defectID, storage.EvolutionDefectStatusOpen, storage.EvolutionDefectStatusCandidate, nowMs)
	o.evoHealth.selfHealActive[wsID] = true
	return defect, wsRoot, &runRow, nil
}

// startControlledSelfHeal executes Stage 3B inside an isolated worktree and ALWAYS stops at awaiting_owner_merge.
func (o *Orchestrator) startControlledSelfHeal(ctx context.Context, rawWorkspaceID, defectID string) (*storage.EvolutionSelfHealRunRow, error) {
	wsID := resolveEvolutionWS(rawWorkspaceID)
	defect, wsRoot, run, err := o.reserveSelfHealSlot(ctx, wsID, strings.TrimSpace(defectID))
	if err != nil {
		return nil, err
	}
	defer func() {
		o.evoHealth.selfHealMu.Lock()
		delete(o.evoHealth.selfHealActive, wsID)
		o.evoHealth.selfHealMu.Unlock()
	}()
	runCtx, cancel := context.WithTimeout(ctx, evoSelfHealTimeout)
	defer cancel()
	failRun := func(redEv, greenEv, diffStat, reason string) (*storage.EvolutionSelfHealRunRow, error) {
		nowMs := o.evoHealth.now().UnixMilli()
		_ = o.store.UpdateSelfHealRunStage(wsID, run.ID, storage.SelfHealStageFailed, redEv, greenEv, diffStat, reason, nowMs, 0)
		_ = o.store.UpdateEvolutionDefectStatus(wsID, defect.ID, storage.EvolutionDefectStatusCandidate, storage.EvolutionDefectStatusOpen, nowMs)
		updated, _ := o.store.GetSelfHealRunByID(wsID, run.ID)
		return updated, errors.New(reason)
	}
	ensureSelfHealGitExclude(runCtx, wsRoot)
	if err := os.MkdirAll(filepath.Dir(run.WorktreePath), 0o755); err != nil {
		return failRun("", "", "", "创建隔离目录失败："+err.Error())
	}
	if out, gErr := runManagedGit(runCtx, wsRoot, "worktree", "add", "-b", run.BranchName, run.WorktreePath, "HEAD"); gErr != nil {
		return failRun("", "", "", firstNonEmpty("创建隔离工作树失败："+out, gErr.Error()))
	}
	reportBody := fmt.Sprintf("# Self-Heal Candidate (%s)\n\n- Signal: %s (%s)\n- Title: %s\n- Evidence: %s\n- Branch: %s\n",
		defect.ID, defect.SignalType, defect.Severity, defect.Title, defect.Evidence, run.BranchName)
	if err := atomicWriteEvolutionFile(filepath.Join(run.WorktreePath, ".musedesk-selfheal-report.md"), []byte(reportBody)); err != nil {
		return failRun("", "", "", "写入复现证据报告失败："+err.Error())
	}
	redEv := fmt.Sprintf("[%s] %s (%s)", defect.SignalType, defect.Title, defect.Evidence)
	_ = o.store.UpdateSelfHealRunStage(wsID, run.ID, storage.SelfHealStageRedRecorded, redEv, "", "", "", 0, 0)
	greenEv := ""
	if o.evoHealth.selfHealVerifyFn != nil {
		vOut, vErr := o.evoHealth.selfHealVerifyFn(runCtx, run.WorktreePath, defect)
		if vErr != nil {
			return failRun(redEv, vOut, "", "隔离验证未通过："+vErr.Error())
		}
		greenEv = firstNonEmpty(vOut, "隔离验证通过")
	} else {
		stOut, stErr := runManagedGit(runCtx, run.WorktreePath, "status", "--short")
		if stErr != nil {
			return failRun(redEv, "", "", "隔离工作树状态校验失败："+stErr.Error())
		}
		greenEv = "隔离工作树基线校验通过：" + firstNonEmpty(stOut, "clean")
	}
	diffOut, _ := runManagedGit(runCtx, run.WorktreePath, "diff", "--stat")
	diffStat := firstNonEmpty(diffOut, "1 file created: .musedesk-selfheal-report.md")
	_ = o.store.UpdateSelfHealRunStage(wsID, run.ID, storage.SelfHealStageGreenVerified, redEv, greenEv, diffStat, "", 0, 0)
	_ = o.store.UpdateSelfHealRunStage(wsID, run.ID, storage.SelfHealStageAwaitingOwnerMerge, redEv, greenEv, diffStat, "", o.evoHealth.now().UnixMilli(), 0)
	updated, _ := o.store.GetSelfHealRunByID(wsID, run.ID)
	return updated, nil
}

func (o *Orchestrator) cleanupSelfHealWorktree(ctx context.Context, rawWorkspaceID, runID string) (*storage.EvolutionSelfHealRunRow, error) {
	if isCloudSandboxMode() {
		return nil, errors.New("云端托管沙箱模式下已永久禁用受控自愈")
	}
	wsID := resolveEvolutionWS(rawWorkspaceID)
	o.evoHealth.selfHealMu.Lock()
	defer o.evoHealth.selfHealMu.Unlock()
	if o.evoHealth.selfHealActive[wsID] {
		return nil, errors.New("当前空间自愈任务正在执行中，禁止并发清理")
	}
	run, err := o.store.GetSelfHealRunByID(wsID, strings.TrimSpace(runID))
	if err != nil {
		return nil, errors.New("自愈记录不存在或不属于当前空间")
	}
	if run.Stage == storage.SelfHealStageCleanedUp {
		return run, nil
	}
	if run.Stage != storage.SelfHealStageAwaitingOwnerMerge && run.Stage != storage.SelfHealStageFailed {
		return nil, errors.New("自愈任务尚未进入终态，拒绝提前清理")
	}
	if !evoDefectIDRe.MatchString(run.DefectID) || run.BranchName != "selfheal/"+run.DefectID {
		return nil, errors.New("分支命名不符合 selfheal/<defectId> 精确围栏，拒绝清理")
	}
	wsRoot, _, err := o.resolveEvolutionWorkspaceDir(wsID)
	if err != nil {
		return nil, err
	}
	baseDir := filepath.Join(wsRoot, ".musedesk", "selfheal")
	if filepath.Clean(run.WorktreePath) == filepath.Clean(wsRoot) || !isEvolutionSubpath(baseDir, run.WorktreePath) {
		return nil, errors.New("清理目标路径超出隔离围栏，已拦截")
	}
	cleanCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	if _, err := runManagedGit(cleanCtx, wsRoot, "worktree", "remove", "--force", run.WorktreePath); err != nil {
		_ = os.RemoveAll(run.WorktreePath)
		_, _ = runManagedGit(cleanCtx, wsRoot, "worktree", "prune")
	}
	_, _ = runManagedGit(cleanCtx, wsRoot, "branch", "-D", run.BranchName)
	nowMs := o.evoHealth.now().UnixMilli()
	_ = o.store.UpdateSelfHealRunStage(wsID, run.ID, storage.SelfHealStageCleanedUp, run.RedEvidence, run.GreenEvidence, run.DiffStat, run.ErrorMsg, run.FinishedAt, nowMs)
	_ = o.store.UpdateEvolutionDefectStatus(wsID, run.DefectID, storage.EvolutionDefectStatusCandidate, storage.EvolutionDefectStatusOpen, nowMs)
	updated, _ := o.store.GetSelfHealRunByID(wsID, run.ID)
	return updated, nil
}
