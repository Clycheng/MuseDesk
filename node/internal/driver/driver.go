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

// SessionOptions configures a new or resumed engine session on a host workspace.
type SessionOptions struct {
	WorkspacePath string
	ResumeID      string
	BootstrapCtx  string
	SkillsDir     string
	MCPServers    []MCPServerConfig
	Permission    protocol.PermissionMode
}

// EngineSession represents one live engine conversation (backed by ACP, JSON-RPC, or stream-json).
type EngineSession interface {
	NativeID() string
	SendPrompt(ctx context.Context, text string) error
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
