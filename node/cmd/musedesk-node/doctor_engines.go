package main

import (
	"context"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func collectDoctorCustomEngines(ctx context.Context, baseDir string) ([]diagnostics.EngineItem, []string) {
	var engines []diagnostics.EngineItem
	var knownSecrets []string
	engStore := config.NewEngineConfigStore(baseDir)
	ef, err := engStore.Load()
	if err != nil || ef == nil {
		return engines, knownSecrets
	}
	for _, raw := range ef.Engines {
		if k := strings.TrimSpace(raw.APIKey); k != "" {
			knownSecrets = append(knownSecrets, k)
		}
		for _, v := range raw.Env {
			if tv := strings.TrimSpace(v); tv != "" && !strings.HasPrefix(tv, "$") {
				knownSecrets = append(knownSecrets, tv)
			}
		}
		pub := raw.ToPublic()
		item := diagnostics.EngineItem{
			ID:          pub.ID,
			DisplayName: pub.DisplayName,
			Kind:        string(pub.Kind),
			Enabled:     pub.Enabled,
			Model:       pub.Model,
		}
		switch pub.Kind {
		case protocol.EngineKindAPIOpenAI, protocol.EngineKindAPIAnthropic:
			item.Installed = true
			item.APIKeyStatus = apiKeyStatusLabel(pub.HasAPIKey)
			item.Ready = pub.Enabled && pub.HasAPIKey && !pub.EnvVarMissing
		case protocol.EngineKindClaudeCompat:
			item.APIKeyStatus = apiKeyStatusLabel(pub.HasAPIKey)
			st, _ := driver.NewClaudeCompatDriver(raw).Detect(ctx)
			item.Installed = st.Installed
			if st.Version != nil {
				item.Version = strings.TrimSpace(*st.Version)
			}
			item.Ready = st.LoggedIn
		case protocol.EngineKindPluginCLI:
			item.EnvKeyCount = len(pub.EnvKeys)
			st, _ := driver.NewPluginCLIDriver(raw, "").Detect(ctx)
			item.Installed = st.Installed
			if st.Version != nil {
				item.Version = strings.TrimSpace(*st.Version)
			}
			item.Ready = pub.Enabled && st.Installed && !pub.EnvVarMissing
		}
		engines = append(engines, item)
	}
	return engines, knownSecrets
}

func apiKeyStatusLabel(hasKey bool) string {
	if hasKey {
		return "configured"
	}
	return "none"
}
