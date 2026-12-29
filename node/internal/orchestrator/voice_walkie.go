package orchestrator

import (
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// parseVoiceOriginFlag extracts the optional voiceOrigin boolean from an inbound WS body.
func parseVoiceOriginFlag(body map[string]any) bool {
	if body == nil {
		return false
	}
	v, _ := body["voiceOrigin"].(bool)
	return v
}

// hasVoiceSafetyPrefix reports whether text already carries a voice security guard header
// (for example, forwarded from the WeChat voice channel bridge).
func hasVoiceSafetyPrefix(text string) bool {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return false
	}
	return strings.HasPrefix(trimmed, strings.TrimSpace(protocol.VoiceSafetyGuardPrefix)) ||
		strings.HasPrefix(trimmed, strings.TrimSpace(protocol.VoiceWalkieSafetyNote))
}

// batchHasVoiceOrigin returns true if any message in a coalesced user turn batch
// originated from voice input.
func batchHasVoiceOrigin(batch []QueuedMessage) bool {
	for _, item := range batch {
		if item.VoiceOrigin || hasVoiceSafetyPrefix(item.Text) {
			return true
		}
	}
	return false
}

// EffectiveVoicePermission enforces the server-side Voice Security Red Line:
// voice-originated turns MUST NEVER run with PermissionAuto.
// - PermissionAuto (or empty default) -> downgraded to PermissionAsk
// - PermissionAsk -> preserved as PermissionAsk
// - PermissionReadOnly -> preserved as PermissionReadOnly (never escalated)
// - Unknown values -> fail closed to PermissionReadOnly
func EffectiveVoicePermission(agentPerm protocol.PermissionMode, voiceOrigin bool) protocol.PermissionMode {
	norm := normalizeAgentPerm(agentPerm)
	if !voiceOrigin {
		return norm
	}
	switch norm {
	case protocol.PermissionReadOnly:
		return protocol.PermissionReadOnly
	case protocol.PermissionAsk, protocol.PermissionAuto:
		return protocol.PermissionAsk
	default:
		return protocol.PermissionReadOnly
	}
}

// resolveTurnPermissionOverride determines the session-level permission override and effective
// agent permission for a turn. Voice-originated turns always return a non-empty permOverride
// (PermissionAsk or PermissionReadOnly) so getOrOpenSession never reuses a cached PermissionAuto session.
func resolveTurnPermissionOverride(agentPerm protocol.PermissionMode, meta a2aTurnMeta) (protocol.PermissionMode, protocol.PermissionMode) {
	if meta.ReadOnlyOverride {
		return protocol.PermissionReadOnly, protocol.PermissionReadOnly
	}
	if meta.VoiceOrigin || meta.MemberOrigin {
		eff := EffectiveVoicePermission(agentPerm, true)
		return eff, eff
	}
	return "", agentPerm
}

// applyVoiceTurnPromptGuard injects protocol.VoiceWalkieSafetyNote at the top of the prompt
// for voice-originated turns (idempotently).
func applyVoiceTurnPromptGuard(prompt string, meta a2aTurnMeta) string {
	if !meta.VoiceOrigin {
		return prompt
	}
	note := strings.TrimSpace(protocol.VoiceWalkieSafetyNote)
	if strings.Contains(prompt, note) {
		return prompt
	}
	if strings.TrimSpace(prompt) == "" {
		return note
	}
	return note + "\n\n" + prompt
}

// withVoiceOrigin returns a copy of meta with VoiceOrigin set when any variadic flag is true.
func withVoiceOrigin(meta a2aTurnMeta, flags ...bool) a2aTurnMeta {
	for _, f := range flags {
		if f {
			meta.VoiceOrigin = true
			break
		}
	}
	return meta
}
