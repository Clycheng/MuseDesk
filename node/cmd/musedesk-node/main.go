package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/connector"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/memorymcp"
	"github.com/musedesk/musedesk/node/internal/orchestrator"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/syncvault"
	"github.com/spf13/cobra"
)

const version = "0.5.9"

func buildDrivers() map[protocol.EngineID]driver.EngineDriver {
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
		newStartCmd(),
		newServiceCmd(),
		newSkillsCmd(),
		newChannelsCmd(),
		newVaultCmd(),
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
			defer st.Close()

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
			defer st.Close()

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

func newDoctorCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "doctor",
		Short: "Inspect local AI engines, real quotas, and installed skills",
		Run: func(_ *cobra.Command, _ []string) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			drvs := buildDrivers()
			fmt.Printf("MuseDesk Node Doctor v%s (%s/%s)\n\n", version, runtime.GOOS, runtime.GOARCH)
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
				fmt.Printf("- %-12s installed=%-5v loggedIn=%-5v version=%q bin=%s\n", id, st.Installed, st.LoggedIn, ver, bin)
				if st.Installed {
					if q, err := drvs[id].Quota(ctx); err == nil && q != nil && len(q.Buckets) > 0 {
						for _, b := range q.Buckets {
							fmt.Printf("    quota(%s): used=%.0f%% estimated=%v resetsAt=%v\n", b.Window, b.UsedPercent, b.Estimated, ptrStr(b.ResetsAt))
						}
					}
				}
			}
			if baseDir, err := config.BaseDir(); err == nil {
				if customList, err := config.NewEngineConfigStore(baseDir).ListPublic(); err == nil && len(customList) > 0 {
					fmt.Printf("\nCustom API Engines (%d, ~/.musedesk/engines.json):\n", len(customList))
					for _, ce := range customList {
						keyDesc := ce.APIKeyPreview
						if keyDesc == "" {
							keyDesc = "none"
						}
						fmt.Printf("- %-14s kind=%-13s enabled=%-5v model=%q key=%s\n", ce.ID, ce.Kind, ce.Enabled, ce.Model, keyDesc)
					}
				}
			}
			if hub, err := skillhub.NewDefault(); err == nil {
				sks := hub.List()
				fmt.Printf("\nDiscovered %d local skills across ~/.agents, ~/.claude, ~/.codex\n", len(sks))
			}
		},
	}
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

func newPairCmd() *cobra.Command {
	var serverURL, code, name, workspace string
	var noStart bool

	cmd := &cobra.Command{
		Use:   "pair",
		Short: "Pair this machine with a MuseDesk server using an 8-character pairing code",
		RunE: func(_ *cobra.Command, _ []string) error {
			if strings.TrimSpace(serverURL) == "" || strings.TrimSpace(code) == "" {
				return fmt.Errorf("--server and --code are required")
			}
			hostName := strings.TrimSpace(name)
			if hostName == "" {
				h, _ := os.Hostname()
				hostName = strings.TrimSuffix(h, ".local")
				if hostName == "" {
					hostName = "My Host"
				}
			}
			ws := strings.TrimSpace(workspace)
			if ws == "" {
				ws, _ = os.Getwd()
			}

			cfg := &config.NodeConfig{
				ServerURL:        strings.TrimRight(strings.TrimSpace(serverURL), "/"),
				HostName:         hostName,
				DefaultWorkspace: ws,
			}
			if err := config.EnsureKeypair(cfg); err != nil {
				return fmt.Errorf("keygen: %w", err)
			}

			ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
			drvs := buildDrivers()
			order := []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity}
			engines := make([]map[string]any, len(order))
			var wg sync.WaitGroup
			for i, id := range order {
				wg.Add(1)
				go func(idx int, eid protocol.EngineID) {
					defer wg.Done()
					st, _ := drvs[eid].Detect(ctx)
					engines[idx] = map[string]any{
						"engine":       st.Engine,
						"installed":    st.Installed,
						"version":      ptrStr(st.Version),
						"loggedIn":     st.LoggedIn,
						"accountLabel": ptrStr(st.AccountLabel),
					}
				}(i, id)
			}
			wg.Wait()
			cancel()

			kind := "linux"
			if runtime.GOOS == "darwin" {
				kind = "mac"
			} else if runtime.GOOS == "windows" {
				kind = "windows"
			}

			payload, _ := json.Marshal(map[string]any{
				"code":        strings.TrimSpace(code),
				"name":        cfg.HostName,
				"kind":        kind,
				"os":          runtime.GOOS,
				"arch":        runtime.GOARCH,
				"publicKey":   cfg.PublicKeyHex,
				"nodeVersion": version,
				"engines":     engines,
			})
			resp, err := http.Post(cfg.ServerURL+"/api/hosts/claim", "application/json", bytes.NewReader(payload))
			if err != nil {
				return fmt.Errorf("claim request failed: %w", err)
			}
			defer resp.Body.Close()
			body, _ := io.ReadAll(resp.Body)
			if resp.StatusCode != http.StatusCreated {
				return fmt.Errorf("claim rejected (HTTP %d): %s", resp.StatusCode, string(body))
			}
			var res struct {
				HostID      string `json:"hostId"`
				DeviceToken string `json:"deviceToken"`
			}
			if err := json.Unmarshal(body, &res); err != nil || res.HostID == "" || res.DeviceToken == "" {
				return fmt.Errorf("unexpected claim response: %s", string(body))
			}
			cfg.HostID = res.HostID
			cfg.DeviceToken = res.DeviceToken
			if err := config.Save(cfg); err != nil {
				return fmt.Errorf("save config: %w", err)
			}
			slog.Info("paired successfully", "hostId", cfg.HostID, "name", cfg.HostName, "server", cfg.ServerURL)
			if runtime.GOOS == "windows" {
				fmt.Println(`Tip: Run "musedesk-node service install" to keep MuseDesk running silently in the background on sign-in.`)
			}
			if noStart {
				return nil
			}
			return startDaemon(cfg)
		},
	}

	cmd.Flags().StringVar(&serverURL, "server", "", "MuseDesk server URL (e.g. https://musedesk.cc)")
	cmd.Flags().StringVar(&code, "code", "", "8-character pairing code from web console")
	cmd.Flags().StringVar(&name, "name", "", "Display name for this host")
	cmd.Flags().StringVar(&workspace, "workspace", "", "Default workspace directory")
	cmd.Flags().BoolVar(&noStart, "no-start", false, "Exit after pairing without starting daemon")
	return cmd
}

func newStartCmd() *cobra.Command {
	var workspace string
	cmd := &cobra.Command{
		Use:   "start",
		Short: "Start the persistent outbound daemon using ~/.musedesk/node.json",
		RunE: func(_ *cobra.Command, _ []string) error {
			cfg, err := config.Load()
			if err != nil {
				return fmt.Errorf("load ~/.musedesk/node.json failed (run `musedesk-node pair` first): %w", err)
			}
			if strings.TrimSpace(workspace) != "" {
				cfg.DefaultWorkspace = strings.TrimSpace(workspace)
			}
			return startDaemon(cfg)
		},
	}
	cmd.Flags().StringVar(&workspace, "workspace", "", "Override default workspace directory")
	return cmd
}

func startDaemon(cfg *config.NodeConfig) error {
	if exe, exeErr := os.Executable(); exeErr == nil {
		if rerr := cleanupOldBinary(exe); rerr != nil {
			slog.Warn("cleanup previous .old binary skipped", "err", rerr)
		}
	}
	baseDir, err := config.BaseDir()
	if err != nil {
		return err
	}
	if strings.TrimSpace(cfg.DefaultWorkspace) == "" {
		cfg.DefaultWorkspace = filepath.Join(baseDir, "general")
	}
	_ = os.MkdirAll(filepath.Join(baseDir, "general"), 0o755)
	hub, _ := skillhub.NewDefault()
	if hub != nil {
		_ = hub.SyncAll()
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	var conn *connector.Connector
	orch := orchestrator.New(
		cfg.HostID,
		filepath.Join(baseDir, "data"),
		cfg.DefaultWorkspace,
		buildDrivers(),
		hub,
		func(env protocol.Envelope) {
			if conn != nil {
				conn.SendEnvelope(env)
			}
		},
	)
	orch.SetNodeVersion(version)
	defer orch.Close()
	if err := orch.StartIPC(); err != nil {
		slog.Warn("failed to start local a2a ipc bridge", "err", err)
	}

	// Start local mobile IM Channel Bridge (WeChat ClawBot & Feishu WebSocket)
	bridge := channel.NewBridge(baseDir, orch, func(snapshot map[string]any) {
		if conn != nil {
			conn.SendEnvelope(protocol.Envelope{
				V:      protocol.ProtocolVersion,
				ID:     fmt.Sprintf("ch_%d", time.Now().UnixNano()),
				Type:   "channels.status.result",
				HostID: cfg.HostID,
				TS:     time.Now().UnixMilli(),
				Body:   snapshot,
			})
		}
	})
	orch.AttachChannelBridge(bridge)
	bridge.Start(ctx)
	defer bridge.Stop()

	// Start local persistent scheduled tasks (Cron & one-shot jobs)
	orch.StartScheduler(ctx)

	// Enable Zero-Knowledge E2EE cross-host memory sync
	orch.ConfigureSyncEndpoint(cfg.ServerURL, cfg.HostName, cfg.DeviceToken)
	orch.StartAutoSyncLoop(ctx)

	// Kick off non-blocking initial harvest of local sessions & shared docs on startup
	go func() {
		stats := orch.RunHarvest(ctx)
		slog.Info("initial local harvest ready",
			"workspaces", stats.WorkspaceCount,
			"sessions", stats.SessionCount,
			"docs", stats.DocCount,
		)
	}()

	conn = connector.New(
		cfg,
		func() {
			orch.RefreshQuotas(ctx, false)
		},
		func(raw []byte) {
			orch.HandleIncoming(ctx, raw)
		},
	)

	go func() {
		quotaTicker := time.NewTicker(3 * time.Minute)
		harvestTicker := time.NewTicker(60 * time.Second)
		defer quotaTicker.Stop()
		defer harvestTicker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-quotaTicker.C:
				orch.RefreshQuotas(ctx, false)
			case <-harvestTicker.C:
				orch.RunHarvest(ctx)
			}
		}
	}()

	slog.Info("starting musedesk-node", "version", version, "host", cfg.HostName, "workspace", cfg.DefaultWorkspace)
	if err := conn.Run(ctx); err != nil && ctx.Err() == nil {
		return fmt.Errorf("connector stopped: %w", err)
	}
	return nil
}

func ptrStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func newChannelsCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "channels",
		Short: "Manage local mobile IM channels (WeChat ClawBot & Feishu WebSocket)",
	}

	cmd.AddCommand(&cobra.Command{
		Use:   "status",
		Short: "Print configured WeChat ClawBot & Feishu channel status",
		RunE: func(_ *cobra.Command, _ []string) error {
			baseDir, err := config.BaseDir()
			if err != nil {
				return err
			}
			cfg, err := channel.NewConfigStore(baseDir).Load()
			if err != nil {
				return err
			}
			fmt.Printf("WeChat ClawBot: enabled=%v loggedIn=%v userId=%q\n", cfg.Weixin.Enabled, cfg.Weixin.BotToken != "", cfg.Weixin.UserID)
			fmt.Printf("Feishu WS Bot : enabled=%v appId=%q domain=%q\n", cfg.Feishu.Enabled, cfg.Feishu.AppID, cfg.Feishu.Domain)
			return nil
		},
	})

	var feishuAppID, feishuAppSecret, feishuDomain string
	feishuCmd := &cobra.Command{
		Use:   "feishu-set",
		Short: "Configure Feishu/Lark WebSocket long-connection credentials locally",
		RunE: func(_ *cobra.Command, _ []string) error {
			if strings.TrimSpace(feishuAppID) == "" || strings.TrimSpace(feishuAppSecret) == "" {
				return fmt.Errorf("--app-id and --app-secret are required")
			}
			baseDir, err := config.BaseDir()
			if err != nil {
				return err
			}
			store := channel.NewConfigStore(baseDir)
			cfg, _ := store.Load()
			cfg.Feishu = channel.FeishuConfig{
				Enabled:   true,
				AppID:     strings.TrimSpace(feishuAppID),
				AppSecret: strings.TrimSpace(feishuAppSecret),
				Domain:    strings.TrimSpace(feishuDomain),
			}
			if err := store.Save(cfg); err != nil {
				return err
			}
			fmt.Println("Saved Feishu credentials locally to ~/.musedesk/channels.json. Restart musedesk-node to connect.")
			return nil
		},
	}
	feishuCmd.Flags().StringVar(&feishuAppID, "app-id", "", "Feishu App ID (cli_xxx)")
	feishuCmd.Flags().StringVar(&feishuAppSecret, "app-secret", "", "Feishu App Secret")
	feishuCmd.Flags().StringVar(&feishuDomain, "domain", "feishu", "feishu (CN) or lark (Global)")
	cmd.AddCommand(feishuCmd)

	var wxBaseURL string
	wxCmd := &cobra.Command{
		Use:   "weixin-login",
		Short: "Scan QR code in WeChat (Settings -> Plugins -> ClawBot) to link this machine",
		RunE: func(_ *cobra.Command, _ []string) error {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			defer cancel()
			qr, err := channel.FetchWeixinQRCode(ctx, wxBaseURL)
			if err != nil {
				return err
			}
			fmt.Printf("\nOpen WeChat -> Settings -> Plugins -> ClawBot and scan the QR code:\nQR URL: %s\n\nWaiting for scan...\n", qr.QRImageURL)
			for {
				st, err := channel.PollWeixinQRStatus(ctx, qr.BaseURL, qr.QRCode)
				if err != nil {
					return err
				}
				switch st.Status {
				case "confirmed":
					baseDir, err := config.BaseDir()
					if err != nil {
						return err
					}
					store := channel.NewConfigStore(baseDir)
					cfg, _ := store.Load()
					cfg.Weixin = channel.WeixinConfig{
						Enabled:  true,
						BaseURL:  st.BaseURL,
						BotToken: st.BotToken,
						BotID:    st.ILinkBotID,
						UserID:   st.ILinkUserID,
					}
					if err := store.Save(cfg); err != nil {
						return err
					}
					fmt.Printf("✅ WeChat ClawBot linked! (user=%s, bot=%s)\nCredentials stored locally in ~/.musedesk/channels.json.\n", st.ILinkUserID, st.ILinkBotID)
					return nil
				case "expired":
					return fmt.Errorf("QR code expired, please re-run `musedesk-node channels weixin-login`")
				case "scaned":
					fmt.Println("QR scanned on mobile — please tap Confirm in WeChat...")
				}
				time.Sleep(2 * time.Second)
			}
		},
	}
	wxCmd.Flags().StringVar(&wxBaseURL, "base-url", channel.DefaultWeixinBaseURL, "iLink API base URL")
	cmd.AddCommand(wxCmd)

	return cmd
}

func newVaultCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "vault",
		Short: "Zero-Knowledge E2EE cross-host working memory backup, restore & cloud sync",
	}

	var passphrase, outFile, inFile string

	pushCmd := &cobra.Command{
		Use:   "push",
		Short: "Encrypt local working memory with AES-256-GCM and upload ciphertext to MuseDesk server",
		RunE: func(_ *cobra.Command, _ []string) error {
			cfg, err := config.Load()
			if err != nil {
				return err
			}
			baseDir, err := config.BaseDir()
			if err != nil {
				return err
			}
			orch := orchestrator.New(cfg.HostID, filepath.Join(baseDir, "data"), cfg.DefaultWorkspace, nil, nil, nil)
			defer orch.Close()
			orch.ConfigureSyncEndpoint(cfg.ServerURL, cfg.HostName, cfg.DeviceToken)
			env, size, err := orch.PushVaultToCloud(context.Background(), passphrase, true, nil)
			if err != nil {
				return err
			}
			fmt.Printf("✅ Encrypted E2EE vault pushed (%d KB)\n   Agents=%d Threads=%d Messages=%d Docs=%d Memory=%d Schedules=%d\n",
				(size+1023)/1024, env.Stats.Agents, env.Stats.Threads, env.Stats.Messages, env.Stats.Docs, env.Stats.MemoryItems, env.Stats.Schedules)
			return nil
		},
	}
	pushCmd.Flags().StringVarP(&passphrase, "passphrase", "p", "", "E2EE sync passphrase (never sent to server)")

	pullCmd := &cobra.Command{
		Use:   "pull",
		Short: "Download ciphertext from MuseDesk server, decrypt locally, and smart-merge into this host",
		RunE: func(_ *cobra.Command, _ []string) error {
			cfg, err := config.Load()
			if err != nil {
				return err
			}
			baseDir, err := config.BaseDir()
			if err != nil {
				return err
			}
			orch := orchestrator.New(cfg.HostID, filepath.Join(baseDir, "data"), cfg.DefaultWorkspace, nil, nil, nil)
			defer orch.Close()
			orch.ConfigureSyncEndpoint(cfg.ServerURL, cfg.HostName, cfg.DeviceToken)
			rep, env, err := orch.PullVaultFromCloud(context.Background(), passphrase, true)
			if err != nil {
				return err
			}
			fmt.Printf("✅ Restored E2EE vault from %s\n   Agents=%d Threads=%d +Messages=%d Docs=%d Memory=%d RemappedRepos=%d\n",
				env.SourceHost, rep.AgentsMerged, rep.ThreadsMerged, rep.MessagesAdded, rep.DocsMerged, rep.MemoryItemsMerged, rep.WorkspacesRemapped)
			return nil
		},
	}
	pullCmd.Flags().StringVarP(&passphrase, "passphrase", "p", "", "E2EE sync passphrase")

	exportCmd := &cobra.Command{
		Use:   "export",
		Short: "Export an offline AES-256-GCM encrypted .mdvault file",
		RunE: func(_ *cobra.Command, _ []string) error {
			baseDir, err := config.BaseDir()
			if err != nil {
				return err
			}
			orch := orchestrator.New("local", filepath.Join(baseDir, "data"), filepath.Join(baseDir, "general"), nil, nil, nil)
			defer orch.Close()
			payload, err := orch.BuildVaultPayload()
			if err != nil {
				return err
			}
			env, err := syncvault.Seal(payload, passphrase)
			if err != nil {
				return err
			}
			raw, _ := json.MarshalIndent(env, "", "  ")
			if outFile == "" {
				outFile = "musedesk-memory.mdvault"
			}
			if err := os.WriteFile(outFile, raw, 0o600); err != nil {
				return err
			}
			fmt.Printf("✅ Exported encrypted vault to %s (%d KB)\n", outFile, (len(raw)+1023)/1024)
			return nil
		},
	}
	exportCmd.Flags().StringVarP(&passphrase, "passphrase", "p", "", "E2EE encryption passphrase")
	exportCmd.Flags().StringVarP(&outFile, "out", "o", "musedesk-memory.mdvault", "Output .mdvault path")

	importCmd := &cobra.Command{
		Use:   "import",
		Short: "Decrypt an offline .mdvault file and smart-merge into this host",
		RunE: func(_ *cobra.Command, _ []string) error {
			raw, err := os.ReadFile(inFile)
			if err != nil {
				return err
			}
			var env syncvault.VaultEnvelope
			if err := json.Unmarshal(raw, &env); err != nil {
				return err
			}
			payload, err := syncvault.Open(&env, passphrase)
			if err != nil {
				return err
			}
			baseDir, err := config.BaseDir()
			if err != nil {
				return err
			}
			orch := orchestrator.New("local", filepath.Join(baseDir, "data"), filepath.Join(baseDir, "general"), nil, nil, nil)
			defer orch.Close()
			rep, err := orch.ImportVaultPayload(nil, payload)
			if err != nil {
				return err
			}
			fmt.Printf("✅ Imported vault from %s (Agents=%d Threads=%d +Messages=%d Docs=%d Memory=%d RemappedRepos=%d)\n",
				env.SourceHost, rep.AgentsMerged, rep.ThreadsMerged, rep.MessagesAdded, rep.DocsMerged, rep.MemoryItemsMerged, rep.WorkspacesRemapped)
			return nil
		},
	}
	importCmd.Flags().StringVarP(&passphrase, "passphrase", "p", "", "E2EE decryption passphrase")
	importCmd.Flags().StringVarP(&inFile, "in", "i", "musedesk-memory.mdvault", "Input .mdvault path")

	cmd.AddCommand(pushCmd, pullCmd, exportCmd, importCmd)
	return cmd
}
