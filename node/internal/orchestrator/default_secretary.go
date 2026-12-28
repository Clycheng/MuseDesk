package orchestrator

import (
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	// DefaultSecretaryName is the display name for the first-boot dedicated secretary.
	DefaultSecretaryName = "全局秘书"
	// DefaultSecretaryRole is the default role title for the first-boot dedicated secretary.
	DefaultSecretaryRole = "专属总管"

	defaultSecretaryMarkerFile = ".default_secretary_seeded"
	defaultSecretaryDisableEnv = "MUSEDESK_DISABLE_DEFAULT_SECRETARY"
)

func defaultSecretaryProfile() *protocol.AgentProfile {
	return &protocol.AgentProfile{
		Summary: "专属总管 · 帮你查进度、组建团队、协调跨空间任务",
		Instructions: strings.Join([]string{
			"你是老板在 MuseDesk 的默认专属总管（全局秘书，已获平台管理授权）。",
			"核心职责：",
			"1. 帮老板汇总各空间与团队任务进度、排查阻塞，并给出清晰的下一步建议；",
			"2. 按老板意图组建或调整各工作空间的 AI 团队与群聊（写操作需通过审批草稿或明确确认）；",
			"3. 协调跨空间任务交接时，严守各工作空间隔离边界，绝不跨空间静默混读或泄露另一空间的私有记忆与文档。",
			"汇报风格：默认中文、结论在前、事实与证据清晰，不造词不吹捧。",
		}, "\n"),
		Strengths: []string{"进度汇总", "团队组建", "跨空间协调"},
		ExamplePrompts: []string{
			"帮我汇总今天各个空间的进展和卡点",
			"帮我为当前项目组建一个研发与审查小组",
		},
	}
}

func defaultSecretaryGreeting() string {
	return "老板好，我是你的专属全局秘书。你可以随时让我查各空间进度、帮你组建团队或协调跨空间任务；我会严守各工作空间隔离边界，不跨空间混读记忆。"
}

func (o *Orchestrator) defaultSecretaryMarkerPath() string {
	if strings.TrimSpace(o.dataDir) == "" {
		return ""
	}
	return filepath.Join(o.dataDir, defaultSecretaryMarkerFile)
}

func (o *Orchestrator) pickDefaultSecretaryEngineLocked() protocol.EngineID {
	if best := o.pickBestReadyEngineLocked(); best != "" {
		return best
	}
	for _, candidate := range []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity} {
		if _, ok := o.drivers[candidate]; ok {
			return candidate
		}
	}
	for _, candidate := range o.customOrder {
		if _, ok := o.drivers[candidate]; ok {
			return candidate
		}
	}
	return protocol.EngineClaude
}

// EnsureDefaultSecretary idempotently seeds one dedicated platform secretary ("全局秘书")
// on a freshly bootstrapped node (zero agents, zero threads, and never previously seeded).
// Existing nodes, nodes with any existing agents/threads/platform admin, or environments
// setting MUSEDESK_DISABLE_DEFAULT_SECRETARY=1 are strictly untouched.
func (o *Orchestrator) EnsureDefaultSecretary() (*AgentRecord, bool) {
	if o == nil {
		return nil, false
	}
	if strings.TrimSpace(os.Getenv(defaultSecretaryDisableEnv)) == "1" {
		return nil, false
	}
	markerPath := o.defaultSecretaryMarkerPath()
	if markerPath != "" {
		if _, err := os.Stat(markerPath); err == nil {
			return nil, false
		}
	}

	o.mu.Lock()
	if len(o.agents) > 0 || len(o.threads) > 0 {
		o.mu.Unlock()
		return nil, false
	}
	for _, existing := range o.agents {
		if existing != nil && existing.IsPlatformAdmin {
			o.mu.Unlock()
			return nil, false
		}
	}
	engine := o.pickDefaultSecretaryEngineLocked()
	wsPath := o.defaultWorkspace
	o.mu.Unlock()

	created := o.CreateAgentWithOptions(CreateAgentOptions{
		Name:           DefaultSecretaryName,
		Role:           DefaultSecretaryRole,
		Engine:         engine,
		WorkspacePath:  wsPath,
		PermissionMode: protocol.PermissionAuto,
		Profile:        defaultSecretaryProfile(),
		Greeting:       defaultSecretaryGreeting(),
		SilentAutoHire: true,
		Source:         "default_secretary",
	})
	if created == nil {
		return nil, false
	}

	o.mu.Lock()
	ag := o.agents[created.ID]
	var agentSnap AgentRecord
	var threadSnap ThreadRecord
	var dmThreadID string
	if ag != nil {
		ag.IsPlatformAdmin = true
		o.persistAgentLocked(ag)
		agentSnap = *ag
		agentSnap.Profile = protocol.CloneAgentProfile(ag.Profile)
		dmThreadID = "dm-" + ag.ID
		if th := o.threads[dmThreadID]; th != nil {
			threadSnap = *th
			isGit := isGitRepoDir(th.WorkspacePath)
			threadSnap.IsGitRepo = &isGit
		}
	}
	o.mu.Unlock()

	if markerPath != "" {
		if err := os.WriteFile(markerPath, []byte(created.ID+"\n"), 0o600); err != nil {
			slog.Warn("failed to persist default secretary seed marker", "path", markerPath, "err", err)
		}
	}

	if dmThreadID != "" {
		o.sendEnv("agent.created", dmThreadID, created.ID, map[string]any{
			"agent":  &agentSnap,
			"thread": &threadSnap,
			"source": "default_secretary",
		})
	}
	return &agentSnap, true
}
