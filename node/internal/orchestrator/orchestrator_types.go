package orchestrator

import (
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	// MaxGroupRelayHops defaults to 0 (unlimited): multi-agent group pipelines keep
	// relaying until no teammate is @-mentioned, <PROJECT_COMPLETED> is emitted, or
	// the user explicitly interrupts the turn. Set MUSEDESK_MAX_GROUP_RELAY_HOPS>0
	// to enforce an explicit hop ceiling.
	MaxGroupRelayHops     = 0
	groupCompleteMarker   = "<PROJECT_COMPLETED>"
	hotWindowTurns        = 12
	GeneralWorkspaceKey   = "__general__"
	maxAttachmentBytes    = 8 << 20 // 8 MiB per file
	maxInlinePreviewBytes = 4 << 20 // 4 MiB inline preview over live WS event
	maxAttachmentsCount   = 4
)

var fencedCodeBlockRe = regexp.MustCompile("(?s)```[^\\n]*\\n.*?```")

type AgentRecord struct {
	ID                  string                  `json:"id"`
	Name                string                  `json:"name"`
	Role                string                  `json:"role"`
	Engine              protocol.EngineID       `json:"engine"`
	Model               string                  `json:"model"`
	WorkspacePath       string                  `json:"workspacePath"`
	PermissionMode      protocol.PermissionMode `json:"permissionMode"`
	Status              string                  `json:"status"`
	Profile             *protocol.AgentProfile  `json:"profile,omitempty"`
	TrustedRelayTargets []string                `json:"trustedRelayTargets,omitempty"`
	IsPlatformAdmin     bool                    `json:"isPlatformAdmin"`
	activeTurnCount     int
	activeByThread      map[string]int
}

const maxClientMsgIDLen = 128

func sanitizeClientMsgID(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	if utf8.RuneCountInString(s) > maxClientMsgIDLen {
		runes := []rune(s)
		s = string(runes[:maxClientMsgIDLen])
	}
	return s
}

type MessageRecord struct {
	ID            int64                         `json:"id,omitempty"`
	From          string                        `json:"from"` // "user" | "relay" | agentID | "system"
	Engine        protocol.EngineID             `json:"engine,omitempty"`
	Text          string                        `json:"text"`
	Steps         string                        `json:"steps,omitempty"`
	StepCount     int                           `json:"stepCount,omitempty"`
	TextTruncated bool                          `json:"textTruncated,omitempty"`
	Attachments   []protocol.Attachment         `json:"attachments,omitempty"`
	Citations     []protocol.MemoryCitation     `json:"citations,omitempty"`
	RelayMeta     *protocol.RelayMeta           `json:"relayMeta,omitempty"`
	RelayReceipts []protocol.RelayReceipt       `json:"relayReceipts,omitempty"`
	AdminReceipts []protocol.AdminReceipt       `json:"adminReceipts,omitempty"`
	WorkflowMeta  *protocol.MessageWorkflowMeta `json:"workflowMeta,omitempty"`
	ClientMsgID   string                        `json:"clientMsgId,omitempty"`
	SenderUserID  string                        `json:"senderUserId,omitempty"`
	SenderName    string                        `json:"senderName,omitempty"`
	SenderRole    string                        `json:"senderRole,omitempty"`
	TS            int64                         `json:"ts"`
}

type ThreadRecord struct {
	ID                 string                         `json:"id"`
	Type               string                         `json:"type"` // "dm" | "group"
	Name               string                         `json:"name,omitempty"`
	AgentID            string                         `json:"agentId,omitempty"`
	Members            []string                       `json:"members,omitempty"`
	LeadAgentID        string                         `json:"leadAgentId,omitempty"`
	WorkspaceID        string                         `json:"workspaceId,omitempty"`
	WorkspacePath      string                         `json:"workspacePath"`
	IsGitRepo          *bool                          `json:"isGitRepo,omitempty"`
	NativeRefs         map[string]string              `json:"nativeRefs,omitempty"`
	SyncedCounts       map[string]int                 `json:"syncedCounts,omitempty"`
	SourceSessionID    string                         `json:"sourceSessionId,omitempty"`
	Workflow           *protocol.WorkflowState        `json:"workflow,omitempty"`
	RelayMaxTurns      int                            `json:"relayMaxTurns,omitempty"`
	RelayCheckpoint    *protocol.RelayCheckpoint      `json:"relayCheckpoint"`
	RunMode            string                         `json:"runMode,omitempty"`
	RunStatus          string                         `json:"runStatus,omitempty"`
	RunPausedReason    string                         `json:"runPausedReason,omitempty"`
	RunHasSideEffect   bool                           `json:"runHasSideEffect,omitempty"`
	Autopilot          *protocol.ThreadAutopilotState `json:"autopilot,omitempty"`
	HistoryTruncated   bool                           `json:"historyTruncated,omitempty"`
	HistoryPaged       bool                           `json:"historyPaged,omitempty"`
	TotalMessages      int                            `json:"totalMessages,omitempty"`
	LastMessageID      int64                          `json:"lastMessageId,omitempty"`
	LastMessageFrom    string                         `json:"lastMessageFrom,omitempty"`
	LastMessagePreview string                         `json:"lastMessagePreview,omitempty"`
	LastMessageAt      int64                          `json:"lastMessageAt,omitempty"`
	HasMoreBefore      bool                           `json:"hasMoreBefore,omitempty"`
	Messages           []MessageRecord                `json:"messages"`
}

type IncomingAttachment struct {
	Name       string `json:"name"`
	MimeType   string `json:"mimeType"`
	DataBase64 string `json:"dataBase64"`
}

type SendOptions struct {
	Attachments     []IncomingAttachment
	CitedSessionIDs []string
	ClientMsgID     string
	VoiceOrigin     bool
	MemberOrigin    bool
	SenderUserID    string
	SenderName      string
	SenderRole      string
}

type liveTurnSnapshot struct {
	ThreadID      string                    `json:"threadId"`
	AgentID       string                    `json:"agentId"`
	Engine        protocol.EngineID         `json:"engine"`
	Text          string                    `json:"text"`
	Steps         string                    `json:"steps,omitempty"`
	Citations     []protocol.MemoryCitation `json:"citations,omitempty"`
	RelayReceipts []protocol.RelayReceipt   `json:"relayReceipts,omitempty"`
	AdminReceipts []protocol.AdminReceipt   `json:"adminReceipts,omitempty"`
	StartedAt     int64                     `json:"startedAt"`
}

type activeSession struct {
	threadID   string
	agentID    string
	engine     protocol.EngineID
	model      string
	accountID  string
	sess       driver.EngineSession
	inFlight   int
	lastUsedAt time.Time
}

type CreateAgentOptions struct {
	Name           string
	Role           string
	Engine         protocol.EngineID
	Model          string
	WorkspacePath  string
	PermissionMode protocol.PermissionMode
	Profile        *protocol.AgentProfile
	Greeting       string
	SilentAutoHire bool
	Source         string
}

type CreateGroupOptions struct {
	Name          string
	Members       []string
	LeadID        string
	WorkspacePath string
	Source        string
}

func engineDisplayCN(eng string) string {
	switch eng {
	case "claude":
		return "Claude Code"
	case "codex":
		return "Codex"
	case "antigravity":
		return "Antigravity"
	default:
		return eng
	}
}

func truncateRunes(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max]) + "…"
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

// needsWorkspaceWriteLease decides whether an agent turn should acquire an
// exclusive write lease for wsPath. Shared general/pseudo workspaces (such as
// ~/.musedesk/general or ~/Documents/Codex) and strictly read-only advisory
// roles (code reviewers, researchers) are exempted so unrelated groups and
// read-only reviewers can work in parallel without blocking each other.
func needsWorkspaceWriteLease(wsPath, agentName, agentRole string) bool {
	trimmed := strings.TrimSpace(wsPath)
	if trimmed == "" || storage.IsPseudoWorkspace("", trimmed) {
		return false
	}
	combined := strings.ToLower(strings.TrimSpace(agentName + " " + agentRole))
	for _, kw := range []string{
		"代码审查", "审查助手", "code review", "reviewer",
		"调研", "research",
		"产品经理", "product manager",
		"ui ux", "ui/ux",
		"测试验收",
	} {
		if strings.Contains(combined, kw) {
			return false
		}
	}
	return true
}

func (o *Orchestrator) leaseHolderLabel(wsPath string) string {
	if o.leases == nil {
		return ""
	}
	holderID := o.leases.Holder(wsPath)
	if holderID == "" {
		return ""
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if a, ok := o.agents[holderID]; ok && strings.TrimSpace(a.Name) != "" {
		return a.Name
	}
	return holderID
}
