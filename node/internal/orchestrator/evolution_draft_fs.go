package orchestrator

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func resolveEvolutionWS(raw string) string {
	if wsID := storage.NormalizeWorkspaceScope(strings.TrimSpace(raw)); wsID != "" {
		return wsID
	}
	return storage.GeneralWorkspaceID
}

func sha256HexBytes(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func isEvolutionSubpath(baseDir, targetPath string) bool {
	absBase, err1 := filepath.Abs(filepath.Clean(baseDir))
	absTarget, err2 := filepath.Abs(filepath.Clean(targetPath))
	if err1 != nil || err2 != nil {
		return false
	}
	rel, err := filepath.Rel(absBase, absTarget)
	return err == nil && rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

func atomicWriteEvolutionFile(targetPath string, data []byte) error {
	dir := filepath.Dir(targetPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".evo-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpName) }
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		cleanup()
		return err
	}
	if err := tmp.Chmod(0o644); err != nil {
		_ = tmp.Close()
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return err
	}
	if err := os.Rename(tmpName, targetPath); err != nil {
		cleanup()
		return err
	}
	return nil
}

func (o *Orchestrator) resolveEvolutionWorkspaceDir(wsID string) (string, string, error) {
	if o.store != nil {
		if w, err := o.store.GetWorkspace(wsID); err == nil && w != nil && strings.TrimSpace(w.RootPath) != "" {
			return filepath.Clean(w.RootPath), strings.TrimSpace(w.Name), nil
		}
	}
	if wsID == storage.GeneralWorkspaceID && strings.TrimSpace(o.defaultWorkspace) != "" {
		return filepath.Clean(o.defaultWorkspace), "默认工作区", nil
	}
	return "", "", errors.New("当前工作区未绑定本地目录，无法落盘")
}

func (o *Orchestrator) resolveSafeEvolutionTargetPath(wsRoot, targetKind, targetScope, slug string) (string, error) {
	if targetKind == storage.EvolutionTargetKindAgentsRule {
		if targetScope == storage.EvolutionTargetScopeGlobal {
			return "", errors.New("AGENTS.md 规则仅允许写入当前工作区，禁止写全局")
		}
		target := filepath.Join(wsRoot, "AGENTS.md")
		if !isEvolutionSubpath(wsRoot, target) {
			return "", errors.New("非法 AGENTS.md 目标路径")
		}
		return target, nil
	}
	if !skillhub.IsSafeSkillSlug(slug) {
		return "", errors.New("非法 Skill slug，禁止路径穿越或特殊字符")
	}
	if targetScope == storage.EvolutionTargetScopeGlobal {
		if o.skills == nil || strings.TrimSpace(o.skills.SharedDir()) == "" {
			return "", errors.New("全局 Skill 目录不可用")
		}
		base := filepath.Clean(o.skills.SharedDir())
		target := filepath.Join(base, slug, "SKILL.md")
		if !isEvolutionSubpath(base, target) {
			return "", errors.New("非法全局 Skill 目标路径")
		}
		return target, nil
	}
	base := filepath.Join(wsRoot, ".musedesk", "skills")
	target := filepath.Join(base, slug, "SKILL.md")
	if !isEvolutionSubpath(wsRoot, target) || !isEvolutionSubpath(base, target) {
		return "", errors.New("非法工作区 Skill 目标路径")
	}
	return target, nil
}

func (o *Orchestrator) isEvolutionRollbackPathAllowed(wsRoot string, draft *storage.EvolutionDraftRow) bool {
	if isEvolutionSubpath(wsRoot, draft.AppliedPath) {
		return true
	}
	if draft.TargetScope == storage.EvolutionTargetScopeGlobal && o.skills != nil && strings.TrimSpace(o.skills.SharedDir()) != "" {
		return isEvolutionSubpath(o.skills.SharedDir(), draft.AppliedPath)
	}
	return false
}

func revertEvolutionAppliedFile(draft *storage.EvolutionDraftRow) error {
	if draft.PrevExisted {
		return atomicWriteEvolutionFile(draft.AppliedPath, []byte(draft.PrevContent))
	}
	if err := os.Remove(draft.AppliedPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if draft.TargetKind == storage.EvolutionTargetKindSkill {
		_ = os.Remove(filepath.Dir(draft.AppliedPath))
	}
	return nil
}
