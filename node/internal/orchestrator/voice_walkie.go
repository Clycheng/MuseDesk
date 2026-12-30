package orchestrator

import (
	"os"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// voiceForceAskEnabled reports whether strict legacy voice ask-mode downgrade is explicitly enabled
// via MUSEDESK_VOICE_FORCE_ASK=1|true. Default is false so Owner voice turns follow the agent's
// configured PermissionMode without popping approval cards on read-only or normal tools.
func voiceForceAskEnabled() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("MUSEDESK_VOICE_FORCE_ASK")))
	return v == "1" || v == "true" || v == "yes" || v == "on"
}

// parseVoiceOriginFlag extracts the optional voiceOrigin boolean from an inbound WS body.
func parseVoiceOriginFlag(body map[string]any) bool {
	if body == nil {
		return false
	}
	v, _ := body["voiceOrigin"].(bool)
	return v
}

// hasVoiceSafetyPrefix reports whether text already carries a voice security guard header
// (for example, forwarded from a legacy voice bridge).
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

// EffectiveMemberPermission enforces the server-side Member Security Red Line:
// invited member turns MUST NEVER run with PermissionAuto.
func EffectiveMemberPermission(agentPerm protocol.PermissionMode) protocol.PermissionMode {
	switch normalizeAgentPerm(agentPerm) {
	case protocol.PermissionReadOnly:
		return protocol.PermissionReadOnly
	case protocol.PermissionAsk, protocol.PermissionAuto:
		return protocol.PermissionAsk
	default:
		return protocol.PermissionReadOnly
	}
}

// EffectiveVoicePermission computes the effective permission for an Owner voice-originated turn.
// By default it respects the agent's configured PermissionMode (never escalating ReadOnly/Ask,
// and keeping Auto so read-only/normal tools do not spam approval cards). When
// MUSEDESK_VOICE_FORCE_ASK=1 is set, PermissionAuto is strictly downgraded to PermissionAsk.
func EffectiveVoicePermission(agentPerm protocol.PermissionMode, voiceOrigin bool) protocol.PermissionMode {
	norm := normalizeAgentPerm(agentPerm)
	if !voiceOrigin || !voiceForceAskEnabled() {
		return norm
	}
	return EffectiveMemberPermission(norm)
}

// resolveTurnPermissionOverride determines the session-level permission override and effective
// agent permission for a turn. Member turns always enforce EffectiveMemberPermission; Owner voice
// turns only force a PermissionAsk override when MUSEDESK_VOICE_FORCE_ASK=1 is explicitly enabled.
func resolveTurnPermissionOverride(agentPerm protocol.PermissionMode, meta a2aTurnMeta) (protocol.PermissionMode, protocol.PermissionMode) {
	if meta.ReadOnlyOverride {
		return protocol.PermissionReadOnly, protocol.PermissionReadOnly
	}
	if meta.MemberOrigin {
		eff := EffectiveMemberPermission(agentPerm)
		return eff, eff
	}
	if meta.VoiceOrigin && voiceForceAskEnabled() {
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
