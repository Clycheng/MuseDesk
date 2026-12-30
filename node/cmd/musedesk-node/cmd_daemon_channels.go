package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/connector"
	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/orchestrator"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/syncvault"
	"github.com/spf13/cobra"
)

func newStartCmd() *cobra.Command {
	var workspace string
	cmd := &cobra.Command{
		Use:   "start",
		Short: "Start the persistent outbound daemon using ~/.musedesk/node.json",
		RunE: func(_ *cobra.Command, _ []string) error {
			cfg, err := config.Load()
			if err != nil {
				return fmt.Errorf("load node.json failed (run `musedesk-node pair` first): %w", err)
			}
			if strings.TrimSpace(workspace) != "" {
				cfg.DefaultWorkspace = strings.TrimSpace(workspace)
			}
			return startDaemon(cfg, nil)
		},
	}
	cmd.Flags().StringVar(&workspace, "workspace", "", "Override default workspace directory")
	return cmd
}

func prepareDaemonEnv(baseDir string, cfg *config.NodeConfig) {
	if exe, exeErr := os.Executable(); exeErr == nil {
		if rerr := cleanupOldBinary(exe); rerr != nil {
			slog.Warn("cleanup previous .old binary skipped", "err", rerr)
		}
	}
	if rerr := genesis.CleanupStaleTempDirs(filepath.Join(baseDir, "tmp", "genesis"), 30*time.Minute); rerr != nil {
		slog.Warn("cleanup stale genesis temp dirs skipped", "err", rerr)
	}
	generalDir := filepath.Join(baseDir, "general")
	_ = os.MkdirAll(generalDir, 0o755)
	if strings.TrimSpace(cfg.DefaultWorkspace) == "" || !isExistingDir(cfg.DefaultWorkspace) {
		if strings.TrimSpace(cfg.DefaultWorkspace) != "" {
			slog.Warn("configured defaultWorkspace no longer exists; falling back to general workspace",
				"previous", cfg.DefaultWorkspace, "fallback", generalDir)
		}
		cfg.DefaultWorkspace = generalDir
		if serr := config.Save(cfg); serr != nil {
			slog.Warn("persist repaired defaultWorkspace skipped", "err", serr)
		}
	}
}

func startDaemon(cfg *config.NodeConfig, heldLock *config.InstanceLock) error {
	baseDir, err := config.BaseDir()
	if err != nil {
		if heldLock != nil {
			_ = heldLock.Release()
		}
		return err
	}

	lock := heldLock
	if lock == nil {
		var lerr error
		lock, lerr = config.AcquireInstanceLock(baseDir, "start", cfg.HostID)
		if lerr != nil {
			return lerr
		}
	} else if uerr := lock.UpdateMeta("start", cfg.HostID); uerr != nil {
		slog.Warn("update instance lock metadata skipped", "err", uerr)
	}
	defer func() { _ = lock.Release() }()

	prepareDaemonEnv(baseDir, cfg)
	hub, _ := skillhub.NewDefault()
	if hub != nil {
		_ = hub.SyncAll()
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	var conn *connector.Connector
	orch := orchestrator.New(cfg.HostID, filepath.Join(baseDir, "data"), cfg.DefaultWorkspace, buildDrivers(), hub, func(env protocol.Envelope) {
		if conn != nil {
			conn.SendEnvelope(env)
		}
	})
	orch.SetNodeVersion(version)
	orch.EnsureDefaultSecretary()
	defer func() { _ = orch.Close() }()
	if err := orch.StartIPC(); err != nil {
		slog.Warn("failed to start local a2a ipc bridge", "err", err)
	}

	// Start local mobile IM Channel Bridge (WeChat ClawBot & Feishu WebSocket)
	bridge := channel.NewBridge(baseDir, orch, func(snapshot map[string]any) {
		if conn != nil {
			conn.SendEnvelope(protocol.Envelope{
				V: protocol.ProtocolVersion, ID: fmt.Sprintf("ch_%d", time.Now().UnixNano()),
				Type: "channels.status.result", HostID: cfg.HostID, TS: time.Now().UnixMilli(), Body: snapshot,
			})
		}
	})
	bridge.SetWebURL(cfg.ServerURL)
	orch.AttachChannelBridge(bridge)
	bridge.Start(ctx)
	defer bridge.Stop()
	orch.SetBeforeUpgradeRestart(makeBeforeUpgradeRestart(bridge.Stop, orch.Close, lock.Release))

	orch.StartScheduler(ctx)
	orch.StartMaintenanceScheduler(ctx)
	orch.ConfigureSyncEndpoint(cfg.ServerURL, cfg.HostName, cfg.DeviceToken)
	orch.StartAutoSyncLoop(ctx)

	go func() {
		stats := orch.RunHarvest(ctx)
		slog.Info("initial local harvest ready", "workspaces", stats.WorkspaceCount, "sessions", stats.SessionCount, "docs", stats.DocCount)
	}()

	conn = connector.New(cfg, func() {
		orch.ResetSyncThrottle()
		orch.RefreshQuotas(ctx, false)
	}, func(raw []byte) {
		orch.HandleIncoming(ctx, raw)
	})
	conn.SetOnRapidKick(func(reason string) { orch.EnableEmergencyLightSync(reason) })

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

func openVaultOrchestrator(withCloudConfig bool) (*orchestrator.Orchestrator, error) {
	baseDir, err := config.BaseDir()
	if err != nil {
		return nil, err
	}
	if !withCloudConfig {
		return orchestrator.New("local", filepath.Join(baseDir, "data"), filepath.Join(baseDir, "general"), nil, nil, nil), nil
	}
	cfg, err := config.Load()
	if err != nil {
		return nil, err
	}
	orch := orchestrator.New(cfg.HostID, filepath.Join(baseDir, "data"), cfg.DefaultWorkspace, nil, nil, nil)
	orch.ConfigureSyncEndpoint(cfg.ServerURL, cfg.HostName, cfg.DeviceToken)
	return orch, nil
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
			orch, err := openVaultOrchestrator(true)
			if err != nil {
				return err
			}
			defer func() { _ = orch.Close() }()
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
			orch, err := openVaultOrchestrator(true)
			if err != nil {
				return err
			}
			defer func() { _ = orch.Close() }()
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
			orch, err := openVaultOrchestrator(false)
			if err != nil {
				return err
			}
			defer func() { _ = orch.Close() }()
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
			orch, err := openVaultOrchestrator(false)
			if err != nil {
				return err
			}
			defer func() { _ = orch.Close() }()
			rep, err := orch.ImportVaultPayload(context.Background(), payload)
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
