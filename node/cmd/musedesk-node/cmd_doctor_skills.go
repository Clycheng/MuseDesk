package main

import (
	"context"
	"fmt"
	"io"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/spf13/cobra"
)

func newDoctorCmd() *cobra.Command {
	var exportPath string
	cmd := &cobra.Command{
		Use:   "doctor",
		Short: "Inspect local AI engines, real quotas, and installed skills",
		RunE: func(cmd *cobra.Command, args []string) error {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			if cmd.Flags().Changed("export") {
				target := strings.TrimSpace(exportPath)
				if (target == "" || target == "-") && len(args) > 0 && strings.TrimSpace(args[0]) != "" {
					target = strings.TrimSpace(args[0])
				}
				return runDoctorExport(ctx, cmd, target)
			}

			out := cmd.OutOrStdout()
			drvs := buildDrivers()
			_, _ = fmt.Fprintf(out, "MuseDesk Node Doctor v%s (%s/%s)\n\n", version, runtime.GOOS, runtime.GOARCH)
			for _, id := range []protocol.EngineID{protocol.EngineAntigravity, protocol.EngineCodex, protocol.EngineClaude} {
				st, _ := drvs[id].Detect(ctx)
				bin := "not found"
				if st.BinPath != nil {
					bin = *st.BinPath
				}
				ver := "-"
				if st.Version != nil {
					ver = *st.Version
				}
				_, _ = fmt.Fprintf(out, "- %-12s installed=%-5v loggedIn=%-5v version=%q bin=%s\n", id, st.Installed, st.LoggedIn, ver, bin)
				if st.Installed {
					if q, err := drvs[id].Quota(ctx); err == nil && q != nil && len(q.Buckets) > 0 {
						for _, b := range q.Buckets {
							_, _ = fmt.Fprintf(out, "    quota(%s): used=%.0f%% estimated=%v resetsAt=%v\n", b.Window, b.UsedPercent, b.Estimated, ptrStr(b.ResetsAt))
						}
					}
				}
			}
			if baseDir, err := config.BaseDir(); err == nil {
				printDoctorCustomEngines(ctx, out, baseDir)
			}
			if hub, err := skillhub.NewDefault(); err == nil {
				sks := hub.List()
				_, _ = fmt.Fprintf(out, "\nDiscovered %d local skills across ~/.agents, ~/.claude, ~/.codex\n", len(sks))
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&exportPath, "export", "", "Export redacted diagnostics JSON to stdout ('-') or a 0600 file path")
	cmd.Flags().Lookup("export").NoOptDefVal = "-"
	return cmd
}

func printDoctorCustomEngines(ctx context.Context, out io.Writer, baseDir string) {
	engStore := config.NewEngineConfigStore(baseDir)
	ef, err := engStore.Load()
	if err != nil || ef == nil || len(ef.Engines) == 0 {
		return
	}
	var apiEngines []config.PublicEngineConfig
	var pluginEngines []config.CustomEngineConfig
	for _, raw := range ef.Engines {
		if raw.Kind == protocol.EngineKindPluginCLI {
			pluginEngines = append(pluginEngines, raw)
		} else {
			apiEngines = append(apiEngines, raw.ToPublic())
		}
	}
	if len(apiEngines) > 0 {
		_, _ = fmt.Fprintf(out, "\nCustom API Engines (%d, ~/.musedesk/engines.json):\n", len(apiEngines))
		for _, ce := range apiEngines {
			keyDesc := ce.APIKeyPreview
			if keyDesc == "" {
				keyDesc = "none"
			}
			_, _ = fmt.Fprintf(out, "- %-14s kind=%-13s enabled=%-5v model=%q key=%s\n", ce.ID, ce.Kind, ce.Enabled, ce.Model, keyDesc)
		}
	}
	if len(pluginEngines) > 0 {
		_, _ = fmt.Fprintf(out, "\nPlugin CLI Engines (%d, ~/.musedesk/engines.json):\n", len(pluginEngines))
		for _, pe := range pluginEngines {
			pub := pe.ToPublic()
			st, _ := driver.NewPluginCLIDriver(pe, "").Detect(ctx)
			statusDesc := "not found"
			if !pe.Enabled {
				statusDesc = "disabled"
			} else if pub.EnvVarMissing {
				statusDesc = "env var missing"
			} else if st.Installed {
				statusDesc = "installed"
				if st.Version != nil && strings.TrimSpace(*st.Version) != "" {
					statusDesc = fmt.Sprintf("installed (%s)", strings.TrimSpace(*st.Version))
				}
			}
			_, _ = fmt.Fprintf(out, "- %s (%s): command=%s · status=%s · env=%d key(s)\n", pub.DisplayName, pub.ID, pub.Command, statusDesc, len(pub.EnvKeys))
		}
	}
}

func runDoctorExport(ctx context.Context, cmd *cobra.Command, exportPath string) error {
	var knownSecrets []string
	serverHost := ""
	var dbStats diagnostics.SQLiteStats
	var engines []diagnostics.EngineItem

	drvs := buildDrivers()
	for _, id := range []protocol.EngineID{protocol.EngineAntigravity, protocol.EngineCodex, protocol.EngineClaude} {
		st, _ := drvs[id].Detect(ctx)
		ver := ""
		if st.Version != nil {
			ver = strings.TrimSpace(*st.Version)
		}
		engines = append(engines, diagnostics.EngineItem{
			ID:          string(id),
			DisplayName: string(id),
			Kind:        string(protocol.EngineKindBuiltinCLI),
			Installed:   st.Installed,
			Ready:       st.Installed && st.LoggedIn,
			Enabled:     true,
			Version:     ver,
		})
	}

	if cfg, err := config.Load(); err == nil && cfg != nil {
		serverHost = diagnostics.SanitizeServerHost(cfg.ServerURL)
		if strings.TrimSpace(cfg.DeviceToken) != "" {
			knownSecrets = append(knownSecrets, strings.TrimSpace(cfg.DeviceToken))
		}
		if strings.TrimSpace(cfg.PrivateKeyHex) != "" {
			knownSecrets = append(knownSecrets, strings.TrimSpace(cfg.PrivateKeyHex))
		}
	}

	if baseDir, err := config.BaseDir(); err == nil {
		dbStats = diagnostics.CollectSQLiteStats(filepath.Join(baseDir, "data"))
		customEngines, customSecrets := collectDoctorCustomEngines(ctx, baseDir)
		engines = append(engines, customEngines...)
		knownSecrets = append(knownSecrets, customSecrets...)
	}

	rep := &diagnostics.Report{
		SchemaVersion: diagnostics.SchemaVersion,
		GeneratedAt:   time.Now().UTC().Format(time.RFC3339),
		Source:        "cli_doctor",
		NodeVersion:   version,
		OS:            runtime.GOOS,
		Arch:          runtime.GOARCH,
		GoVersion:     runtime.Version(),
		UptimeSec:     0,
		ServerHost:    serverHost,
		Engines:       engines,
		Runtime: diagnostics.Runtime{
			AgentCount:             dbStats.AgentCount,
			ThreadCount:            dbStats.ThreadCount,
			ActiveSessionCount:     0,
			EvictedIdleSessions:    0,
			ActiveWorkflowCount:    dbStats.ActiveWorkflowCount,
			PausedRelayCheckpoints: dbStats.PausedRelayCheckpoints,
			SQLiteSizeBytes:        dbStats.SizeBytes,
			SQLiteWritable:         dbStats.Writable,
		},
		RecentErrors: []diagnostics.RecentError{},
	}

	rawJSON, err := diagnostics.MarshalRedactedJSON(rep, knownSecrets...)
	if err != nil {
		return fmt.Errorf("marshal diagnostics: %w", err)
	}
	target := strings.TrimSpace(exportPath)
	if target == "" || target == "-" {
		_, err := cmd.OutOrStdout().Write(append(rawJSON, '\n'))
		return err
	}
	if err := diagnostics.WriteAtomic0600(target, rawJSON); err != nil {
		return fmt.Errorf("write diagnostics file: %w", err)
	}
	_, _ = fmt.Fprintf(cmd.OutOrStdout(), "Redacted diagnostics saved to %s (0600)\n", diagnostics.RedactPaths(target))
	return nil
}

func newSkillsCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "skills",
		Short: "List or synchronize unified ~/.agents/skills across all 3 engines",
		RunE: func(_ *cobra.Command, _ []string) error {
			hub, err := skillhub.NewDefault()
			if err != nil {
				return err
			}
			for _, sk := range hub.List() {
				fmt.Printf("- %-30s [%s]\n", sk.Name, strings.Join(sk.Mounted, ","))
			}
			return nil
		},
	}
	cmd.AddCommand(&cobra.Command{
		Use:   "sync",
		Short: "Safely mount ~/.agents/skills across Antigravity, Codex, and Claude Code",
		RunE: func(_ *cobra.Command, _ []string) error {
			hub, err := skillhub.NewDefault()
			if err != nil {
				return err
			}
			if err := hub.SyncAll(); err != nil {
				return fmt.Errorf("sync skills: %w", err)
			}
			fmt.Printf("Synced shared skills hub at %s and updated %s\n", hub.SharedDir(), hub.AntigravitySkillsJSON())
			return nil
		},
	})
	return cmd
}
