package main

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/connector"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/orchestrator"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
)

const version = "0.1.0"

func buildDrivers() map[protocol.EngineID]driver.EngineDriver {
	return map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude:      driver.NewClaudeDriver(),
		protocol.EngineCodex:       driver.NewCodexDriver(),
		protocol.EngineAntigravity: driver.NewAntigravityDriver(),
	}
}

func main() {
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(1)
	}
	switch os.Args[1] {
	case "version", "--version", "-v":
		fmt.Printf("musedesk-node v%s (%s/%s)\n", version, runtime.GOOS, runtime.GOARCH)
	case "doctor":
		runDoctor()
	case "pair":
		runPair(os.Args[2:])
	case "start":
		runStart(os.Args[2:])
	case "skills":
		runSkills(os.Args[2:])
	default:
		printUsage()
		os.Exit(1)
	}
}

func printUsage() {
	fmt.Println(`musedesk-node — MuseDesk host daemon

Usage:
  musedesk-node doctor                                      Check local AI engines, quotas, and skills
  musedesk-node pair --server <URL> --code <CODE> [flags]   Pair this host and start connecting
  musedesk-node start [--workspace <DIR>]                   Start daemon using saved ~/.musedesk/node.json
  musedesk-node skills sync                                 Safely mount ~/.agents/skills across all 3 engines
  musedesk-node version                                     Show version`)
}

func runDoctor() {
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
	if hub, err := skillhub.NewDefault(); err == nil {
		sks := hub.List()
		fmt.Printf("\nDiscovered %d local skills across ~/.agents, ~/.claude, ~/.codex\n", len(sks))
	}
}

func runSkills(args []string) {
	hub, err := skillhub.NewDefault()
	if err != nil {
		log.Fatal(err)
	}
	if len(args) > 0 && args[0] == "sync" {
		if err := hub.SyncAll(); err != nil {
			log.Fatalf("sync skills: %v", err)
		}
		fmt.Printf("Synced shared skills hub at %s and updated %s\n", hub.SharedDir(), hub.AntigravitySkillsJSON())
		return
	}
	for _, sk := range hub.List() {
		fmt.Printf("- %-30s [%s]\n", sk.Name, strings.Join(sk.Mounted, ","))
	}
}

func runPair(args []string) {
	fs := flag.NewFlagSet("pair", flag.ExitOnError)
	serverURL := fs.String("server", "", "MuseDesk server URL (e.g. http://38.58.181.154:18320)")
	code := fs.String("code", "", "Pairing code from web UI (e.g. K7QM-4XD2)")
	name := fs.String("name", "", "Display name for this host")
	workspace := fs.String("workspace", "", "Default workspace directory")
	noStart := fs.Bool("no-start", false, "Exit after pairing without starting daemon")
	_ = fs.Parse(args)

	if strings.TrimSpace(*serverURL) == "" || strings.TrimSpace(*code) == "" {
		log.Fatal("--server and --code are required")
	}
	hostName := strings.TrimSpace(*name)
	if hostName == "" {
		h, _ := os.Hostname()
		hostName = strings.TrimSuffix(h, ".local")
		if hostName == "" {
			hostName = "My Host"
		}
	}
	ws := strings.TrimSpace(*workspace)
	if ws == "" {
		ws, _ = os.Getwd()
	}

	cfg := &config.NodeConfig{
		ServerURL:        strings.TrimRight(strings.TrimSpace(*serverURL), "/"),
		HostName:         hostName,
		DefaultWorkspace: ws,
	}
	if err := config.EnsureKeypair(cfg); err != nil {
		log.Fatalf("keygen: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	drvs := buildDrivers()
	var engines []map[string]any
	for _, id := range []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity} {
		st, _ := drvs[id].Detect(ctx)
		engines = append(engines, map[string]any{
			"engine":       st.Engine,
			"installed":    st.Installed,
			"version":      ptrStr(st.Version),
			"loggedIn":     st.LoggedIn,
			"accountLabel": ptrStr(st.AccountLabel),
		})
	}
	cancel()

	kind := "linux"
	if runtime.GOOS == "darwin" {
		kind = "mac"
	} else if runtime.GOOS == "windows" {
		kind = "windows"
	}

	payload, _ := json.Marshal(map[string]any{
		"code":      strings.TrimSpace(*code),
		"name":      cfg.HostName,
		"kind":      kind,
		"os":        runtime.GOOS,
		"arch":      runtime.GOARCH,
		"publicKey": cfg.PublicKeyHex,
		"engines":   engines,
	})
	resp, err := http.Post(cfg.ServerURL+"/api/hosts/claim", "application/json", bytes.NewReader(payload))
	if err != nil {
		log.Fatalf("claim request failed: %v", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusCreated {
		log.Fatalf("claim rejected (HTTP %d): %s", resp.StatusCode, string(body))
	}
	var res struct {
		HostID      string `json:"hostId"`
		DeviceToken string `json:"deviceToken"`
	}
	if err := json.Unmarshal(body, &res); err != nil || res.HostID == "" || res.DeviceToken == "" {
		log.Fatalf("unexpected claim response: %s", string(body))
	}
	cfg.HostID = res.HostID
	cfg.DeviceToken = res.DeviceToken
	if err := config.Save(cfg); err != nil {
		log.Fatalf("save config: %v", err)
	}
	log.Printf("paired successfully! hostId=%s name=%q server=%s", cfg.HostID, cfg.HostName, cfg.ServerURL)
	if *noStart {
		return
	}
	startDaemon(cfg)
}

func runStart(args []string) {
	fs := flag.NewFlagSet("start", flag.ExitOnError)
	workspace := fs.String("workspace", "", "Override default workspace directory")
	_ = fs.Parse(args)

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("load ~/.musedesk/node.json failed (run `musedesk-node pair` first): %v", err)
	}
	if strings.TrimSpace(*workspace) != "" {
		cfg.DefaultWorkspace = strings.TrimSpace(*workspace)
	}
	startDaemon(cfg)
}

func startDaemon(cfg *config.NodeConfig) {
	baseDir, err := config.BaseDir()
	if err != nil {
		log.Fatal(err)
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

	conn = connector.New(
		cfg,
		func() {
			// Push capabilities & live quotas on every connect
			engines := orch.DetectAll(ctx)
			conn.SendEnvelope(protocol.Envelope{
				V:      protocol.ProtocolVersion,
				ID:     fmt.Sprintf("cap_%d", time.Now().UnixNano()),
				Type:   "host.capabilities",
				HostID: cfg.HostID,
				TS:     time.Now().UnixMilli(),
				Body:   map[string]any{"engines": engines},
			})
			orch.RefreshQuotas(ctx)
		},
		func(raw []byte) {
			orch.HandleIncoming(ctx, raw)
		},
	)

	// Periodic real quota refresh every 60s
	go func() {
		t := time.NewTicker(60 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				orch.RefreshQuotas(ctx)
			}
		}
	}()

	log.Printf("starting musedesk-node v%s (host=%s workspace=%s)", version, cfg.HostName, cfg.DefaultWorkspace)
	if err := conn.Run(ctx); err != nil && ctx.Err() == nil {
		log.Fatalf("connector stopped: %v", err)
	}
}

func ptrStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
