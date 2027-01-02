package orchestrator

import (
	"regexp"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	AutopilotMaxNoProgressTurns = 3
	AutopilotMaxHandoffStreak   = 6
	AutopilotLoopWindow         = 4
)

// RelayTurnProgressKind classifies a group relay turn into substantive work, valid handoff, or idle/loop.
type RelayTurnProgressKind string

const (
	ProgressSubstantive  RelayTurnProgressKind = "substantive_progress"
	ProgressValidHandoff RelayTurnProgressKind = "valid_handoff"
	ProgressIdleOrLoop   RelayTurnProgressKind = "idle_or_loop"
)

var (
	waveDoneSignalRe = regexp.MustCompile(`(?im)^\s*(?:\*{1,2}|__)?WAVE_DONE(?:\*{1,2}|__)?(?:\s*[:：].*)?$`)
	autopilotStageRe = regexp.MustCompile(`(?i)\[(?:SPEC_REVIEW|DEV_IN_PROGRESS|CODE_REVIEW|QA_TESTING|QA_PASSED|REVIEW:PASS|REVIEW:CHANGES_REQUESTED|QA:PASS|DONE)\]`)
)

// RelayProgressInput carries all deterministic signals needed to classify a relay turn.
type RelayProgressInput struct {
	AgentID                string
	ReplyText              string
	MadeSideEffectOrSignal bool
	NextMentionIDs         []string
	RecentSummaries        []protocol.RelaySummaryItem
}

// HasWaveDoneMarker detects an explicit standalone WAVE_DONE boundary marker outside code fences.
func HasWaveDoneMarker(replyText string) bool {
	cleaned := stripNonMentionMarkdown(replyText)
	return waveDoneSignalRe.MatchString(cleaned)
}

// HasAutopilotStageTransition reports whether replyText declares a concrete workflow/pipeline state transition.
func HasAutopilotStageTransition(replyText string) bool {
	if strings.TrimSpace(replyText) == "" {
		return false
	}
	if HasWaveDoneMarker(replyText) {
		return true
	}
	noFence := fencedCodeBlockRe.ReplaceAllString(replyText, "")
	if autopilotStageRe.MatchString(noFence) {
		return true
	}
	return hasStageTransitionMarker(replyText)
}

func normalizeLoopFingerprint(raw string) string {
	excerpt := buildRelayExcerpt(raw, 96)
	cleaned := strings.ToLower(strings.TrimSpace(excerpt))
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	return cleaned
}

func hasNonSelfMention(agentID string, nextIDs []string) bool {
	self := strings.TrimSpace(agentID)
	for _, mid := range nextIDs {
		if m := strings.TrimSpace(mid); m != "" && m != self {
			return true
		}
	}
	return false
}

// isRecentReplyDuplicateOrPingPong detects when the same agent repeats its recent excerpt
// or two agents bounce identical chatter back and forth within the recent window.
func isRecentReplyDuplicateOrPingPong(agentID, replyText string, recent []protocol.RelaySummaryItem) bool {
	fp := normalizeLoopFingerprint(replyText)
	if fp == "" || len(recent) == 0 {
		return false
	}
	start := len(recent) - AutopilotLoopWindow
	if start < 0 {
		start = 0
	}
	window := recent[start:]
	for _, item := range window {
		if item.AgentID == agentID && normalizeLoopFingerprint(item.Excerpt) == fp {
			return true
		}
	}
	if len(window) >= 3 {
		a, b, c := window[len(window)-3], window[len(window)-2], window[len(window)-1]
		if a.AgentID == agentID && c.AgentID == agentID && b.AgentID != agentID &&
			normalizeLoopFingerprint(a.Excerpt) == normalizeLoopFingerprint(c.Excerpt) {
			return true
		}
	}
	return false
}

// ClassifyRelayTurnProgress separates real substantive work and valid teammate handoffs from idle loops.
func ClassifyRelayTurnProgress(in RelayProgressInput) (RelayTurnProgressKind, string) {
	if in.MadeSideEffectOrSignal || HasAutopilotStageTransition(in.ReplyText) {
		return ProgressSubstantive, "substantive"
	}
	if hasNonSelfMention(in.AgentID, in.NextMentionIDs) {
		if isRecentReplyDuplicateOrPingPong(in.AgentID, in.ReplyText, in.RecentSummaries) {
			return ProgressIdleOrLoop, "duplicate_or_pingpong"
		}
		return ProgressValidHandoff, "valid_handoff"
	}
	return ProgressIdleOrLoop, "no_progress_no_handoff"
}
