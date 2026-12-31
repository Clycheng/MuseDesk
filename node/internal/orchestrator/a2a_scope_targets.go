package orchestrator

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func isSensitiveArtifact(p string) bool {
	return config.IsSensitiveLocalPath(p) || config.IsSensitiveDir(p)
}

func expandAndValidateA2AArtifacts(callerWS string, rawPaths []string) ([]string, error) {
	if len(rawPaths) == 0 {
		return nil, nil
	}
	if len(rawPaths) > A2AMaxArtifacts {
		return nil, fmt.Errorf("artifactPaths exceeds maximum of %d items", A2AMaxArtifacts)
	}
	home, _ := os.UserHomeDir()
	out := make([]string, 0, len(rawPaths))
	seen := map[string]bool{}
	for _, raw := range rawPaths {
		clean, ok, err := validateSingleA2AArtifactPath(callerWS, home, raw)
		if err != nil {
			return nil, err
		}
		if ok && !seen[clean] {
			seen[clean] = true
			out = append(out, clean)
		}
	}
	return out, nil
}

func validateSingleA2AArtifactPath(callerWS, home, raw string) (string, bool, error) {
	p := strings.TrimSpace(raw)
	if p == "" {
		return "", false, nil
	}
	if home != "" && (p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`)) {
		p = filepath.Join(home, strings.TrimPrefix(strings.TrimPrefix(strings.TrimPrefix(p, `~\`), "~/"), "~"))
	}
	if !filepath.IsAbs(p) && strings.TrimSpace(callerWS) != "" {
		p = filepath.Join(callerWS, p)
	}
	clean := filepath.Clean(p)
	base := filepath.Base(clean)
	if isSensitiveArtifact(clean) {
		return "", false, fmt.Errorf("artifact path %q is blocked by security policy", base)
	}
	if _, lerr := os.Lstat(clean); lerr == nil {
		realTarget, err := filepath.EvalSymlinks(clean)
		if err != nil {
			return "", false, fmt.Errorf("artifact path %q is a broken or unsafe symlink", base)
		}
		if isSensitiveArtifact(filepath.Clean(realTarget)) {
			return "", false, fmt.Errorf("artifact path %q resolves to a sensitive location blocked by security policy", base)
		}
		return clean, true, nil
	} else if !os.IsNotExist(lerr) {
		return "", false, fmt.Errorf("artifact path %q cannot be verified safely", base)
	}
	if err := verifyNonExistentArtifactAncestors(clean); err != nil {
		return "", false, err
	}
	return clean, true, nil
}

// verifyNonExistentArtifactAncestors walks up to the nearest existing ancestor to prevent
// parent symlinks to sensitive directories (.git / .musedesk/data) from bypassing policy.
func verifyNonExistentArtifactAncestors(clean string) error {
	ancestor, base := filepath.Dir(clean), filepath.Base(clean)
	tailParts := []string{base}
	for {
		if _, aerr := os.Lstat(ancestor); aerr == nil {
			realAncestor, err := filepath.EvalSymlinks(ancestor)
			if err != nil {
				return fmt.Errorf("artifact path %q has a broken or unsafe parent symlink", base)
			}
			realAncestor = filepath.Clean(realAncestor)
			reconstructed := realAncestor
			for idx := len(tailParts) - 1; idx >= 0; idx-- {
				reconstructed = filepath.Join(reconstructed, tailParts[idx])
			}
			if isSensitiveArtifact(realAncestor) || isSensitiveArtifact(filepath.Clean(reconstructed)) {
				return fmt.Errorf("artifact path %q resolves to a sensitive location blocked by security policy", base)
			}
			return nil
		} else if !os.IsNotExist(aerr) {
			return fmt.Errorf("artifact path %q cannot be verified safely", base)
		}
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			return nil
		}
		tailParts = append(tailParts, filepath.Base(ancestor))
		ancestor = parent
	}
}

// resolveThreadWorkspaceScopeLocked returns a deterministic workspace isolation key for a thread.
func (o *Orchestrator) resolveThreadWorkspaceScopeLocked(th *ThreadRecord) string {
	if th == nil {
		return storage.GeneralWorkspaceID
	}
	if ws := strings.TrimSpace(th.WorkspaceID); ws != "" {
		return storage.NormalizeWorkspaceScope(ws)
	}
	return o.resolveWorkspacePathScope(th.WorkspacePath)
}

func (o *Orchestrator) resolveWorkspacePathScope(wsPath string) string {
	norm := normalizeWorkspaceCompare(wsPath)
	if norm == "" || storage.IsPseudoWorkspace("", norm) {
		return storage.GeneralWorkspaceID
	}
	if o.store != nil {
		if scope := o.store.ResolveWorkspaceScopeByPath(norm); scope != "" {
			return scope
		}
	}
	return "path:" + norm
}

func (o *Orchestrator) resolveCallerWorkspaceScopeLocked(callerThreadID, callerAgentID string) (string, bool) {
	if callerThreadID != "" && o.threads[callerThreadID] != nil {
		return o.resolveThreadWorkspaceScopeLocked(o.threads[callerThreadID]), true
	}
	if callerAgentID != "" {
		if dm := o.threads["dm-"+callerAgentID]; dm != nil {
			return o.resolveThreadWorkspaceScopeLocked(dm), true
		}
		if ag := o.agents[callerAgentID]; ag != nil {
			return o.resolveWorkspacePathScope(ag.WorkspacePath), true
		}
	}
	return "", false
}

// ListA2ATargets returns reachable DM and group threads within the caller's workspace boundary.
func (o *Orchestrator) ListA2ATargets(callerThreadID, callerAgentID, query string, includeGroups bool) []A2ATarget {
	o.mu.Lock()
	defer o.mu.Unlock()
	callerScope, okScope := o.resolveCallerWorkspaceScopeLocked(strings.TrimSpace(callerThreadID), strings.TrimSpace(callerAgentID))
	if !okScope || callerScope == "" {
		return []A2ATarget{}
	}
	trustedSet := map[string]bool{}
	if ca, ok := o.agents[callerAgentID]; callerAgentID != "" && ok {
		for _, tid := range ca.TrustedRelayTargets {
			trustedSet[tid] = true
		}
	}
	qLow := strings.ToLower(strings.TrimSpace(query))
	out := make([]A2ATarget, 0, len(o.threads))
	for _, th := range o.threads {
		// Gate 3 (US-03L2): Strictly isolate A2A target discovery to the caller's workspace scope.
		if th == nil || th.ID == callerThreadID || o.resolveThreadWorkspaceScopeLocked(th) != callerScope || (!includeGroups && th.Type != "dm") {
			continue
		}
		target, searchParts := o.buildA2ATargetRecordLocked(th, trustedSet[th.ID])
		if qLow != "" && !strings.Contains(strings.ToLower(strings.Join(searchParts, " ")), qLow) {
			continue
		}
		out = append(out, target)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].LastActiveAt != out[j].LastActiveAt {
			return out[i].LastActiveAt > out[j].LastActiveAt
		}
		if out[i].Name != out[j].Name {
			return out[i].Name < out[j].Name
		}
		return out[i].ThreadID < out[j].ThreadID
	})
	if len(out) > A2AMaxTargets {
		return out[:A2AMaxTargets]
	}
	return out
}

func (o *Orchestrator) buildA2ATargetRecordLocked(th *ThreadRecord, isTrusted bool) (A2ATarget, []string) {
	wsName := ""
	if strings.TrimSpace(th.WorkspacePath) != "" {
		wsName = filepath.Base(filepath.Clean(th.WorkspacePath))
	}
	target := A2ATarget{ThreadID: th.ID, Type: th.Type, Name: th.Name, WorkspaceName: wsName, IsTrustedPartner: isTrusted}
	if n := len(th.Messages); n > 0 {
		target.LastActiveAt = th.Messages[n-1].TS
	}
	searchParts := []string{th.Name, wsName}
	if th.Type == "dm" {
		if a := o.agents[th.AgentID]; a != nil {
			if strings.TrimSpace(target.Name) == "" {
				target.Name = a.Name
			}
			target.Role = a.Role
			if a.Profile != nil && strings.TrimSpace(a.Profile.Summary) != "" {
				target.ProfileSummary = a.Profile.Summary
			}
			searchParts = append(searchParts, a.Name, a.Role, target.ProfileSummary)
		}
		return target, searchParts
	}
	target.LeadAgentID = th.LeadAgentID
	for _, mid := range th.Members {
		if a := o.agents[mid]; a != nil {
			target.Members = append(target.Members, A2ATargetMember{AgentID: a.ID, Name: a.Name, Role: a.Role})
			searchParts = append(searchParts, a.Name, a.Role)
		}
	}
	return target, searchParts
}

func (o *Orchestrator) resolveA2ATargetRecipientsLocked(targetThread *ThreadRecord, reqMentionIDs []string, targetName string) ([]string, []string, string) {
	if targetThread.Type == "dm" {
		if targetThread.AgentID != "" && o.agents[targetThread.AgentID] != nil {
			return []string{targetThread.AgentID}, nil, ""
		}
		return nil, nil, "target thread has no available recipient agent"
	}
	recipients, mentionNames, errMsg := o.resolveGroupA2ARecipientsLocked(targetThread, reqMentionIDs, targetName)
	if errMsg == "" && len(recipients) == 0 {
		return nil, nil, "target thread has no available recipient agent"
	}
	return recipients, mentionNames, errMsg
}

func (o *Orchestrator) resolveGroupA2ARecipientsLocked(targetThread *ThreadRecord, reqMentionIDs []string, targetName string) ([]string, []string, string) {
	var recipients, mentionNames []string
	seenM := map[string]bool{}
	for _, raw := range reqMentionIDs {
		mid := strings.TrimSpace(raw)
		if mid == "" || seenM[mid] {
			continue
		}
		if !containsString(targetThread.Members, mid) {
			return nil, nil, fmt.Sprintf("agent %q is not a member of group %q", mid, targetName)
		}
		ma := o.agents[mid]
		if ma == nil {
			return nil, nil, fmt.Sprintf("agent %q is no longer available", mid)
		}
		seenM[mid] = true
		recipients = append(recipients, mid)
		if strings.TrimSpace(ma.Name) != "" {
			mentionNames = append(mentionNames, ma.Name)
		}
	}
	if len(recipients) > 0 {
		return recipients, mentionNames, ""
	}
	// Default single entry point: group lead (if valid member & alive) or first alive member. Never broadcast to whole group.
	if targetThread.LeadAgentID != "" && containsString(targetThread.Members, targetThread.LeadAgentID) && o.agents[targetThread.LeadAgentID] != nil {
		return []string{targetThread.LeadAgentID}, nil, ""
	}
	for _, mid := range targetThread.Members {
		if o.agents[mid] != nil {
			return []string{mid}, nil, ""
		}
	}
	return nil, nil, ""
}
