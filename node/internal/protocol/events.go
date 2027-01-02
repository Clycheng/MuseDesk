package protocol

// Shared envelope and agent.event kind/error-code constants referenced by both
// Orchestrator (producer) and Channel Bridge (consumer) to prevent string drift.
const (
	EnvelopeTypeAgentEvent          = "agent.event"
	EnvelopeTypeRuntimeStateUpdated = "runtime.state.updated"

	EventKindError          = "error"
	EventKindMessageDelta   = "message.delta"
	EventKindTextDelta      = "text.delta"
	EventKindTurnCompleted  = "turn.completed"
	EventKindPermissionReq  = "permission.requested"
	EventKindPermissionRes  = "permission.resolved"
	EventKindAttachmentAdd  = "attachment.added"
	EventKindAttachmentsAdd = "attachments.added"
	EventKindGroupConcluded = "group.concluded"

	CodeRuntimeStalled     = "runtime_stalled"
	CodeRelayLimitReached  = "relay_limit_reached"
	CodeRuntimeSafetyValve = "runtime_safety_valve"
	CodeSafetyValve        = "safety_valve"
	CodeAwaitingApproval   = "awaiting_approval"
	CodeGroupCompleted     = "completed"
	CodeGroupConcluded     = "group_concluded"
)

// IsAutoPauseEventCode reports whether an agent.event error code represents an
// automatic pause / stall / relay checkpoint that should proactively notify IM channels.
func IsAutoPauseEventCode(code string) bool {
	switch code {
	case CodeRuntimeStalled, CodeRelayLimitReached, CodeRuntimeSafetyValve, CodeSafetyValve,
		CodeAutopilotBudgetExhausted, CodeAutopilotWaveLimit, CodeAutopilotResourceGuard:
		return true
	default:
		return false
	}
}
