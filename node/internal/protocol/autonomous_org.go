package protocol

// EvalParticipant describes a dynamically selected reviewer lane in an eval run.
type EvalParticipant struct {
	ParticipantID string `json:"participantId"`
	AgentID       string `json:"agentId,omitempty"`
	RoleName      string `json:"roleName"`
	Lens          string `json:"lens"`
	IsTemporary   bool   `json:"isTemporary,omitempty"`
}

// EvalOpinion is an immutable per-lane review opinion persisted directly to SQLite.
type EvalOpinion struct {
	ID            string `json:"id"`
	EvalRunID     string `json:"evalRunId"`
	WorkspaceID   string `json:"workspaceId"`
	Round         int    `json:"round"`
	ParticipantID string `json:"participantId"`
	RoleName      string `json:"roleName"`
	Lens          string `json:"lens"`
	Stance        string `json:"stance"` // "approve" | "conditional" | "reject" | "timeout"
	Content       string `json:"content"`
	CreatedAt     int64  `json:"createdAt"`
}

// EvalRun represents a workspace-scoped parallel blind evaluation run.
type EvalRun struct {
	ID           string            `json:"id"`
	WorkspaceID  string            `json:"workspaceId"`
	ThreadID     string            `json:"threadId,omitempty"`
	Topic        string            `json:"topic"`
	Status       string            `json:"status"` // "running" | "completed" | "timed_out" | "failed"
	RoundCount   int               `json:"roundCount"`
	Participants []EvalParticipant `json:"participants"`
	Opinions     []EvalOpinion     `json:"opinions,omitempty"`
	Summary      string            `json:"summary"`
	CreatedAt    int64             `json:"createdAt"`
	UpdatedAt    int64             `json:"updatedAt"`
}

// DraftPlan represents an immutable async approval card for team/group creation and auto-kickoff.
type DraftPlan struct {
	ID                string `json:"id"`
	WorkspaceID       string `json:"workspaceId"`
	SourceThreadID    string `json:"sourceThreadId,omitempty"`
	EvalRunID         string `json:"evalRunId,omitempty"`
	Title             string `json:"title"`
	PayloadJSON       string `json:"payloadJson"`
	PayloadHash       string `json:"payloadHash"`
	KickoffPrompt     string `json:"kickoffPrompt,omitempty"`
	Status            string `json:"status"` // "pending" | "approved" | "rejected" | "expired"
	OwnerNote         string `json:"ownerNote,omitempty"`
	KickoffDispatched bool   `json:"kickoffDispatched"`
	CreatedGroupID    string `json:"createdGroupId,omitempty"`
	CreatedAt         int64  `json:"createdAt"`
	DecidedAt         int64  `json:"decidedAt,omitempty"`
}

// TaskRun represents a unified workspace-scoped tracked task linked to a group or workflow.
type TaskRun struct {
	ID           string `json:"id"`
	WorkspaceID  string `json:"workspaceId"`
	ThreadID     string `json:"threadId"`
	Title        string `json:"title"`
	Stage        string `json:"stage"`
	OwnerAgentID string `json:"ownerAgentId,omitempty"`
	Status       string `json:"status"` // "queued" | "running" | "review" | "blocked" | "done" | "cancelled"
	QABounces    int    `json:"qaBounces"`
	MaxBounces   int    `json:"maxBounces"`
	ArtifactPath string `json:"artifactPath,omitempty"`
	AnchorMsgID  string `json:"anchorMsgId,omitempty"`
	Summary      string `json:"summary,omitempty"`
	UpdatedAt    int64  `json:"updatedAt"`
	CreatedAt    int64  `json:"createdAt"`
}

// OrgRelayWhitelistRule represents a human-approved cross-thread relay edge within a workspace.
type OrgRelayWhitelistRule struct {
	WorkspaceID    string `json:"workspaceId"`
	SourceThreadID string `json:"sourceThreadId"`
	TargetThreadID string `json:"targetThreadId"`
	CreatedAt      int64  `json:"createdAt"`
}

// FactPackSummary holds authoritative Go-computed workspace counters (never LLM-guessed).
type FactPackSummary struct {
	TotalTasks     int `json:"totalTasks"`
	QueuedTasks    int `json:"queuedTasks"`
	RunningTasks   int `json:"runningTasks"`
	ReviewTasks    int `json:"reviewTasks"`
	BlockedTasks   int `json:"blockedTasks"`
	DoneTasks      int `json:"doneTasks"`
	CancelledTasks int `json:"cancelledTasks"`
	TotalQABounces int `json:"totalQaBounces"`
	PendingDrafts  int `json:"pendingDrafts"`
	ApprovedDrafts int `json:"approvedDrafts"`
	TotalEvals     int `json:"totalEvals"`
	RunningEvals   int `json:"runningEvals"`
	RunningThreads int `json:"runningThreads"`
	StalledThreads int `json:"stalledThreads"`
}

// FactPackTaskItem is a read-only task fact anchored by a stable refId ("task:<id>").
type FactPackTaskItem struct {
	RefID        string `json:"refId"`
	ID           string `json:"id"`
	ThreadID     string `json:"threadId"`
	Title        string `json:"title"`
	Stage        string `json:"stage"`
	OwnerAgentID string `json:"ownerAgentId,omitempty"`
	Status       string `json:"status"`
	QABounces    int    `json:"qaBounces"`
	MaxBounces   int    `json:"maxBounces"`
	ArtifactPath string `json:"artifactPath,omitempty"`
	AnchorMsgID  string `json:"anchorMsgId,omitempty"`
	Summary      string `json:"summary,omitempty"`
	UpdatedAt    int64  `json:"updatedAt"`
}

// FactPackDraftItem is a read-only draft plan fact anchored by a stable refId ("draft:<id>").
type FactPackDraftItem struct {
	RefID             string `json:"refId"`
	ID                string `json:"id"`
	Title             string `json:"title"`
	Status            string `json:"status"`
	PayloadHash       string `json:"payloadHash"`
	KickoffDispatched bool   `json:"kickoffDispatched"`
	CreatedGroupID    string `json:"createdGroupId,omitempty"`
	CreatedAt         int64  `json:"createdAt"`
	DecidedAt         int64  `json:"decidedAt,omitempty"`
}

// FactPackEvalItem is a read-only eval run fact anchored by a stable refId ("eval:<id>").
type FactPackEvalItem struct {
	RefID      string `json:"refId"`
	ID         string `json:"id"`
	ThreadID   string `json:"threadId,omitempty"`
	Topic      string `json:"topic"`
	Status     string `json:"status"`
	RoundCount int    `json:"roundCount"`
	Summary    string `json:"summary,omitempty"`
	UpdatedAt  int64  `json:"updatedAt"`
}

// FactPackThreadRunItem is a read-only runtime state fact anchored by a stable refId ("thread_run:<threadId>").
type FactPackThreadRunItem struct {
	RefID           string `json:"refId"`
	ThreadID        string `json:"threadId"`
	RunMode         string `json:"runMode"`
	Status          string `json:"status"`
	ActiveAgentID   string `json:"activeAgentId,omitempty"`
	NoProgressTurns int    `json:"noProgressTurns"`
	PausedReason    string `json:"pausedReason,omitempty"`
	UpdatedAt       int64  `json:"updatedAt"`
}

// WorkspaceFactPack is the authoritative read-only workspace snapshot for dynamic briefs and dashboards.
type WorkspaceFactPack struct {
	WorkspaceID string                  `json:"workspaceId"`
	GeneratedAt int64                   `json:"generatedAt"`
	Summary     FactPackSummary         `json:"summary"`
	Tasks       []FactPackTaskItem      `json:"tasks"`
	Drafts      []FactPackDraftItem     `json:"drafts"`
	Evals       []FactPackEvalItem      `json:"evals"`
	ThreadRuns  []FactPackThreadRunItem `json:"threadRuns"`
}
