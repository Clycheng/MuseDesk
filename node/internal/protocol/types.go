package protocol

import (
	"encoding/json"
	"strings"
)

// ProtocolVersion is the current wire envelope version.
const ProtocolVersion = 1

type EngineID string

const (
	EngineClaude      EngineID = "claude"
	EngineCodex       EngineID = "codex"
	EngineAntigravity EngineID = "antigravity"
)

type PermissionMode string

const (
	PermissionAsk      PermissionMode = "ask"
	PermissionReadOnly PermissionMode = "readonly"
	PermissionAuto     PermissionMode = "auto"
)

// SkillRef references a skill from one of the three isolated skill tiers.
type SkillRef struct {
	ID      string `json:"id"`
	Source  string `json:"source"` // "official" | "agent" | "private"
	Version string `json:"version,omitempty"`
}

// AgentProfile holds an agent's structured capability card shared across Web, Node storage, and prompt context.
type AgentProfile struct {
	Summary        string     `json:"summary,omitempty"`
	Instructions   string     `json:"instructions,omitempty"`
	Strengths      []string   `json:"strengths,omitempty"`
	ExamplePrompts []string   `json:"examplePrompts,omitempty"`
	BoundSkills    []string   `json:"boundSkills,omitempty"`
	SkillRefs      []SkillRef `json:"skillRefs,omitempty"`
	PresetID       string     `json:"presetId,omitempty"`
	Grad           *int       `json:"grad,omitempty"`
}

// RelayMode distinguishes lightweight sync notices from formal task handoffs.
type RelayMode string

const (
	RelayModeNotify  RelayMode = "notify"
	RelayModeHandoff RelayMode = "handoff"
)

// RelayMeta captures immutable provenance attached to cross-thread relayed messages.
type RelayMeta struct {
	FromAgentID   string    `json:"fromAgentId"`
	FromAgentName string    `json:"fromAgentName"`
	FromThreadID  string    `json:"fromThreadId"`
	Mode          RelayMode `json:"mode"`
	HopCount      int       `json:"hopCount"`
	CorrelationID string    `json:"correlationId"`
	ArtifactPaths []string  `json:"artifactPaths,omitempty"`
}

// RelayReceipt is persisted on the sender's message to render jumpable delivery cards.
type RelayReceipt struct {
	ID             string    `json:"id"`
	TargetThreadID string    `json:"targetThreadId"`
	TargetName     string    `json:"targetName"`
	TargetType     string    `json:"targetType"` // "dm" | "group"
	Mode           RelayMode `json:"mode"`
	HopCount       int       `json:"hopCount"`
	CorrelationID  string    `json:"correlationId"`
	Summary        string    `json:"summary"`
	ArtifactCount  int       `json:"artifactCount,omitempty"`
	MentionNames   []string  `json:"mentionNames,omitempty"`
	CreatedAt      int64     `json:"createdAt"`
}

// RelayApprovalPreview carries structured context for handoff permission prompts.
type RelayApprovalPreview struct {
	TargetThreadID      string         `json:"targetThreadId"`
	TargetName          string         `json:"targetName"`
	TargetType          string         `json:"targetType"` // "dm" | "group"
	CrossWorkspace      bool           `json:"crossWorkspace,omitempty"`
	TargetWorkspaceName string         `json:"targetWorkspaceName,omitempty"`
	Summary             string         `json:"summary"`
	FullContent         string         `json:"fullContent,omitempty"`
	ArtifactCount       int            `json:"artifactCount,omitempty"`
	SenderReadonly      bool           `json:"senderReadonly,omitempty"`
	ChainMinPerm        PermissionMode `json:"chainMinPerm,omitempty"`
	TargetPerm          PermissionMode `json:"targetPerm,omitempty"`
	IsEscalation        bool           `json:"isEscalation,omitempty"`
}

// AdminPlanAgentPreview describes a single employee to be created inside an L2 platform admin plan card.
type AdminPlanAgentPreview struct {
	Name               string         `json:"name"`
	Role               string         `json:"role"`
	Engine             EngineID       `json:"engine,omitempty"`
	EngineDisplayName  string         `json:"engineDisplayName,omitempty"`
	PermissionMode     PermissionMode `json:"permissionMode,omitempty"`
	WorkspaceName      string         `json:"workspaceName"`
	IsGeneralWorkspace bool           `json:"isGeneralWorkspace,omitempty"`
	SkillNames         []string       `json:"skillNames,omitempty"`
	Summary            string         `json:"summary,omitempty"`
	Grad               *int           `json:"grad,omitempty"`
}

// AdminPlanGroupMemberPreview describes a member chip inside an L2 plan group preview.
type AdminPlanGroupMemberPreview struct {
	Name   string `json:"name"`
	IsNew  bool   `json:"isNew,omitempty"`
	IsLead bool   `json:"isLead,omitempty"`
}

// AdminPlanStepPreview describes a workflow step inside an L2 automated group preview.
type AdminPlanStepPreview struct {
	Title        string `json:"title"`
	AgentName    string `json:"agentName"`
	IsNewAgent   bool   `json:"isNewAgent,omitempty"`
	IsReviewStep bool   `json:"isReviewStep,omitempty"`
}

// AdminPlanGroupPreview describes a single group to be created inside an L2 platform admin plan card.
type AdminPlanGroupPreview struct {
	Name               string                        `json:"name"`
	WorkspaceName      string                        `json:"workspaceName,omitempty"`
	IsGeneralWorkspace bool                          `json:"isGeneralWorkspace,omitempty"`
	HasWorkflow        bool                          `json:"hasWorkflow"`
	GateMode           WorkflowGateMode              `json:"gateMode,omitempty"`
	Goal               string                        `json:"goal,omitempty"`
	Members            []AdminPlanGroupMemberPreview `json:"members"`
	Steps              []AdminPlanStepPreview        `json:"steps,omitempty"`
}

// AdminUpdateAgentSpec specifies mutable identity fields for an existing employee in an admin plan.
type AdminUpdateAgentSpec struct {
	AgentID string `json:"agentId"`
	Name    string `json:"name,omitempty"`
	Role    string `json:"role,omitempty"`
	Grad    *int   `json:"grad,omitempty"`
}

// AdminPlanUpdateAgentPreview describes a single employee metadata update inside an approval card.
type AdminPlanUpdateAgentPreview struct {
	AgentID       string `json:"agentId"`
	CurrentName   string `json:"currentName"`
	NewName       string `json:"newName,omitempty"`
	CurrentRole   string `json:"currentRole,omitempty"`
	NewRole       string `json:"newRole,omitempty"`
	CurrentGrad   *int   `json:"currentGrad,omitempty"`
	NewGrad       *int   `json:"newGrad,omitempty"`
	WorkspaceID   string `json:"workspaceId,omitempty"`
	WorkspaceName string `json:"workspaceName,omitempty"`
}

// AdminUpdatedAgentRef identifies an employee updated by a platform secretary plan.
type AdminUpdatedAgentRef struct {
	AgentID  string `json:"agentId"`
	ThreadID string `json:"threadId"`
	OldName  string `json:"oldName,omitempty"`
	Name     string `json:"name"`
	OldRole  string `json:"oldRole,omitempty"`
	Role     string `json:"role"`
	OldGrad  *int   `json:"oldGrad,omitempty"`
	Grad     *int   `json:"grad,omitempty"`
}

// AdminPlanPreview carries human-readable batch creation details for L2 approval cards.
type AdminPlanPreview struct {
	Summary      string                        `json:"summary"`
	CreateAgents []AdminPlanAgentPreview       `json:"createAgents,omitempty"`
	UpdateAgents []AdminPlanUpdateAgentPreview `json:"updateAgents,omitempty"`
	CreateGroups []AdminPlanGroupPreview       `json:"createGroups,omitempty"`
}

// AdminCreatedAgentRef identifies an employee created by a platform secretary plan.
type AdminCreatedAgentRef struct {
	ClientRef string `json:"clientRef,omitempty"`
	AgentID   string `json:"agentId"`
	ThreadID  string `json:"threadId"`
	Name      string `json:"name"`
	Role      string `json:"role"`
	Grad      *int   `json:"grad,omitempty"`
}

// AdminCreatedGroupRef identifies a group created by a platform secretary plan.
type AdminCreatedGroupRef struct {
	ThreadID    string `json:"threadId"`
	Name        string `json:"name"`
	HasWorkflow bool   `json:"hasWorkflow"`
	MemberCount int    `json:"memberCount"`
}

// AdminReceipt is persisted on the platform secretary's message to render jumpable creation receipts.
type AdminReceipt struct {
	ID            string                 `json:"id"`
	AuditID       string                 `json:"auditId"`
	RequestID     string                 `json:"requestId,omitempty"`
	Summary       string                 `json:"summary"`
	Status        string                 `json:"status"` // "applied" | "partial_failed"
	ErrorMessage  string                 `json:"errorMessage,omitempty"`
	CreatedAgents []AdminCreatedAgentRef `json:"createdAgents,omitempty"`
	UpdatedAgents []AdminUpdatedAgentRef `json:"updatedAgents,omitempty"`
	CreatedGroups []AdminCreatedGroupRef `json:"createdGroups,omitempty"`
	CreatedAt     int64                  `json:"createdAt"`
}

// Envelope wraps every message exchanged between Web, Cloud Relay, and musedesk-node.
type Envelope struct {
	V              int            `json:"v"`
	ID             string         `json:"id"`
	Seq            uint64         `json:"seq,omitempty"`
	Type           string         `json:"type"`
	HostID         string         `json:"hostId,omitempty"`
	ThreadID       string         `json:"threadId,omitempty"`
	AgentID        string         `json:"agentId,omitempty"`
	TargetClientID string         `json:"targetClientId,omitempty"`
	WorkspaceKey   string         `json:"workspaceKey,omitempty"`
	TenantID       string         `json:"tenantId,omitempty"`
	TS             int64          `json:"ts"`
	Body           map[string]any `json:"body"`
}

type QuotaBucket struct {
	Window      string  `json:"window"`
	Label       string  `json:"label,omitempty"`
	UsedPercent float64 `json:"usedPercent"`
	ResetsAt    *string `json:"resetsAt,omitempty"`
	Estimated   bool    `json:"estimated,omitempty"`
}

type EngineQuota struct {
	Engine        EngineID      `json:"engine"`
	LoggedIn      bool          `json:"loggedIn"`
	AccountLabel  *string       `json:"accountLabel,omitempty"`
	PlanLabel     *string       `json:"planLabel,omitempty"`
	TodayMessages int           `json:"todayMessages"`
	Buckets       []QuotaBucket `json:"buckets"`
}

type EngineKind string

const (
	EngineKindBuiltinCLI   EngineKind = "builtin_cli"
	EngineKindAPIOpenAI    EngineKind = "api_openai"
	EngineKindAPIAnthropic EngineKind = "api_anthropic"
	EngineKindPluginCLI    EngineKind = "plugin_cli"
	EngineKindClaudeCompat EngineKind = "claude_compat"
)

type EngineCapabilities struct {
	SupportsQuota    bool `json:"supportsQuota,omitempty"`
	SupportsTools    bool `json:"supportsTools,omitempty"`
	SupportsThinking bool `json:"supportsThinking,omitempty"`
	SupportsVision   bool `json:"supportsVision,omitempty"`
}

type EngineStatus struct {
	Engine          EngineID            `json:"engine"`
	Installed       bool                `json:"installed"`
	Version         *string             `json:"version,omitempty"`
	BinPath         *string             `json:"binPath,omitempty"`
	LoggedIn        bool                `json:"loggedIn"`
	AccountLabel    *string             `json:"accountLabel,omitempty"`
	DisplayName     string              `json:"displayName,omitempty"`
	Kind            EngineKind          `json:"kind,omitempty"`
	Provider        string              `json:"provider,omitempty"`
	Model           string              `json:"model,omitempty"`
	AvailableModels []string            `json:"availableModels,omitempty"`
	Command         string              `json:"command,omitempty"`
	AccentColor     string              `json:"accentColor,omitempty"`
	ContextWindow   int                 `json:"contextWindow,omitempty"`
	Enabled         *bool               `json:"enabled,omitempty"`
	Capabilities    *EngineCapabilities `json:"capabilities,omitempty"`
	Source          string              `json:"source,omitempty"`
}

// Attachment describes a file or image attached to a chat message.
type Attachment struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	MimeType   string `json:"mimeType"`
	Path       string `json:"path,omitempty"`
	Size       int64  `json:"size,omitempty"`
	PreviewURL string `json:"previewUrl,omitempty"`
}

// MemoryCitation records a historical session, shared doc, or global skill consulted on demand.
type MemoryCitation struct {
	Kind    string `json:"kind"` // "session" | "doc" | "skill"
	ID      string `json:"id"`
	Title   string `json:"title"`
	Engine  string `json:"engine,omitempty"`
	Summary string `json:"summary,omitempty"`
}

// AgentEvent is the normalized structured stream emitted by every EngineDriver.
type AgentEvent struct {
	Kind             string                `json:"kind"`
	TurnID           string                `json:"turnId,omitempty"`
	Engine           EngineID              `json:"engine,omitempty"`
	Status           string                `json:"status,omitempty"`
	Delta            string                `json:"delta,omitempty"`
	CallID           string                `json:"callId,omitempty"`
	Name             string                `json:"name,omitempty"`
	Summary          string                `json:"summary,omitempty"`
	OK               *bool                 `json:"ok,omitempty"`
	RequestID        string                `json:"requestId,omitempty"`
	Action           string                `json:"action,omitempty"`
	PermissionKind   string                `json:"permissionKind,omitempty"`
	Command          *string               `json:"command,omitempty"`
	RiskLevel        string                `json:"riskLevel,omitempty"`
	RelayPreview     *RelayApprovalPreview `json:"relayPreview,omitempty"`
	RelayReceipt     *RelayReceipt         `json:"relayReceipt,omitempty"`
	RelayMeta        *RelayMeta            `json:"relayMeta,omitempty"`
	AdminPlanPreview *AdminPlanPreview     `json:"adminPlanPreview,omitempty"`
	AdminReceipt     *AdminReceipt         `json:"adminReceipt,omitempty"`
	Decision         string                `json:"decision,omitempty"`
	ChangedFiles     *int                  `json:"changedFiles,omitempty"`
	Quota            *EngineQuota          `json:"quota,omitempty"`
	Attachments      []Attachment          `json:"attachments,omitempty"`
	Citations        []MemoryCitation      `json:"citations,omitempty"`
	InputTokens      int                   `json:"inputTokens,omitempty"`
	OutputTokens     int                   `json:"outputTokens,omitempty"`
	ContextTokens    int                   `json:"contextTokens,omitempty"`
	ContextWindow    int                   `json:"contextWindow,omitempty"`
	Compacted        bool                  `json:"compacted,omitempty"`
	Code             string                `json:"code,omitempty"`
	Message          string                `json:"message,omitempty"`
}

// ContextHealth reports real-time working-memory context window occupancy and handoff state.
type ContextHealth struct {
	ThreadID          string   `json:"threadId"`
	AgentID           string   `json:"agentId,omitempty"`
	Engine            EngineID `json:"engine,omitempty"`
	ContextTokens     int      `json:"contextTokens"`
	ContextWindow     int      `json:"contextWindow"`
	UsedPercent       float64  `json:"usedPercent"`
	Estimated         bool     `json:"estimated"`
	EpochNum          int      `json:"epochNum"`
	AutoHandoff       bool     `json:"autoHandoff"`
	SoftThreshold     int      `json:"softThreshold"`
	HardThreshold     int      `json:"hardThreshold"`
	LockedCount       int      `json:"lockedCount"`
	TotalMemoryCount  int      `json:"totalMemoryCount"`
	CompactionRescues int      `json:"compactionRescues"`
	UpdatedAt         int64    `json:"updatedAt"`
}

const (
	DefaultGroupRelayTurns         = 8
	DeepDiscussGroupRelayTurns     = 15
	ExtendedDiscussGroupRelayTurns = 30
	UnlimitedGroupRelayTurns       = -1
	DefaultRelayContinueBonus      = 10
	RelayCheckpointPaused          = "paused"
)

// RelayPendingStep stores a single queued teammate handoff suspended at a relay checkpoint.
type RelayPendingStep struct {
	AgentID      string         `json:"agentId"`
	Prompt       string         `json:"prompt"`
	Hop          int            `json:"hop,omitempty"`
	ChainMinPerm PermissionMode `json:"chainMinPerm,omitempty"`
}

// RelaySummaryItem stores a compact zero-LLM progress excerpt from a member's latest turn.
type RelaySummaryItem struct {
	AgentID   string `json:"agentId"`
	AgentName string `json:"agentName"`
	Excerpt   string `json:"excerpt"`
}

// RelayCheckpoint captures a resumable free-group relay brake checkpoint.
// PendingQueue is persisted in SQLite and kept in memory on the local node,
// while PublicView() strips PendingQueue when broadcasting over WS to web clients.
type RelayCheckpoint struct {
	Status            string             `json:"status"`
	RoundLimit        int                `json:"roundLimit"`
	ExecutedTurns     int                `json:"executedTurns"`
	NextContinueBonus int                `json:"nextContinueBonus"`
	PendingQueue      []RelayPendingStep `json:"pendingQueue,omitempty"`
	PendingAgentNames []string           `json:"pendingAgentNames,omitempty"`
	SummaryItems      []RelaySummaryItem `json:"summaryItems,omitempty"`
	PausedAt          int64              `json:"pausedAt"`
}

// CloneRelayCheckpoint returns a deep copy of RelayCheckpoint (or nil if src is nil).
func CloneRelayCheckpoint(src *RelayCheckpoint) *RelayCheckpoint {
	if src == nil {
		return nil
	}
	cp := *src
	if len(src.PendingQueue) > 0 {
		cp.PendingQueue = make([]RelayPendingStep, len(src.PendingQueue))
		copy(cp.PendingQueue, src.PendingQueue)
	} else {
		cp.PendingQueue = nil
	}
	if len(src.PendingAgentNames) > 0 {
		cp.PendingAgentNames = make([]string, len(src.PendingAgentNames))
		copy(cp.PendingAgentNames, src.PendingAgentNames)
	} else {
		cp.PendingAgentNames = nil
	}
	if len(src.SummaryItems) > 0 {
		cp.SummaryItems = make([]RelaySummaryItem, len(src.SummaryItems))
		copy(cp.SummaryItems, src.SummaryItems)
	} else {
		cp.SummaryItems = nil
	}
	return &cp
}

// PublicView returns a deep copy with PendingQueue stripped for compact WS broadcast.
func (c *RelayCheckpoint) PublicView() *RelayCheckpoint {
	if c == nil {
		return nil
	}
	cp := CloneRelayCheckpoint(c)
	cp.PendingQueue = nil
	return cp
}

// MarshalRelayCheckpoint serializes a RelayCheckpoint to JSON for SQLite storage.
func MarshalRelayCheckpoint(c *RelayCheckpoint) string {
	if c == nil {
		return ""
	}
	b, err := json.Marshal(c)
	if err != nil {
		return ""
	}
	return string(b)
}

// UnmarshalRelayCheckpoint deserializes a RelayCheckpoint from SQLite JSON.
func UnmarshalRelayCheckpoint(raw string) *RelayCheckpoint {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	var cp RelayCheckpoint
	if err := json.Unmarshal([]byte(raw), &cp); err != nil {
		return nil
	}
	if cp.Status == "" {
		return nil
	}
	if cp.NextContinueBonus <= 0 {
		cp.NextContinueBonus = DefaultRelayContinueBonus
	}
	return &cp
}
