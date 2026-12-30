package orchestrator

import (
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type a2aHandoffPolicyDecision struct {
	NeedApproval   bool
	ChainMinPerm   protocol.PermissionMode
	TargetPerm     protocol.PermissionMode
	IsEscalation   bool
	SenderReadonly bool
	FromSystem     bool
	CanTrustTarget bool
}

func permRank(p protocol.PermissionMode) int {
	switch protocol.PermissionMode(strings.ToLower(strings.TrimSpace(string(p)))) {
	case protocol.PermissionReadOnly:
		return 0
	case protocol.PermissionAsk:
		return 1
	case protocol.PermissionAuto:
		return 2
	default:
		return 0 // fail-closed for unknown permission modes
	}
}

func normalizeAgentPerm(p protocol.PermissionMode) protocol.PermissionMode {
	raw := strings.ToLower(strings.TrimSpace(string(p)))
	switch protocol.PermissionMode(raw) {
	case protocol.PermissionReadOnly:
		return protocol.PermissionReadOnly
	case protocol.PermissionAsk:
		return protocol.PermissionAsk
	case protocol.PermissionAuto, "":
		return protocol.PermissionAuto
	default:
		return protocol.PermissionReadOnly
	}
}

func minPerm(a, b protocol.PermissionMode) protocol.PermissionMode {
	na := normalizePermOrEmpty(a)
	nb := normalizePermOrEmpty(b)
	if na == "" && nb == "" {
		return protocol.PermissionReadOnly
	}
	if na == "" {
		return nb
	}
	if nb == "" {
		return na
	}
	if permRank(na) <= permRank(nb) {
		return na
	}
	return nb
}

func maxPerm(a, b protocol.PermissionMode) protocol.PermissionMode {
	na := normalizePermOrEmpty(a)
	nb := normalizePermOrEmpty(b)
	if na == "" {
		return nb
	}
	if nb == "" {
		return na
	}
	if permRank(na) >= permRank(nb) {
		return na
	}
	return nb
}

func normalizePermOrEmpty(p protocol.PermissionMode) protocol.PermissionMode {
	raw := strings.ToLower(strings.TrimSpace(string(p)))
	if raw == "" {
		return ""
	}
	switch protocol.PermissionMode(raw) {
	case protocol.PermissionReadOnly:
		return protocol.PermissionReadOnly
	case protocol.PermissionAsk:
		return protocol.PermissionAsk
	case protocol.PermissionAuto:
		return protocol.PermissionAuto
	default:
		return protocol.PermissionReadOnly
	}
}

// resolveTurnChainMinPermLocked computes the effective ChainMinPerm watermark for an active turn.
// ONLY direct human-initiated first hops (TriggerMode == "user" && HopCount == 0 && GroupRelayHop == 0)
// reset the watermark to the caller's permission mode. All cross-thread A2A hops and same-group relays
// (GroupRelayHop >= 1) strictly inherit min(prev.ChainMinPerm, caller.PermissionMode).
func (o *Orchestrator) resolveTurnChainMinPermLocked(meta a2aTurnMeta, agentID string, groupRelayHop int) protocol.PermissionMode {
	callerPerm := protocol.PermissionAuto
	if ag, ok := o.agents[agentID]; ok && ag != nil {
		callerPerm = normalizeAgentPerm(ag.PermissionMode)
	}
	if meta.ReadOnlyOverride {
		callerPerm = protocol.PermissionReadOnly
	} else if meta.MemberOrigin {
		callerPerm = EffectiveMemberPermission(callerPerm)
	} else if meta.VoiceOrigin {
		callerPerm = EffectiveVoicePermission(callerPerm, true)
	}
	trigger := strings.TrimSpace(meta.TriggerMode)
	if trigger == "" {
		trigger = "user"
	}
	if trigger == "user" && meta.HopCount == 0 && groupRelayHop == 0 {
		return callerPerm
	}
	prev := normalizePermOrEmpty(meta.ChainMinPerm)
	if prev == "" {
		return callerPerm
	}
	return minPerm(prev, callerPerm)
}

func (o *Orchestrator) effectiveStepChainMinPerm(meta a2aTurnMeta, agentID string) protocol.PermissionMode {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.resolveTurnChainMinPermLocked(meta, agentID, meta.GroupRelayHop)
}

// computeTargetPermLocked resolves the effective permission watermark of a target thread.
// For DMs it uses the target agent's PermissionMode; for groups it strictly uses max(member.PermissionMode).
func (o *Orchestrator) computeTargetPermLocked(targetThread *ThreadRecord) protocol.PermissionMode {
	if targetThread == nil {
		return protocol.PermissionAuto
	}
	if targetThread.Type == "dm" {
		if a, ok := o.agents[targetThread.AgentID]; ok && a != nil {
			return normalizeAgentPerm(a.PermissionMode)
		}
		return protocol.PermissionAuto
	}
	hasMember := false
	highest := protocol.PermissionReadOnly
	for _, mid := range targetThread.Members {
		if a, ok := o.agents[mid]; ok && a != nil {
			p := normalizeAgentPerm(a.PermissionMode)
			if !hasMember {
				highest = p
				hasMember = true
			} else {
				highest = maxPerm(highest, p)
			}
		}
	}
	if !hasMember {
		return protocol.PermissionAuto
	}
	return highest
}

func (o *Orchestrator) areSameGroupPeersLocked(callerThreadID, callerAgentID, callerScope string, targetThread *ThreadRecord) bool {
	if targetThread == nil || callerAgentID == "" {
		return false
	}
	if targetThread.Type == "group" {
		return containsString(targetThread.Members, callerAgentID)
	}
	targetAgentID := strings.TrimSpace(targetThread.AgentID)
	if targetAgentID == "" {
		return false
	}
	if callerTh := o.threads[callerThreadID]; callerTh != nil && callerTh.Type == "group" {
		if containsString(callerTh.Members, targetAgentID) {
			return true
		}
	}
	for _, th := range o.threads {
		if th == nil || th.Type != "group" {
			continue
		}
		if o.resolveThreadWorkspaceScopeLocked(th) != callerScope {
			continue
		}
		if containsString(th.Members, callerAgentID) && containsString(th.Members, targetAgentID) {
			return true
		}
	}
	return false
}

// evaluateA2AHandoffPolicyLocked enforces the 2-layer workspace org permission watermark:
//   - Same workspace + notify: always allowed
//   - Privilege escalation (targetPerm > ChainMinPerm) or system-triggered handoff: always requires human approval
//   - Same/lower watermark (targetPerm <= ChainMinPerm): green-light for same-group peers,
//     space lead (platform admin) downward delegation, or human-configured whitelist edges.
func (o *Orchestrator) evaluateA2AHandoffPolicyLocked(
	callerScope, callerThreadID, callerAgentID string,
	callerAgent *AgentRecord,
	turn *activeTurnState,
	targetThread *ThreadRecord,
	mode protocol.RelayMode,
) a2aHandoffPolicyDecision {
	callerPerm := normalizeAgentPerm(callerAgent.PermissionMode)
	chainMin := normalizePermOrEmpty(turn.ChainMinPerm)
	if chainMin == "" {
		chainMin = callerPerm
	} else {
		chainMin = minPerm(chainMin, callerPerm)
	}
	targetPerm := o.computeTargetPermLocked(targetThread)
	isEscalation := permRank(targetPerm) > permRank(chainMin)
	fromSystem := turn.TriggerMode == TriggerModeSystem
	senderReadonly := chainMin == protocol.PermissionReadOnly || callerPerm == protocol.PermissionReadOnly

	dec := a2aHandoffPolicyDecision{
		ChainMinPerm:   chainMin,
		TargetPerm:     targetPerm,
		IsEscalation:   isEscalation,
		SenderReadonly: senderReadonly,
		FromSystem:     fromSystem,
		CanTrustTarget: !senderReadonly && !fromSystem && !isEscalation,
	}
	if mode != protocol.RelayModeHandoff {
		return dec
	}
	if isEscalation || fromSystem {
		dec.NeedApproval = true
		return dec
	}

	isTrusted := containsString(callerAgent.TrustedRelayTargets, targetThread.ID)
	isWhitelisted := false
	if o.store != nil {
		isWhitelisted, _ = o.store.IsOrgRelayWhitelisted(callerScope, callerThreadID, targetThread.ID)
	}
	sameGroup := o.areSameGroupPeersLocked(callerThreadID, callerAgentID, callerScope, targetThread)
	isSpaceLeadDownward := callerAgent.IsPlatformAdmin

	if sameGroup || isSpaceLeadDownward || isTrusted || isWhitelisted {
		dec.NeedApproval = false
		return dec
	}
	dec.NeedApproval = true
	return dec
}

// SetOrgRelayWhitelist adds or removes a human-approved same-workspace relay edge.
// Strictly reachable from authenticated human WS handlers; never exposed to MCP or AI tools.
func (o *Orchestrator) SetOrgRelayWhitelist(workspaceID, sourceThreadID, targetThreadID string, allow bool) error {
	if o.store == nil {
		return fmt.Errorf("store unavailable")
	}
	srcID := strings.TrimSpace(sourceThreadID)
	dstID := strings.TrimSpace(targetThreadID)
	if srcID == "" || dstID == "" || srcID == dstID {
		return fmt.Errorf("distinct sourceThreadId and targetThreadId are required")
	}

	o.mu.Lock()
	srcTh, okSrc := o.threads[srcID]
	dstTh, okDst := o.threads[dstID]
	if !okSrc || srcTh == nil || !okDst || dstTh == nil {
		o.mu.Unlock()
		return fmt.Errorf("source or target thread not found")
	}
	srcScope := o.resolveThreadWorkspaceScopeLocked(srcTh)
	dstScope := o.resolveThreadWorkspaceScopeLocked(dstTh)
	o.mu.Unlock()

	if srcScope != dstScope {
		return fmt.Errorf("cross-workspace relay whitelist is prohibited")
	}
	if strings.TrimSpace(workspaceID) != "" && storage.NormalizeWorkspaceScope(workspaceID) != srcScope {
		return fmt.Errorf("workspaceId does not match threads' workspace scope")
	}
	if err := o.store.SetOrgRelayWhitelist(srcScope, srcID, dstID, allow); err != nil {
		return err
	}
	rules, _ := o.store.ListOrgRelayWhitelist(srcScope)
	o.sendEnv("org.whitelist.updated", "", "", map[string]any{
		"workspaceId": srcScope,
		"rules":       rules,
	})
	return nil
}

// ListOrgRelayWhitelist returns all human-configured relay whitelist rules for workspaceID.
func (o *Orchestrator) ListOrgRelayWhitelist(workspaceID string) ([]storage.OrgRelayWhitelistRow, error) {
	if o.store == nil {
		return []storage.OrgRelayWhitelistRow{}, nil
	}
	return o.store.ListOrgRelayWhitelist(storage.NormalizeWorkspaceScope(workspaceID))
}
