package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/memorymcp"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/spf13/cobra"
)

const version = "0.6.147"

const defaultUpgradeServerURL = "https://musedesk.cc"

func buildDrivers() map[protocol.EngineID]driver.EngineDriver {
	if config.IsCloudSandboxMode() {
		return map[protocol.EngineID]driver.EngineDriver{}
	}
	return map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude:      driver.NewClaudeDriver(),
		protocol.EngineCodex:       driver.NewCodexDriver(),
		protocol.EngineAntigravity: driver.NewAntigravityDriver(),
	}
}

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))

	rootCmd := &cobra.Command{
		Use:   "musedesk-node",
		Short: "MuseDesk host daemon — bridge local Claude Code, Codex, and Antigravity to your browser",
	}

	rootCmd.AddCommand(
		newVersionCmd(),
		newDoctorCmd(),
		newHarvestCmd(),
		newMCPMemoryCmd(),
		newPairCmd(),
		newUnbindCmd(),
		newUpgradeCmd(),
		newRestoreCmd(),
		newStartCmd(),
		newServiceCmd(),
		newSkillsCmd(),
		newChannelsCmd(),
		newVaultCmd(),
		newMaintenanceCmd(),
	)

	if err := rootCmd.Execute(); err != nil {
		os.Exit(1)
	}
}

func newVersionCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "version",
		Short: "Print musedesk-node version",
		Run: func(_ *cobra.Command, _ []string) {
			fmt.Printf("musedesk-node v%s (%s/%s)\n", version, runtime.GOOS, runtime.GOARCH)
		},
	}
}

func newHarvestCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "harvest",
		Short: "Scan and index existing local Claude Code, Codex, and Antigravity sessions & shared docs",
		RunE: func(_ *cobra.Command, _ []string) error {
			baseDir, err := config.BaseDir()
			if err != nil {
				return err
			}
			dataDir := filepath.Join(baseDir, "data")
			st, err := storage.Open(dataDir)
			if err != nil {
				return err
			}
			defer func() { _ = st.Close() }()

			h := harvester.New(harvester.Config{DataDir: dataDir}, st)
			start := time.Now()
			stats, err := h.HarvestAll(context.Background())
			if err != nil {
				return err
			}
			fmt.Printf("MuseDesk Harvest completed in %s\n", time.Since(start).Round(time.Millisecond))
			fmt.Printf("- Workspaces: %d\n", stats.WorkspaceCount)
			fmt.Printf("- Sessions:   %d (claude=%d, codex=%d, antigravity=%d, adopted=%d)\n",
				stats.SessionCount, stats.ByEngine["claude"], stats.ByEngine["codex"], stats.ByEngine["antigravity"], stats.AdoptedCount)
			fmt.Printf("- Shared Docs: %d\n\n", stats.DocCount)

			wss, _ := st.ListWorkspaces()
			for _, w := range wss {
				fmt.Printf("  * %-28s sessions=%-4d docs=%-3d path=%s\n", w.Name, w.SessionCount, w.DocCount, w.RootPath)
			}
			return nil
		},
	}
}

func newMCPMemoryCmd() *cobra.Command {
	var dataDir, homeDir, callerAgentID, callerThreadID string
	cmd := &cobra.Command{
		Use:    "mcp-memory",
		Short:  "Run the local MuseDesk Global Session & Smart Skill MCP stdio server",
		Hidden: true,
		RunE: func(_ *cobra.Command, _ []string) error {
			if strings.TrimSpace(dataDir) == "" {
				base, err := config.BaseDir()
				if err != nil {
					return err
				}
				dataDir = filepath.Join(base, "data")
			}
			if strings.TrimSpace(homeDir) == "" {
				homeDir, _ = os.UserHomeDir()
			}
			if strings.TrimSpace(callerAgentID) == "" {
				callerAgentID = strings.TrimSpace(os.Getenv("MUSEDESK_CALLER_AGENT_ID"))
			}
			if strings.TrimSpace(callerThreadID) == "" {
				callerThreadID = strings.TrimSpace(os.Getenv("MUSEDESK_CALLER_THREAD_ID"))
			}
			st, err := storage.Open(dataDir)
			if err != nil {
				return err
			}
			defer func() { _ = st.Close() }()

			h := harvester.New(harvester.Config{HomeDir: homeDir, DataDir: dataDir}, st)
			hub := &skillhub.Hub{HomeDir: homeDir}
			srv := memorymcp.NewServer(dataDir, st, h, hub)
			srv.SetA2AConfig(memorymcp.A2AConfig{
				DataDir:        dataDir,
				CallerAgentID:  callerAgentID,
				CallerThreadID: callerThreadID,
			})
			return srv.ServeStdio(os.Stdin, os.Stdout)
		},
	}
	cmd.Flags().StringVar(&dataDir, "data-dir", "", "Path to MuseDesk data directory containing node.db")
	cmd.Flags().StringVar(&homeDir, "home-dir", "", "User home directory for local skills & transcripts")
	cmd.Flags().StringVar(&callerAgentID, "caller-agent", "", "Immutable caller agent ID for cross-thread A2A IPC")
	cmd.Flags().StringVar(&callerThreadID, "caller-thread", "", "Immutable caller thread ID for cross-thread A2A IPC")
	return cmd
}

func isExistingDir(p string) bool {
	p = strings.TrimSpace(p)
	if p == "" {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && info.IsDir()
}

func ptrStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
