package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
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
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/memorymcp"
	"github.com/musedesk/musedesk/node/internal/orchestrator"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/syncvault"
	"github.com/musedesk/musedesk/node/internal/upgrade"
	"github.com/spf13/cobra"
)

const version = "0.6.6"

const defaultUpgradeServerURL = "https://musedesk.cc"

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
		newUnbindCmd(),
		newUpgradeCmd(),
		newRestoreCmd(),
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

			drvs := buildDrivers()
			fmt.Fprintf(cmd.OutOrStdout(), "MuseDesk Node Doctor v%s (%s/%s)\n\n", version, runtime.GOOS, runtime.GOARCH)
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
				fmt.Fprintf(cmd.OutOrStdout(), "- %-12s installed=%-5v loggedIn=%-5v version=%q bin=%s\n", id, st.Installed, st.LoggedIn, ver, bin)
				if st.Installed {
					if q, err := drvs[id].Quota(ctx); err == nil && q != nil && len(q.Buckets) > 0 {
						for _, b := range q.Buckets {
							fmt.Fprintf(cmd.OutOrStdout(), "    quota(%s): used=%.0f%% estimated=%v resetsAt=%v\n", b.Window, b.UsedPercent, b.Estimated, ptrStr(b.ResetsAt))
						}
					}
				}
			}
			if baseDir, err := config.BaseDir(); err == nil {
				engStore := config.NewEngineConfigStore(baseDir)
				if ef, err := engStore.Load(); err == nil && ef != nil && len(ef.Engines) > 0 {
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
						fmt.Fprintf(cmd.OutOrStdout(), "\nCustom API Engines (%d, ~/.musedesk/engines.json):\n", len(apiEngines))
						for _, ce := range apiEngines {
							keyDesc := ce.APIKeyPreview
							if keyDesc == "" {
								keyDesc = "none"
							}
							fmt.Fprintf(cmd.OutOrStdout(), "- %-14s kind=%-13s enabled=%-5v model=%q key=%s\n", ce.ID, ce.Kind, ce.Enabled, ce.Model, keyDesc)
						}
					}
					if len(pluginEngines) > 0 {
						fmt.Fprintf(cmd.OutOrStdout(), "\nPlugin CLI Engines (%d, ~/.musedesk/engines.json):\n", len(pluginEngines))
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
							fmt.Fprintf(cmd.OutOrStdout(), "- %s (%s): command=%s · status=%s · env=%d key(s)\n", pub.DisplayName, pub.ID, pub.Command, statusDesc, len(pub.EnvKeys))
						}
					}
				}
			}
			if hub, err := skillhub.NewDefault(); err == nil {
				sks := hub.List()
				fmt.Fprintf(cmd.OutOrStdout(), "\nDiscovered %d local skills across ~/.agents, ~/.claude, ~/.codex\n", len(sks))
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&exportPath, "export", "", "Export redacted diagnostics JSON to stdout ('-') or a 0600 file path")
	cmd.Flags().Lookup("export").NoOptDefVal = "-"
	return cmd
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
		engStore := config.NewEngineConfigStore(baseDir)
		if ef, err := engStore.Load(); err == nil && ef != nil {
			for _, raw := range ef.Engines {
				if strings.TrimSpace(raw.APIKey) != "" {
					knownSecrets = append(knownSecrets, strings.TrimSpace(raw.APIKey))
				}
				for _, v := range raw.Env {
					if strings.TrimSpace(v) != "" && !strings.HasPrefix(strings.TrimSpace(v), "$") {
						knownSecrets = append(knownSecrets, strings.TrimSpace(v))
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
				if pub.Kind == protocol.EngineKindAPIOpenAI || pub.Kind == protocol.EngineKindAPIAnthropic {
					item.Installed = true
					if pub.HasAPIKey {
						item.APIKeyStatus = "configured"
					} else {
						item.APIKeyStatus = "none"
					}
					item.Ready = pub.Enabled && pub.HasAPIKey && !pub.EnvVarMissing
				} else if pub.Kind == protocol.EngineKindPluginCLI {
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
		}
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
	fmt.Fprintf(cmd.OutOrStdout(), "Redacted diagnostics saved to %s (0600)\n", diagnostics.RedactPaths(target))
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

type pairOptions struct {
	ServerURL     string
	Code          string
	Name          string
	Workspace     string
	NoStart       bool
	Force         bool
	ArchiveData   bool
	HTTPClient    *http.Client
	DetectEngines func(ctx context.Context) []map[string]any
	StartDaemon   func(cfg *config.NodeConfig, heldLock *config.InstanceLock) error
	Getwd         func() (string, error)
	Out           io.Writer
	Now           func() time.Time
}

func detectLocalEnginesForPair(ctx context.Context) []map[string]any {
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
	return engines
}

func runPair(opts pairOptions) error {
	serverURL := strings.TrimRight(strings.TrimSpace(opts.ServerURL), "/")
	code := strings.TrimSpace(opts.Code)
	if serverURL == "" || code == "" {
		return fmt.Errorf("--server and --code are required")
	}

	out := opts.Out
	if out == nil {
		out = os.Stdout
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	httpClient := opts.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 20 * time.Second}
	}
	detectFn := opts.DetectEngines
	if detectFn == nil {
		detectFn = detectLocalEnginesForPair
	}
	startFn := opts.StartDaemon
	if startFn == nil {
		startFn = startDaemon
	}

	baseDir, err := config.BaseDir()
	if err != nil {
		return err
	}

	// Acquire the single-instance lock before reading/modifying binding state
	// or sending a claim request so a running daemon can never be raced.
	lock, err := config.AcquireInstanceLock(baseDir, "pair", "")
	if err != nil {
		return err
	}
	handedOff := false
	defer func() {
		if !handedOff {
			_ = lock.Release()
		}
	}()

	existingCfg, loadErr := config.Load()
	var prevCfg *config.NodeConfig
	if loadErr == nil {
		prevCfg = existingCfg
		if config.HasActiveBinding(existingCfg) && !opts.Force {
			return fmt.Errorf(
				"If you only wanted to UPGRADE musedesk-node, the binary is already installed — DO NOT run 'musedesk-node unbind'. Simply restart with 'musedesk-node start' (or run 'musedesk-node upgrade' next time).\n\n"+
					"This machine is already paired (hostId=%s, server=%s, home=%s).\n"+
					"Only if you intentionally want to switch accounts or servers:\n"+
					"  1. Run `musedesk-node unbind` (revokes the cloud host binding; local data is kept in place by default)\n"+
					"  2. Re-run `musedesk-node pair --server %s --code <CODE>`\n"+
					"Or pass `--force` for same-account in-place re-pairing (cross-account bindings are still blocked by the server with HTTP 409 until unbound).",
				existingCfg.HostID, existingCfg.ServerURL, baseDir, serverURL,
			)
		}
	}

	fp, err := config.ComputeInstanceFingerprint(baseDir)
	if err != nil {
		return fmt.Errorf("compute instance fingerprint: %w", err)
	}

	hostName := strings.TrimSpace(opts.Name)
	if hostName == "" {
		h, _ := os.Hostname()
		hostName = strings.TrimSuffix(h, ".local")
		if hostName == "" {
			hostName = "My Host"
		}
	}
	getwdFn := opts.Getwd
	if getwdFn == nil {
		getwdFn = os.Getwd
	}
	ws := strings.TrimSpace(opts.Workspace)
	if ws == "" {
		ws, _ = getwdFn()
	}
	if !isExistingDir(ws) {
		origWS := strings.TrimSpace(ws)
		fallback := filepath.Join(baseDir, "general")
		_ = os.MkdirAll(fallback, 0o755)
		if origWS == "" {
			fmt.Fprintf(out, "Notice: current directory is unavailable; using %s as defaultWorkspace\n", fallback)
		} else {
			fmt.Fprintf(out, "Notice: directory %q is unavailable; using %s as defaultWorkspace\n", origWS, fallback)
		}
		ws = fallback
	}

	cfg := &config.NodeConfig{
		ServerURL:        serverURL,
		HostName:         hostName,
		DefaultWorkspace: ws,
	}
	if err := config.EnsureKeypair(cfg); err != nil {
		return fmt.Errorf("keygen: %w", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	engines := detectFn(ctx)
	cancel()

	kind := "linux"
	if runtime.GOOS == "darwin" {
		kind = "mac"
	} else if runtime.GOOS == "windows" {
		kind = "windows"
	}

	payload, _ := json.Marshal(map[string]any{
		"code":                code,
		"name":                cfg.HostName,
		"kind":                kind,
		"os":                  runtime.GOOS,
		"arch":                runtime.GOARCH,
		"publicKey":           cfg.PublicKeyHex,
		"nodeVersion":         version,
		"instanceFingerprint": fp,
		"engines":             engines,
	})
	req, err := http.NewRequest(http.MethodPost, cfg.ServerURL+"/api/hosts/claim", bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("build claim request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("claim request failed: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusCreated {
		if resp.StatusCode == http.StatusConflict {
			var errResp struct {
				Error   string `json:"error"`
				Message string `json:"message"`
			}
			if json.Unmarshal(body, &errResp) == nil && errResp.Error == "host_already_bound_to_another_account" {
				return fmt.Errorf(
					"pairing rejected (HTTP 409 host_already_bound_to_another_account): this machine instance is already bound to another MuseDesk account. Unbind it from the previous account in the web console or run 'musedesk-node unbind' on this machine first.",
				)
			}
		}
		return fmt.Errorf("claim rejected (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var res struct {
		HostID       string `json:"hostId"`
		DeviceToken  string `json:"deviceToken"`
		AccountScope string `json:"accountScope"`
	}
	if err := json.Unmarshal(body, &res); err != nil || strings.TrimSpace(res.HostID) == "" || strings.TrimSpace(res.DeviceToken) == "" {
		return fmt.Errorf("unexpected claim response: %s", strings.TrimSpace(string(body)))
	}
	cfg.HostID = strings.TrimSpace(res.HostID)
	cfg.DeviceToken = strings.TrimSpace(res.DeviceToken)
	cfg.AccountScope = strings.TrimSpace(res.AccountScope)

	dataDir := filepath.Join(baseDir, "data")
	hasData, err := config.HasUserData(dataDir)
	if err != nil {
		return fmt.Errorf("inspect local data directory: %w", err)
	}
	existingOwner, _ := config.LoadDataOwner(dataDir)
	shouldArchive, reason := config.ShouldArchiveOnPair(
		hasData,
		existingOwner,
		prevCfg,
		cfg.ServerURL,
		cfg.HostID,
		cfg.AccountScope,
		opts.ArchiveData,
	)
	if shouldArchive {
		labelHostID := ""
		if existingOwner != nil && strings.TrimSpace(existingOwner.HostID) != "" {
			labelHostID = existingOwner.HostID
		} else if prevCfg != nil && strings.TrimSpace(prevCfg.HostID) != "" {
			labelHostID = prevCfg.HostID
		}
		archivedPath, aerr := config.ArchiveDataDir(baseDir, labelHostID, nowFn())
		if aerr != nil {
			return fmt.Errorf("archive previous local data before switching binding: %w", aerr)
		}
		if archivedPath != "" {
			fmt.Fprintf(out, "Archived previous local data to %s (reason: %s)\n", archivedPath, reason)
		}
	}

	if err := config.SaveDataOwner(dataDir, &config.DataOwner{
		ServerURL:    cfg.ServerURL,
		HostID:       cfg.HostID,
		AccountScope: cfg.AccountScope,
		UpdatedAt:    nowFn().UnixMilli(),
	}); err != nil {
		return fmt.Errorf("save data ownership metadata: %w", err)
	}
	if err := config.Save(cfg); err != nil {
		return fmt.Errorf("save config: %w", err)
	}

	slog.Info("paired successfully", "hostId", cfg.HostID, "name", cfg.HostName, "server", cfg.ServerURL)
	if runtime.GOOS == "windows" {
		fmt.Fprintln(out, `Tip: Run "musedesk-node service install" to keep MuseDesk running silently in the background on sign-in.`)
	}
	if opts.NoStart {
		fmt.Fprintf(out, "Paired successfully (hostId=%s, server=%s, home=%s)\n", cfg.HostID, cfg.ServerURL, baseDir)
		return nil
	}
	handedOff = true
	return startFn(cfg, lock)
}

func newPairCmd() *cobra.Command {
	var serverURL, code, name, workspace string
	var noStart, force, archiveData bool

	cmd := &cobra.Command{
		Use:   "pair",
		Short: "Pair this machine with a MuseDesk server using an 8-character pairing code",
		RunE: func(_ *cobra.Command, _ []string) error {
			return runPair(pairOptions{
				ServerURL:   serverURL,
				Code:        code,
				Name:        name,
				Workspace:   workspace,
				NoStart:     noStart,
				Force:       force,
				ArchiveData: archiveData,
				Out:         os.Stdout,
			})
		},
	}

	cmd.Flags().StringVar(&serverURL, "server", "", "MuseDesk server URL (e.g. https://musedesk.cc)")
	cmd.Flags().StringVar(&code, "code", "", "8-character pairing code from web console")
	cmd.Flags().StringVar(&name, "name", "", "Display name for this host")
	cmd.Flags().StringVar(&workspace, "workspace", "", "Default workspace directory")
	cmd.Flags().BoolVar(&noStart, "no-start", false, "Exit after pairing without starting daemon")
	cmd.Flags().BoolVar(&force, "force", false, "Allow overwriting an existing node.json binding in place")
	cmd.Flags().BoolVar(&archiveData, "archive-data", false, "Archive existing local data directory and start with a clean database")
	return cmd
}

func isInteractiveReader(r io.Reader) bool {
	f, ok := r.(*os.File)
	if !ok || f == nil {
		return false
	}
	return isTerminalFile(f)
}

func confirmAction(
	in io.Reader,
	out io.Writer,
	isInteractive func(io.Reader) bool,
	yes bool,
	summary string,
	prompt string,
	cancelMsg string,
	nonTTYErrMsg string,
) (bool, error) {
	if out == nil {
		out = os.Stdout
	}
	if strings.TrimSpace(summary) != "" {
		if !strings.HasSuffix(summary, "\n") {
			summary += "\n"
		}
		fmt.Fprint(out, summary)
	}
	if yes {
		return true, nil
	}
	if in == nil {
		in = os.Stdin
	}
	if isInteractive == nil {
		isInteractive = isInteractiveReader
	}
	if !isInteractive(in) {
		return false, errors.New(nonTTYErrMsg)
	}
	fmt.Fprint(out, prompt)
	line, err := bufio.NewReader(in).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return false, fmt.Errorf("read confirmation input: %w", err)
	}
	ans := strings.TrimSpace(line)
	if strings.EqualFold(ans, "y") || strings.EqualFold(ans, "yes") {
		return true, nil
	}
	if strings.TrimSpace(cancelMsg) != "" {
		fmt.Fprintln(out, cancelMsg)
	}
	return false, nil
}

type unbindOptions struct {
	ArchiveData   bool
	KeepData      bool
	Yes           bool
	LocalOnly     bool
	HTTPClient    *http.Client
	In            io.Reader
	IsInteractive func(io.Reader) bool
	Out           io.Writer
	Now           func() time.Time
}

func runUnbind(opts unbindOptions) error {
	if opts.KeepData && opts.ArchiveData {
		return fmt.Errorf("--keep-data and --archive-data cannot be used together")
	}

	out := opts.Out
	if out == nil {
		out = os.Stdout
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	httpClient := opts.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 15 * time.Second}
	}

	baseDir, err := config.BaseDir()
	if err != nil {
		return err
	}

	lock, err := config.AcquireInstanceLock(baseDir, "unbind", "")
	if err != nil {
		return err
	}
	defer lock.Release()

	cfg, err := config.Load()
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			fmt.Fprintf(out, "This machine is not currently paired (%s not found).\n", filepath.Join(baseDir, "node.json"))
			return nil
		}
		return fmt.Errorf("load %s: %w", filepath.Join(baseDir, "node.json"), err)
	}
	if !config.HasActiveBinding(cfg) {
		fmt.Fprintf(out, "This machine is not currently paired (%s has no active binding).\n", filepath.Join(baseDir, "node.json"))
		return nil
	}
	_ = lock.UpdateMeta("unbind", cfg.HostID)

	dataDir := filepath.Join(baseDir, "data")
	dataPolicy := fmt.Sprintf("KEEP in place (%s)", dataDir)
	if opts.ArchiveData {
		dataPolicy = fmt.Sprintf("ARCHIVE to %s", filepath.Join(baseDir, "archive"))
	}
	summary := fmt.Sprintf(
		"About to unbind this machine:\n"+
			"  hostId: %s\n"+
			"  server: %s\n"+
			"  data:   %s\n"+
			"If you only wanted to upgrade musedesk-node, cancel now and run 'musedesk-node upgrade' instead.\n",
		cfg.HostID, cfg.ServerURL, dataPolicy,
	)
	confirmed, err := confirmAction(
		opts.In,
		out,
		opts.IsInteractive,
		opts.Yes,
		summary,
		"Proceed with unbind? [y/N]: ",
		"Unbind cancelled. No changes were made.",
		"refusing to unbind in non-interactive mode without --yes/-y; re-run with 'musedesk-node unbind --yes'",
	)
	if err != nil {
		return err
	}
	if !confirmed {
		return nil
	}

	remoteStatus := "skipped (--local-only)"
	if !opts.LocalOnly {
		serverBase := strings.TrimRight(strings.TrimSpace(cfg.ServerURL), "/")
		if serverBase == "" {
			return fmt.Errorf("remote unbind failed (missing serverUrl in node.json); remove this host in the web console or re-run 'musedesk-node unbind --local-only --yes' to clear local state only")
		}
		req, err := http.NewRequest(http.MethodPost, serverBase+"/api/hosts/unbind", bytes.NewReader([]byte("{}")))
		if err != nil {
			return fmt.Errorf("build remote unbind request: %w", err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Host-ID", cfg.HostID)
		req.Header.Set("Authorization", "Bearer "+cfg.DeviceToken)

		resp, err := httpClient.Do(req)
		if err != nil {
			return fmt.Errorf("remote unbind failed (%w); remove this host in the web console or re-run 'musedesk-node unbind --local-only --yes' to clear local state only", err)
		}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()

		switch resp.StatusCode {
		case http.StatusOK, http.StatusNoContent:
			remoteStatus = "revoked"
		case http.StatusUnauthorized:
			remoteStatus = "already_unbound_or_revoked"
		default:
			return fmt.Errorf(
				"remote unbind failed (HTTP %d: %s); remove this host in the web console or re-run 'musedesk-node unbind --local-only --yes' to clear local state only",
				resp.StatusCode, strings.TrimSpace(string(body)),
			)
		}
	}

	archivedPath := ""
	if opts.ArchiveData {
		var aerr error
		archivedPath, aerr = config.ArchiveDataDir(baseDir, cfg.HostID, nowFn())
		if aerr != nil {
			return fmt.Errorf("archive local data directory: %w", aerr)
		}
	} else {
		hasData, herr := config.HasUserData(dataDir)
		if herr != nil {
			return fmt.Errorf("inspect local data directory: %w", herr)
		}
		if hasData {
			// Security invariant: unconditionally refresh data/.owner BEFORE deleting node.json
			// so subsequent cross-account or cross-server pairing is guaranteed to archive prior data.
			if serr := config.SaveDataOwner(dataDir, &config.DataOwner{
				ServerURL:    cfg.ServerURL,
				HostID:       cfg.HostID,
				AccountScope: cfg.AccountScope,
				UpdatedAt:    nowFn().UnixMilli(),
			}); serr != nil {
				return fmt.Errorf("record data ownership metadata before removing node.json: %w", serr)
			}
		}
	}

	if err := config.Remove(); err != nil {
		return fmt.Errorf("remove node.json: %w", err)
	}

	fmt.Fprintf(out, "Unbound hostId=%s server=%s (remote=%s)\n", cfg.HostID, cfg.ServerURL, remoteStatus)
	if !opts.ArchiveData {
		fmt.Fprintf(out, "Local data kept in %s. Re-pairing with the same account will seamlessly keep your history; pairing with a different account or server will automatically archive it for isolation.\n", dataDir)
	} else if archivedPath != "" {
		fmt.Fprintf(out, "Archived local data to %s\nTo restore later, run: musedesk-node restore %s\n", archivedPath, filepath.Base(archivedPath))
	} else {
		fmt.Fprintf(out, "No local user data needed archiving in %s\n", dataDir)
	}
	return nil
}

func newUnbindCmd() *cobra.Command {
	var archiveData, keepData, yes, localOnly bool

	cmd := &cobra.Command{
		Use:   "unbind",
		Short: "Revoke this host binding on the server and remove node.json (keeps local data in place by default)",
		RunE: func(_ *cobra.Command, _ []string) error {
			return runUnbind(unbindOptions{
				ArchiveData: archiveData,
				KeepData:    keepData,
				Yes:         yes,
				LocalOnly:   localOnly,
				In:          os.Stdin,
				Out:         os.Stdout,
			})
		},
	}

	cmd.Flags().BoolVar(&archiveData, "archive-data", false, "Archive local data directory into archive/ and start clean")
	cmd.Flags().BoolVarP(&yes, "yes", "y", false, "Skip interactive confirmation prompt")
	cmd.Flags().BoolVar(&keepData, "keep-data", false, "Deprecated no-op (local data is now kept in place by default; cannot be combined with --archive-data)")
	cmd.Flags().BoolVar(&localOnly, "local-only", false, "Skip remote server revocation and clear only local binding state")
	return cmd
}

type upgradeOptions struct {
	ServerURL      string
	CurrentVersion string
	ExePath        string
	GOOS           string
	GOARCH         string
	CheckOnly      bool
	Force          bool
	HTTPClient     *http.Client
	Out            io.Writer
	PrepareBinary  func(ctx context.Context, binPath, goos string) error
	RunSmokeTest   func(ctx context.Context, binPath, expectedVersion string) error
	ReplaceBinary  func(exePath, tmpPath string) error
}

func resolveUpgradeServerURL(explicit string) string {
	if s := strings.TrimRight(strings.TrimSpace(explicit), "/"); s != "" {
		return s
	}
	if cfg, err := config.Load(); err == nil && cfg != nil {
		if s := strings.TrimRight(strings.TrimSpace(cfg.ServerURL), "/"); s != "" {
			return s
		}
	}
	return defaultUpgradeServerURL
}

func runUpgrade(opts upgradeOptions) error {
	out := opts.Out
	if out == nil {
		out = os.Stdout
	}
	curVer := strings.TrimSpace(opts.CurrentVersion)
	if curVer == "" {
		curVer = version
	}
	serverURL := resolveUpgradeServerURL(opts.ServerURL)
	baseDir, _ := config.BaseDir()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	if opts.CheckOnly {
		res, err := upgrade.Check(ctx, upgrade.CheckConfig{
			ServerURL:      serverURL,
			CurrentVersion: curVer,
			GOOS:           opts.GOOS,
			GOARCH:         opts.GOARCH,
			HTTPClient:     opts.HTTPClient,
		})
		if err != nil {
			return err
		}
		fmt.Fprintf(out, "Current version: v%s\nLatest version:  v%s (server: %s)\n", res.CurrentVersion, res.LatestVersion, res.ServerURL)
		if res.UpdateAvailable {
			fmt.Fprintln(out, "Update available. Run 'musedesk-node upgrade' to upgrade in place (preserves node.json and local data).")
		} else {
			fmt.Fprintln(out, "musedesk-node is already up to date.")
		}
		return nil
	}

	lastStage := ""
	res, err := upgrade.InstallInPlace(ctx, upgrade.InPlaceConfig{
		ServerURL:      serverURL,
		CurrentVersion: curVer,
		ExePath:        opts.ExePath,
		GOOS:           opts.GOOS,
		GOARCH:         opts.GOARCH,
		Force:          opts.Force,
		HTTPClient:     opts.HTTPClient,
		PrepareBinary:  opts.PrepareBinary,
		RunSmokeTest:   opts.RunSmokeTest,
		ReplaceBinary:  opts.ReplaceBinary,
		OnProgress: func(ev upgrade.ProgressEvent) {
			if ev.Stage != "" && ev.Stage != lastStage && ev.Stage != "failed" {
				lastStage = ev.Stage
				if strings.TrimSpace(ev.Message) != "" {
					fmt.Fprintf(out, "[%s] %s\n", ev.Stage, ev.Message)
				}
			}
		},
	})
	if err != nil {
		return err
	}

	if res.AlreadyUpToDate {
		displayVer := res.PreviousVersion
		if displayVer == "" {
			displayVer = res.TargetVersion
		}
		fmt.Fprintf(out, "musedesk-node v%s is already up to date (server: %s, latest: v%s).\nExisting binding (node.json) and local data (data/) were not modified.\n", displayVer, res.ServerURL, res.TargetVersion)
		return nil
	}

	fmt.Fprintf(out, "Upgraded musedesk-node v%s -> v%s at %s\n", res.PreviousVersion, res.TargetVersion, res.ExePath)
	fmt.Fprintln(out, "Existing binding (node.json) and all local history (data/) were preserved untouched.")

	running, holder := config.ProbeInstanceLock(baseDir)
	if running {
		if holder != nil && holder.PID > 0 {
			cmdLabel := strings.TrimSpace(holder.Command)
			if cmdLabel == "" {
				cmdLabel = "start"
			}
			fmt.Fprintf(out, "Detected running musedesk-node daemon (pid=%d, command=%s).\n", holder.PID, cmdLabel)
		} else {
			fmt.Fprintln(out, "Detected running musedesk-node daemon.")
		}
		fmt.Fprintf(out, "Next step: restart the running musedesk-node daemon (press Ctrl+C and run 'musedesk-node start', or restart your background service) for v%s to take effect.\n", res.TargetVersion)
	} else {
		fmt.Fprintln(out, "Next step: run 'musedesk-node start' to launch the updated daemon.")
	}
	return nil
}

func newUpgradeCmd() *cobra.Command {
	var checkOnly, force bool
	var serverURL string

	cmd := &cobra.Command{
		Use:     "upgrade",
		Aliases: []string{"update"},
		Short:   "Download, verify, and upgrade musedesk-node in place without touching node.json or local data",
		RunE: func(_ *cobra.Command, _ []string) error {
			return runUpgrade(upgradeOptions{
				ServerURL: serverURL,
				CheckOnly: checkOnly,
				Force:     force,
				Out:       os.Stdout,
			})
		},
	}

	cmd.Flags().BoolVar(&checkOnly, "check", false, "Only check for available updates without downloading or replacing the binary")
	cmd.Flags().StringVar(&serverURL, "server", "", "Override server URL (defaults to serverUrl in node.json or https://musedesk.cc)")
	cmd.Flags().BoolVar(&force, "force", false, "Force re-downloading and replacing even when already on the latest version")
	return cmd
}

type restoreOptions struct {
	ArchiveName   string
	List          bool
	Latest        bool
	Yes           bool
	In            io.Reader
	IsInteractive func(io.Reader) bool
	Out           io.Writer
	Now           func() time.Time
}

func formatBytesHuman(n int64) string {
	switch {
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MiB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.1f KiB", float64(n)/(1<<10))
	default:
		return fmt.Sprintf("%d B", n)
	}
}

func runRestore(opts restoreOptions) error {
	out := opts.Out
	if out == nil {
		out = os.Stdout
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}

	baseDir, err := config.BaseDir()
	if err != nil {
		return err
	}

	name := strings.TrimSpace(opts.ArchiveName)
	if opts.List && (name != "" || opts.Latest) {
		return fmt.Errorf("--list cannot be combined with an archive name or --latest")
	}
	if name != "" && opts.Latest {
		return fmt.Errorf("cannot specify both an archive name and --latest")
	}

	// Read-only list mode: does not acquire node.lock.
	if opts.List || (name == "" && !opts.Latest) {
		entries, err := config.ListArchives(baseDir)
		if err != nil {
			return err
		}
		if len(entries) == 0 {
			fmt.Fprintf(out, "No archived data directories found in %s.\n", filepath.Join(baseDir, "archive"))
			return nil
		}
		fmt.Fprintf(out, "Archived data directories in %s:\n", filepath.Join(baseDir, "archive"))
		for _, e := range entries {
			dbDesc := "no node.db"
			if e.HasNodeDB {
				dbDesc = fmt.Sprintf("node.db %s", formatBytesHuman(e.NodeDBBytes))
			}
			hostDesc := "-"
			if e.Owner != nil && strings.TrimSpace(e.Owner.HostID) != "" {
				hostDesc = e.Owner.HostID
			}
			fmt.Fprintf(out, "  - %-36s  %s  %-9s  %-18s  hostId=%s\n",
				e.Name, e.ModTime.UTC().Format("2006-01-02 15:04:05Z"), formatBytesHuman(e.SizeBytes), dbDesc, hostDesc)
		}
		fmt.Fprintln(out, "Run 'musedesk-node restore <archive-name>' or 'musedesk-node restore --latest' to restore.")
		return nil
	}

	// Restore mode: MUST hold node.lock so we never touch a live SQLite WAL.
	lock, err := config.AcquireInstanceLock(baseDir, "restore", "")
	if err != nil {
		return err
	}
	defer lock.Release()

	entry, err := config.ResolveArchiveTarget(baseDir, name, opts.Latest)
	if err != nil {
		return err
	}

	dataDir := filepath.Join(baseDir, "data")
	hasCurrent, err := config.HasUserData(dataDir)
	if err != nil {
		return fmt.Errorf("inspect current data directory: %w", err)
	}
	dbDesc := "no"
	if entry.HasNodeDB {
		dbDesc = fmt.Sprintf("yes (%s)", formatBytesHuman(entry.NodeDBBytes))
	}
	backupNote := "current data directory is empty (no backup needed)"
	if hasCurrent {
		backupNote = fmt.Sprintf("current data will be backed up first to %s/pre-restore-<timestamp>", filepath.Join(baseDir, "archive"))
	}
	summary := fmt.Sprintf(
		"About to restore archived local data:\n"+
			"  source:  %s\n"+
			"  node.db: %s\n"+
			"  target:  %s (%s)\n",
		entry.Name, dbDesc, dataDir, backupNote,
	)
	confirmed, err := confirmAction(
		opts.In,
		out,
		opts.IsInteractive,
		opts.Yes,
		summary,
		"Proceed with restore? [y/N]: ",
		"Restore cancelled. No changes were made.",
		"refusing to restore in non-interactive mode without --yes/-y; re-run with 'musedesk-node restore --yes ...'",
	)
	if err != nil {
		return err
	}
	if !confirmed {
		return nil
	}

	res, err := config.RestoreArchive(baseDir, entry.Name, nowFn())
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "Restored archive %s -> %s\n", res.RestoredFrom, res.RestoredPath)
	if res.BackupPath != "" {
		fmt.Fprintf(out, "Previous data backed up to %s\n", res.BackupPath)
	}
	fmt.Fprintln(out, "Next step: run 'musedesk-node start' to resume with the restored history.")
	return nil
}

func newRestoreCmd() *cobra.Command {
	var listOnly, latest, yes bool

	cmd := &cobra.Command{
		Use:   "restore [archive-name]",
		Short: "List or restore an archived local data directory into ~/.musedesk/data",
		Args:  cobra.MaximumNArgs(1),
		RunE: func(_ *cobra.Command, args []string) error {
			archName := ""
			if len(args) == 1 {
				archName = args[0]
			}
			return runRestore(restoreOptions{
				ArchiveName: archName,
				List:        listOnly,
				Latest:      latest,
				Yes:         yes,
				In:          os.Stdin,
				Out:         os.Stdout,
			})
		},
	}

	cmd.Flags().BoolVar(&listOnly, "list", false, "List available archived data directories")
	cmd.Flags().BoolVar(&latest, "latest", false, "Restore the most recently modified archive")
	cmd.Flags().BoolVarP(&yes, "yes", "y", false, "Skip interactive confirmation prompt")
	return cmd
}

func makeBeforeUpgradeRestart(stopBridge func(), closeOrch func() error, releaseLock func() error) func() error {
	return func() error {
		if stopBridge != nil {
			stopBridge()
		}
		var closeErr error
		if closeOrch != nil {
			closeErr = closeOrch()
		}
		if releaseLock != nil {
			if relErr := releaseLock(); relErr != nil {
				slog.Warn("release instance lock before upgrade restart failed", "err", relErr)
				if closeErr == nil {
					closeErr = relErr
				}
			}
		}
		return closeErr
	}
}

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
	} else {
		if uerr := lock.UpdateMeta("start", cfg.HostID); uerr != nil {
			slog.Warn("update instance lock metadata skipped", "err", uerr)
		}
	}
	defer lock.Release()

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
	orch.SetBeforeUpgradeRestart(makeBeforeUpgradeRestart(bridge.Stop, orch.Close, lock.Release))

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
