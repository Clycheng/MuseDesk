package orchestrator

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

// ErrAutopilotConstitutionExists is returned when atomic template creation encounters an existing target.
var ErrAutopilotConstitutionExists = errors.New("already_exists: constitution file already exists")

const defaultAutopilotConstitutionTemplate = `# 群产品宪法（EVOLUTION.md）
## 1. 产品目标
- 写清本群长期服务的用户、核心场景与成功指标。
## 2. 质量与安全红线
- 严禁破坏工作区隔离、严禁泄露密钥/凭据、严禁绕过自动化门禁；每次改动附带可复现测试或实盘证据。
## 3. 每波交付原则
- 每波聚焦 1 个高价值可验收目标，先跑通主链路再补边界单测；完成后单独一行输出 WAVE_DONE 进入自动冷却续波。
## 4. 禁止事项
- 禁止未经授权的外部依赖、破坏性清库操作或高风险越权变更。
`

func isSameOrSubpath(baseDir, targetPath string) bool {
	return filepath.Clean(baseDir) == filepath.Clean(targetPath) || isEvolutionSubpath(baseDir, targetPath)
}

func verifyNoSymlinkEscapeAncestor(wsRoot, realRoot, parentDir string) error {
	cur, rootClean := filepath.Clean(parentDir), filepath.Clean(wsRoot)
	for {
		if !isSameOrSubpath(rootClean, cur) || config.IsSensitiveLocalPath(cur) {
			return fmt.Errorf("constitution parent outside workspace or sensitive")
		}
		if _, err := os.Lstat(cur); err == nil {
			realAnc, rerr := filepath.EvalSymlinks(cur)
			if rerr != nil || !isSameOrSubpath(realRoot, realAnc) || config.IsSensitiveLocalPath(realAnc) {
				return fmt.Errorf("constitution parent symlink escapes workspace")
			}
			return nil
		} else if !os.IsNotExist(err) {
			return err
		}
		next := filepath.Dir(cur)
		if next == cur {
			return fmt.Errorf("workspace root unreachable")
		}
		cur = next
	}
}

func createAutopilotConstitutionAtomically(wsRoot, cleanPath string) error {
	root := strings.TrimSpace(wsRoot)
	candidate := filepath.Join(root, filepath.FromSlash(cleanPath))
	if root == "" || !isEvolutionSubpath(root, candidate) || config.IsSensitiveLocalPath(candidate) {
		return fmt.Errorf("constitutionPath outside workspace or sensitive")
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return fmt.Errorf("workspace root invalid: %w", err)
	}
	if _, err := os.Lstat(candidate); err == nil {
		return ErrAutopilotConstitutionExists
	} else if !os.IsNotExist(err) {
		return err
	}
	parentDir := filepath.Dir(candidate)
	if err := verifyNoSymlinkEscapeAncestor(root, realRoot, parentDir); err != nil {
		return err
	}
	if err := os.MkdirAll(parentDir, 0o755); err != nil {
		return err
	}
	realParent, err := filepath.EvalSymlinks(parentDir)
	if err != nil || !isSameOrSubpath(realRoot, realParent) || config.IsSensitiveLocalPath(realParent) {
		return fmt.Errorf("constitution parent escaped workspace after mkdir")
	}
	finalTarget := filepath.Join(realParent, filepath.Base(cleanPath))
	if !isEvolutionSubpath(realRoot, finalTarget) || config.IsSensitiveLocalPath(finalTarget) {
		return fmt.Errorf("constitution target outside workspace or sensitive")
	}
	f, err := os.OpenFile(finalTarget, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		if os.IsExist(err) {
			return ErrAutopilotConstitutionExists
		}
		return err
	}
	_, werr := f.WriteString(defaultAutopilotConstitutionTemplate)
	cerr := f.Close()
	if werr != nil {
		return werr
	}
	return cerr
}

// InitAutopilotConstitution atomically creates a default EVOLUTION.md template strictly inside the group workspace.
func (o *Orchestrator) InitAutopilotConstitution(threadID, rawPath string) error {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return fmt.Errorf("threadId required")
	}
	ap, ok := o.loadThreadAutopilot(tid)
	if !ok {
		return fmt.Errorf("free group %s not found", tid)
	}
	o.mu.Lock()
	var wsRoot string
	if th := o.threads[tid]; th != nil {
		wsRoot = firstNonEmpty(strings.TrimSpace(th.WorkspacePath), strings.TrimSpace(o.defaultWorkspace))
	}
	o.mu.Unlock()
	cleanPath, err := validateAutopilotConstitutionRelPath(firstNonEmpty(strings.TrimSpace(rawPath), ap.Config.ConstitutionPath))
	if err != nil {
		return err
	}
	if err := createAutopilotConstitutionAtomically(wsRoot, cleanPath); err != nil {
		return err
	}
	o.auto.runtimeMu.Lock()
	if o.store != nil {
		if latest, gerr := o.store.GetThreadRunAutopilot(tid, ap.WorkspaceID, o.autopilotNow()); gerr == nil && latest != nil {
			ap = *latest
		}
		ap.Config.ConstitutionPath = cleanPath
		if saved, serr := o.store.SaveThreadRunAutopilot(ap, o.autopilotNow()); serr == nil {
			ap = saved
		}
	} else {
		ap.Config.ConstitutionPath = cleanPath
	}
	o.mu.Lock()
	o.syncThreadAutopilotToMemoryLocked(tid, ap.ToProtocol())
	o.mu.Unlock()
	o.auto.runtimeMu.Unlock()
	o.applyAutopilotContextMeta(tid, cleanPath, true, nil)
	if row, okRow := o.getOrInitThreadRunRow(tid); okRow {
		o.broadcastRuntimeState(row)
	}
	o.MarkSyncDirty()
	return nil
}

func mapAutopilotHaltOutcome(errCode string) string {
	switch strings.TrimSpace(errCode) {
	case protocol.CodeAutopilotBudgetExhausted:
		return protocol.AutopilotWaveOutcomeBudgetExhausted
	case protocol.CodeAutopilotResourceGuard:
		return protocol.AutopilotWaveOutcomeResourceGuard
	default:
		return protocol.AutopilotWaveOutcomeStalled
	}
}

func appendAutopilotWaveRecord(ap *storage.ThreadRunAutopilotRow, rec protocol.ThreadAutopilotWaveRecord) {
	if ap == nil {
		return
	}
	rec.WaveIndex, rec.Turns, rec.SignalCount, rec.FinishedAtMs = max(1, rec.WaveIndex), max(0, rec.Turns), max(0, rec.SignalCount), max(0, rec.FinishedAtMs)
	rec.Reason = clipRunesWithSuffix(rec.Reason, 120, "")
	if len(ap.RecentWaves) > 0 {
		prev := ap.RecentWaves[0]
		if delta := rec.FinishedAtMs - prev.FinishedAtMs; prev.WaveIndex == rec.WaveIndex && prev.Outcome == rec.Outcome && prev.Reason == rec.Reason && delta >= -5000 && delta <= 5000 {
			return
		}
	}
	next := append([]protocol.ThreadAutopilotWaveRecord{rec}, ap.RecentWaves...)
	ap.RecentWaves = protocol.NormalizeAutopilotRecentWaves(next)
}
