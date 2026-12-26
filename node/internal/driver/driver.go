package driver

import (
	"context"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// MCPServerConfig describes an MCP server injected into an engine session
// (such as the local MuseDesk Context MCP server).
type MCPServerConfig struct {
	Name    string            `json:"name"`
	Command string            `json:"command,omitempty"`
	Args    []string          `json:"args,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	URL     string            `json:"url,omitempty"`
}

// PromptAttachment carries a locally persisted file or image sent alongside a user prompt.
type PromptAttachment struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	MimeType   string `json:"mimeType"`
	Path       string `json:"path"`
	Size       int64  `json:"size,omitempty"`
	DataBase64 string `json:"-"`
}

// MemorySearchFunc queries local global sessions and shared docs for API tool-calling.
type MemorySearchFunc func(ctx context.Context, query string, limit int) (string, error)

// RelaySendRequest describes a cross-thread notification or formal task handoff.
type RelaySendRequest struct {
	TargetThreadID  string   `json:"targetThreadId"`
	Content         string   `json:"content"`
	Mode            string   `json:"mode,omitempty"`
	MentionAgentIDs []string `json:"mentionAgentIds,omitempty"`
	ArtifactPaths   []string `json:"artifactPaths,omitempty"`
}

// RelayListTargetsFunc lists reachable local threads for cross-thread collaboration.
type RelayListTargetsFunc func(ctx context.Context, query string, includeGroups bool) (string, error)

// RelaySendMessageFunc sends a cross-thread notification or handoff via Orchestrator guardrails.
type RelaySendMessageFunc func(ctx context.Context, req RelaySendRequest) (string, error)

// SessionOptions configures a new or resumed engine session on a host workspace.
type SessionOptions struct {
	WorkspacePath    string
	ResumeID         string
	BootstrapCtx     string
	SystemAppend     string
	SkillsDir        string
	AttachmentsDir   string
	ExtraDirs        []string
	MCPServers       []MCPServerConfig
	Permission       protocol.PermissionMode
	EnvOverrides     map[string]string
	IsolatedServer   bool
	MemorySearch     MemorySearchFunc
	RelayListTargets RelayListTargetsFunc
	RelaySendMessage RelaySendMessageFunc
}

// EngineSession represents one live engine conversation (backed by ACP, JSON-RPC, or stream-json).
type EngineSession interface {
	NativeID() string
	Alive() bool
	SendPrompt(ctx context.Context, text string, attachments ...PromptAttachment) error
	AnswerPermission(ctx context.Context, requestID string, allow bool) error
	Interrupt(ctx context.Context) error
	Events() <-chan protocol.AgentEvent
	Close() error
}

// EngineDriver abstracts Claude Code, Codex, and Antigravity behind one uniform contract.
type EngineDriver interface {
	ID() protocol.EngineID
	Detect(ctx context.Context) (protocol.EngineStatus, error)
	Quota(ctx context.Context) (*protocol.EngineQuota, error)
	OpenSession(ctx context.Context, opts SessionOptions) (EngineSession, error)
}

// ProfileQuotaProber optionally probes authentication and real-time quota for an
// isolated account profile (e.g. a second Claude Code or Codex login).
type ProfileQuotaProber interface {
	ProbeProfile(ctx context.Context, envOverrides map[string]string) (*protocol.EngineQuota, error)
}
