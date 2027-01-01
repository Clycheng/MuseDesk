package orchestrator

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const evoDistillMinHits = 2

type evolutionFeedbackInput struct {
	WorkspaceID, SourceKind, Title, TriggerCond, RootCause, CorrectAction, VerifyCmd, TargetKind string
}

type evolutionDistillResult struct {
	HitCount          int
	ThresholdReached  bool
	Draft             *storage.EvolutionDraftRow
	PendingCapReached bool
}

var (
	evoSlugInvalidRe  = regexp.MustCompile(`[^a-z0-9-]+`)
	evoMultiDashRe    = regexp.MustCompile(`-+`)
	evoPrivateIPRe    = regexp.MustCompile(`\b(?:127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b`)
	evoInternalHostRe = regexp.MustCompile(`(?i)(?:\b[a-z0-9-]+\.(?:local|internal|lan|corp)\b|\blocalhost\b|\bfe5\b)`)
	evoPunctReplacer  = strings.NewReplacer("，", " ", "。", " ", "：", " ", "、", " ", ",", " ", ".", " ", ":", " ", ";", " ")
)

var globalEvolutionSanitizeRules = []struct {
	label    string
	patterns []string
}{
	{label: "包含本机绝对路径", patterns: []string{"/users/", "/home/", "/var/", "/etc/", "/private/", `c:\`, `d:\`, "~/"}},
	{label: "包含疑似密钥或凭据", patterns: []string{"sk-", "ghp_", "gho_", "github_pat_", "xoxb-", "xoxp-", "aiza", "akia", "bearer ", "-----begin", "token=", "password=", "secret=", "api_key=", "apikey="}},
}

func normalizeEvolutionField(raw string, maxRunes int) string {
	clean := strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
	if maxRunes > 0 && utf8.RuneCountInString(clean) > maxRunes {
		return string([]rune(clean)[:maxRunes])
	}
	return clean
}

func normalizeEvolutionSourceKind(raw string) string {
	switch strings.TrimSpace(raw) {
	case storage.EvolutionSourceWorkflowReject, storage.EvolutionSourceRecurringFault:
		return strings.TrimSpace(raw)
	default:
		return storage.EvolutionSourceOwnerCorrection
	}
}

func normalizeEvolutionTargetKind(raw string) string {
	if strings.TrimSpace(raw) == storage.EvolutionTargetKindAgentsRule {
		return storage.EvolutionTargetKindAgentsRule
	}
	return storage.EvolutionTargetKindSkill
}

func evolutionFeedbackFingerprint(sourceKind, triggerCond, rootCause string) string {
	norm := func(s string) string {
		return strings.Join(strings.Fields(evoPunctReplacer.Replace(strings.ToLower(normalizeEvolutionField(s, 240)))), " ")
	}
	sum := sha256.Sum256([]byte(normalizeEvolutionSourceKind(sourceKind) + "\n" + norm(triggerCond) + "\n" + norm(rootCause)))
	return hex.EncodeToString(sum[:])[:16]
}

func deriveEvolutionSlug(title, fingerprint string) string {
	base := strings.Trim(evoMultiDashRe.ReplaceAllString(evoSlugInvalidRe.ReplaceAllString(strings.ToLower(strings.TrimSpace(title)), "-"), "-"), "-")
	if len(base) > 36 {
		base = strings.Trim(base[:36], "-")
	}
	if len(base) < 3 {
		base = "evo-" + fingerprint[:10]
	} else if !strings.HasPrefix(base, "evo-") {
		base = "evo-" + base
	}
	if len(base) > 48 {
		base = strings.Trim(base[:48], "-")
	}
	if !skillhub.IsSafeSkillSlug(base) {
		return "evo-" + fingerprint[:10]
	}
	return base
}

// ValidateGlobalEvolutionSanitized blocks leaking local paths, secrets, internal hosts, or workspace names globally.
func ValidateGlobalEvolutionSanitized(content, workspaceName, workspaceRoot string) []string {
	low := strings.ToLower(content)
	var reasons []string
	for _, rule := range globalEvolutionSanitizeRules {
		for _, p := range rule.patterns {
			if strings.Contains(low, p) {
				reasons = append(reasons, fmt.Sprintf("%s（命中 %s）", rule.label, p))
				break
			}
		}
	}
	if root := strings.ToLower(strings.TrimSpace(workspaceRoot)); len(root) >= 4 && strings.Contains(low, root) {
		reasons = append(reasons, "包含当前工作区本地路径")
	}
	if evoPrivateIPRe.MatchString(content) || evoInternalHostRe.MatchString(content) {
		reasons = append(reasons, "包含内网域名、私网 IP 或内部主机标识")
	}
	wsName := strings.TrimSpace(workspaceName)
	lowName := strings.ToLower(wsName)
	if utf8.RuneCountInString(wsName) >= 2 && lowName != "general" && lowName != "default" && wsName != "默认工作区" && strings.Contains(low, lowName) {
		reasons = append(reasons, fmt.Sprintf("包含当前工作区专有名称（%s）", wsName))
	}
	return reasons
}

func renderEvolutionSkillMarkdown(d storage.EvolutionDraftRow) string {
	title := normalizeEvolutionField(d.Title, 120)
	verify := firstNonEmpty(strings.TrimSpace(d.VerifyCmd), "按验收清单逐条核验并确认无回归")
	return fmt.Sprintf("---\nname: %s\ndescription: %q\n---\n\n# %s\n\n## 触发条件\n%s\n\n## 错因\n%s\n\n## 正确做法\n%s\n\n## 验证命令\n%s\n",
		d.Slug, title, title, d.TriggerCond, d.RootCause, d.CorrectAction, verify)
}

func renderEvolutionAgentsBlock(d storage.EvolutionDraftRow) string {
	verify := firstNonEmpty(strings.TrimSpace(d.VerifyCmd), "按验收清单逐条核验并确认无回归")
	return fmt.Sprintf("<!-- musedesk:evolution:%s -->\n### %s\n- **触发条件**：%s\n- **错因**：%s\n- **正确做法**：%s\n- **验证命令**：%s\n<!-- /musedesk:evolution:%s -->",
		d.ID, d.Title, d.TriggerCond, d.RootCause, d.CorrectAction, verify, d.ID)
}

func upsertEvolutionAgentsBlock(existing, draftID, block string) string {
	startMarker := fmt.Sprintf("<!-- musedesk:evolution:%s -->", draftID)
	endMarker := fmt.Sprintf("<!-- /musedesk:evolution:%s -->", draftID)
	if sIdx := strings.Index(existing, startMarker); sIdx >= 0 {
		if eIdx := strings.Index(existing[sIdx:], endMarker); eIdx >= 0 {
			return existing[:sIdx] + block + existing[sIdx+eIdx+len(endMarker):]
		}
	}
	if trimmed := strings.TrimRight(existing, "\n"); trimmed != "" {
		return trimmed + "\n\n" + block + "\n"
	}
	return block + "\n"
}

func evolutionDraftID(wsID, fingerprint string) string {
	sum := sha256.Sum256([]byte(wsID + "\n" + fingerprint))
	return "ed_" + hex.EncodeToString(sum[:])[:16]
}

func (o *Orchestrator) ingestEvolutionNegativeFeedback(in evolutionFeedbackInput) (evolutionDistillResult, error) {
	if o == nil || o.store == nil {
		return evolutionDistillResult{}, errors.New("store unavailable")
	}
	trigger, cause := normalizeEvolutionField(in.TriggerCond, 300), normalizeEvolutionField(in.RootCause, 400)
	if trigger == "" || cause == "" {
		return evolutionDistillResult{}, errors.New("triggerCond and rootCause are required")
	}
	action := firstNonEmpty(normalizeEvolutionField(in.CorrectAction, 400), "执行前核对触发条件与错因，严格按规范落实修正措施")
	verify := normalizeEvolutionField(in.VerifyCmd, 240)
	title := firstNonEmpty(normalizeEvolutionField(in.Title, 80), normalizeEvolutionField(trigger, 48))
	wsID, src := resolveEvolutionWS(in.WorkspaceID), normalizeEvolutionSourceKind(in.SourceKind)
	fp, nowMs := evolutionFeedbackFingerprint(src, trigger, cause), o.evoHealth.now().UnixMilli()
	hits, err := o.store.RecordEvolutionFeedbackHit(storage.EvolutionFeedbackHit{
		WorkspaceID: wsID, Fingerprint: fp, SourceKind: src, Title: title,
		TriggerCond: trigger, RootCause: cause, CorrectAction: action, VerifyCmd: verify, NowMs: nowMs,
	})
	if err != nil {
		return evolutionDistillResult{}, err
	}
	res := evolutionDistillResult{HitCount: hits, ThresholdReached: hits >= evoDistillMinHits}
	if hits < evoDistillMinHits {
		return res, nil
	}
	saved, _, uErr := o.store.UpsertEvolutionDraft(storage.EvolutionDraftRow{
		ID: evolutionDraftID(wsID, fp), WorkspaceID: wsID, Fingerprint: fp, SourceKind: src, HitCount: hits,
		Title: title, Slug: deriveEvolutionSlug(title, fp), TargetKind: normalizeEvolutionTargetKind(in.TargetKind),
		TargetScope: storage.EvolutionTargetScopeWorkspace, TriggerCond: trigger, RootCause: cause,
		CorrectAction: action, VerifyCmd: verify, UpdatedAt: nowMs,
	})
	if errors.Is(uErr, storage.ErrEvolutionPendingLimit) {
		res.PendingCapReached = true
		return res, nil
	}
	if uErr != nil {
		return res, uErr
	}
	res.Draft = &saved
	return res, nil
}

func (o *Orchestrator) recordEvolutionWorkflowRejectFeedback(wsID, stepTitle, reason string) {
	if strings.TrimSpace(reason) == "" {
		return
	}
	step := firstNonEmpty(normalizeEvolutionField(stepTitle, 48), "质检步骤")
	_, _ = o.ingestEvolutionNegativeFeedback(evolutionFeedbackInput{
		WorkspaceID: wsID, SourceKind: storage.EvolutionSourceWorkflowReject,
		Title: fmt.Sprintf("避免「%s」重复被打回", step), TriggerCond: fmt.Sprintf("工作流步骤「%s」提交交付前", step),
		RootCause: reason, CorrectAction: "提交前按质检打回原因逐项自查并补齐验证证据",
		VerifyCmd: "确认满足步骤验收清单后再提交审核", TargetKind: storage.EvolutionTargetKindSkill,
	})
}
