package protocol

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

// AgentProfile holds an agent's structured capability card shared across Web, Node storage, and prompt context.
type AgentProfile struct {
	Summary        string   `json:"summary,omitempty"`
	Strengths      []string `json:"strengths,omitempty"`
	ExamplePrompts []string `json:"examplePrompts,omitempty"`
	BoundSkills    []string `json:"boundSkills,omitempty"`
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
	TargetThreadID      string `json:"targetThreadId"`
	TargetName          string `json:"targetName"`
	TargetType          string `json:"targetType"` // "dm" | "group"
	CrossWorkspace      bool   `json:"crossWorkspace,omitempty"`
	TargetWorkspaceName string `json:"targetWorkspaceName,omitempty"`
	Summary             string `json:"summary"`
	FullContent         string `json:"fullContent,omitempty"`
	ArtifactCount       int    `json:"artifactCount,omitempty"`
	SenderReadonly      bool   `json:"senderReadonly,omitempty"`
}

// Envelope wraps every message exchanged between Web, Cloud Relay, and musedesk-node.
type Envelope struct {
	V        int            `json:"v"`
	ID       string         `json:"id"`
	Seq      uint64         `json:"seq,omitempty"`
	Type     string         `json:"type"`
	HostID   string         `json:"hostId,omitempty"`
	ThreadID string         `json:"threadId,omitempty"`
	AgentID  string         `json:"agentId,omitempty"`
	TS       int64          `json:"ts"`
	Body     map[string]any `json:"body"`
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
)

type EngineCapabilities struct {
	SupportsQuota    bool `json:"supportsQuota,omitempty"`
	SupportsTools    bool `json:"supportsTools,omitempty"`
	SupportsThinking bool `json:"supportsThinking,omitempty"`
	SupportsVision   bool `json:"supportsVision,omitempty"`
}

type EngineStatus struct {
	Engine        EngineID            `json:"engine"`
	Installed     bool                `json:"installed"`
	Version       *string             `json:"version,omitempty"`
	BinPath       *string             `json:"binPath,omitempty"`
	LoggedIn      bool                `json:"loggedIn"`
	AccountLabel  *string             `json:"accountLabel,omitempty"`
	DisplayName   string              `json:"displayName,omitempty"`
	Kind          EngineKind          `json:"kind,omitempty"`
	Provider      string              `json:"provider,omitempty"`
	Model         string              `json:"model,omitempty"`
	AccentColor   string              `json:"accentColor,omitempty"`
	ContextWindow int                 `json:"contextWindow,omitempty"`
	Enabled       *bool               `json:"enabled,omitempty"`
	Capabilities  *EngineCapabilities `json:"capabilities,omitempty"`
	Source        string              `json:"source,omitempty"`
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
	Kind         string           `json:"kind"`
	TurnID       string           `json:"turnId,omitempty"`
	Engine       EngineID         `json:"engine,omitempty"`
	Status       string           `json:"status,omitempty"`
	Delta        string           `json:"delta,omitempty"`
	CallID       string           `json:"callId,omitempty"`
	Name         string           `json:"name,omitempty"`
	Summary      string           `json:"summary,omitempty"`
	OK           *bool            `json:"ok,omitempty"`
	RequestID      string                `json:"requestId,omitempty"`
	Action         string                `json:"action,omitempty"`
	PermissionKind string                `json:"permissionKind,omitempty"`
	Command        *string               `json:"command,omitempty"`
	RiskLevel      string                `json:"riskLevel,omitempty"`
	RelayPreview   *RelayApprovalPreview `json:"relayPreview,omitempty"`
	RelayReceipt   *RelayReceipt         `json:"relayReceipt,omitempty"`
	RelayMeta      *RelayMeta            `json:"relayMeta,omitempty"`
	ChangedFiles *int             `json:"changedFiles,omitempty"`
	Quota        *EngineQuota     `json:"quota,omitempty"`
	Attachments  []Attachment     `json:"attachments,omitempty"`
	Citations    []MemoryCitation `json:"citations,omitempty"`
	InputTokens   int              `json:"inputTokens,omitempty"`
	OutputTokens  int              `json:"outputTokens,omitempty"`
	ContextTokens int              `json:"contextTokens,omitempty"`
	ContextWindow int              `json:"contextWindow,omitempty"`
	Compacted     bool             `json:"compacted,omitempty"`
	Code          string           `json:"code,omitempty"`
	Message       string           `json:"message,omitempty"`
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
