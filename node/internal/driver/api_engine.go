package driver

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	apiMaxImageBytes        = 8 << 20 // 8 MiB
	apiMaxScannerTokenBytes = 4 << 20 // 4 MiB SSE line ceiling
	apiTestTimeout          = 15 * time.Second
)

// CapabilityProvider optionally exposes declared capabilities of a driver to the orchestrator.
type CapabilityProvider interface {
	Capabilities() protocol.EngineCapabilities
	DisplayName() string
}

type apiChatImage struct {
	MimeType   string
	DataBase64 string
}

type apiChatMessage struct {
	Role   string // "user" | "assistant"
	Text   string
	Images []apiChatImage
}

// APIEngineDriver implements EngineDriver for OpenAI-compatible and Anthropic-compatible HTTP APIs.
type APIEngineDriver struct {
	cfg config.CustomEngineConfig
}

// NewAPIEngineDriver constructs an EngineDriver backed by a local CustomEngineConfig.
func NewAPIEngineDriver(cfg config.CustomEngineConfig) *APIEngineDriver {
	return &APIEngineDriver{cfg: cfg}
}

func (d *APIEngineDriver) ID() protocol.EngineID {
	return protocol.EngineID(d.cfg.ID)
}

func (d *APIEngineDriver) DisplayName() string {
	if strings.TrimSpace(d.cfg.DisplayName) != "" {
		return d.cfg.DisplayName
	}
	return d.cfg.ID
}

func (d *APIEngineDriver) Capabilities() protocol.EngineCapabilities {
	return protocol.EngineCapabilities{
		SupportsQuota:    false,
		SupportsTools:    d.cfg.ToolsEnabled(),
		SupportsThinking: true,
		SupportsVision:   true,
	}
}

func (d *APIEngineDriver) isReady() (ready bool, accountLabel string) {
	secret, envVar, missing := config.ResolveAPIKey(d.cfg.APIKey)
	if missing {
		return false, "缺少环境变量 $" + envVar
	}
	if !d.cfg.Enabled {
		return false, d.cfg.Model
	}
	if secret == "" && !config.AllowsEmptyAPIKey(d.cfg.Provider, d.cfg.BaseURL) {
		return false, d.cfg.Model
	}
	return true, d.cfg.Model
}

func (d *APIEngineDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	ready, label := d.isReady()
	enabled := d.cfg.Enabled
	caps := d.Capabilities()
	var accPtr *string
	if strings.TrimSpace(label) != "" {
		l := label
		accPtr = &l
	}
	return protocol.EngineStatus{
		Engine:          protocol.EngineID(d.cfg.ID),
		Installed:       true,
		LoggedIn:        ready,
		AccountLabel:    accPtr,
		DisplayName:     d.DisplayName(),
		Kind:            d.cfg.Kind,
		Provider:        d.cfg.Provider,
		Model:           d.cfg.Model,
		AvailableModels: RecommendedModelsForProvider(d.cfg.Provider, d.cfg.Kind, d.cfg.Model),
		AccentColor:     d.cfg.AccentColor,
		ContextWindow:   d.cfg.ContextWindow,
		Enabled:         &enabled,
		Capabilities:    &caps,
		Source:          d.cfg.Source,
	}, nil
}

func (d *APIEngineDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	ready, label := d.isReady()
	var accPtr *string
	if strings.TrimSpace(label) != "" {
		l := label
		accPtr = &l
	}
	plan := protocolDisplayLabel(d.cfg.Kind)
	return &protocol.EngineQuota{
		Engine:       protocol.EngineID(d.cfg.ID),
		LoggedIn:     ready,
		AccountLabel: accPtr,
		PlanLabel:    &plan,
		Buckets:      []protocol.QuotaBucket{},
	}, nil
}

func protocolDisplayLabel(kind protocol.EngineKind) string {
	if kind == protocol.EngineKindAPIAnthropic {
		return "Anthropic API"
	}
	return "OpenAI API"
}

func (d *APIEngineDriver) OpenSession(_ context.Context, opts SessionOptions) (EngineSession, error) {
	if !d.cfg.Enabled {
		return nil, fmt.Errorf("引擎「%s」已停用，请先在模型与引擎管理中启用", d.DisplayName())
	}
	secret, envVar, missing := config.ResolveAPIKey(d.cfg.APIKey)
	if missing {
		return nil, fmt.Errorf("缺少本机环境变量 $%s，请配置后重试", envVar)
	}
	if secret == "" && !config.AllowsEmptyAPIKey(d.cfg.Provider, d.cfg.BaseURL) {
		return nil, fmt.Errorf("引擎「%s」未配置 API Key", d.DisplayName())
	}

	var sysParts []string
	if s := strings.TrimSpace(opts.SystemAppend); s != "" {
		sysParts = append(sysParts, s)
	}
	if b := strings.TrimSpace(opts.BootstrapCtx); b != "" {
		sysParts = append(sysParts, b)
	}
	if d.cfg.ToolsEnabled() {
		if toolHint := buildAPIToolsSystemInstruction(opts); toolHint != "" {
			sysParts = append(sysParts, toolHint)
		}
	}
	cfg := d.cfg
	if m, err := ValidateModelName(opts.Model); err == nil && m != "" {
		cfg.Model = m
	}
	baseCtx, baseCancel := context.WithCancel(context.Background())
	return &apiSession{
		cfg:          cfg,
		opts:         opts,
		secret:       secret,
		systemPrompt: strings.Join(sysParts, "\n\n"),
		client:       newAPIHTTPClient(d.cfg.BaseURL, 0),
		events:       make(chan protocol.AgentEvent, 256),
		baseCtx:      baseCtx,
		baseCancel:   baseCancel,
		pendingPerms: map[string]chan bool{},
		alive:        true,
	}, nil
}
