package orchestrator

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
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
	var rootPath, wsName string
	if o.store != nil {
		if w, err := o.store.GetWorkspace(wsID); err == nil && w != nil && strings.TrimSpace(w.RootPath) != "" {
			rootPath, wsName = filepath.Clean(w.RootPath), strings.TrimSpace(w.Name)
		}
	}
	if rootPath == "" && wsID == storage.GeneralWorkspaceID && strings.TrimSpace(o.defaultWorkspace) != "" {
		rootPath, wsName = filepath.Clean(o.defaultWorkspace), "默认工作区"
	}
	if rootPath == "" {
		return "", "", errors.New("当前工作区未绑定本地目录，无法落盘")
	}
	if isCloudSandboxMode() {
		safeRoot, err := validateCloudSandboxWorkspaceDir(rootPath)
		if err != nil {
			return "", "", err
		}
		return safeRoot, wsName, nil
	}
	return rootPath, wsName, nil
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
		if isCloudSandboxMode() {
			return "", errors.New("云端托管沙箱模式下禁止写入全局 Skill，仅限当前租户工作区")
		}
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
	if isCloudSandboxMode() {
		return false
	}
	if draft.TargetScope == storage.EvolutionTargetScopeGlobal && o.skills != nil && strings.TrimSpace(o.skills.SharedDir()) != "" {
		return isEvolutionSubpath(o.skills.SharedDir(), draft.AppliedPath)
	}
	return false
}

func removeEvolutionAgentsBlock(existing, draftID string) (string, bool) {
	startMarker := fmt.Sprintf("<!-- musedesk:evolution:%s -->", draftID)
	endMarker := fmt.Sprintf("<!-- /musedesk:evolution:%s -->", draftID)
	sIdx := strings.Index(existing, startMarker)
	if sIdx < 0 {
		return "", false
	}
	eRel := strings.Index(existing[sIdx:], endMarker)
	if eRel < 0 {
		return "", false
	}
	before := strings.TrimRight(existing[:sIdx], "\n")
	after := strings.TrimLeft(existing[sIdx+eRel+len(endMarker):], "\n")
	if before == "" && after == "" {
		return "", true
	}
	if before == "" {
		return strings.TrimRight(after, "\n") + "\n", true
	}
	if after == "" {
		return before + "\n", true
	}
	return before + "\n\n" + strings.TrimRight(after, "\n") + "\n", true
}

func revertEvolutionAppliedFile(draft *storage.EvolutionDraftRow) error {
	curBytes, err := os.ReadFile(draft.AppliedPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) && !draft.PrevExisted {
			return nil
		}
		return errors.New("目标文件已变更或不存在，拒绝盲覆盖回滚")
	}
	if draft.AppliedHash != "" && sha256HexBytes(curBytes) == draft.AppliedHash {
		if draft.PrevExisted {
			if draft.PrevHash != "" && sha256HexBytes([]byte(draft.PrevContent)) != draft.PrevHash {
				return errors.New("历史快照哈希校验失败，拒绝回滚")
			}
			return atomicWriteEvolutionFile(draft.AppliedPath, []byte(draft.PrevContent))
		}
		if rmErr := os.Remove(draft.AppliedPath); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
			return rmErr
		}
		if draft.TargetKind == storage.EvolutionTargetKindSkill {
			_ = os.Remove(filepath.Dir(draft.AppliedPath))
		}
		return nil
	}
	if draft.TargetKind == storage.EvolutionTargetKindAgentsRule {
		next, found := removeEvolutionAgentsBlock(string(curBytes), draft.ID)
		if !found {
			return errors.New("AGENTS.md 中未找到本草案围栏标记，拒绝盲覆盖回滚")
		}
		if strings.TrimSpace(next) == "" && !draft.PrevExisted {
			return os.Remove(draft.AppliedPath)
		}
		return atomicWriteEvolutionFile(draft.AppliedPath, []byte(next))
	}
	return errors.New("目标 Skill 文件在转正后已被手工修改，拒绝盲覆盖回滚")
}
