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
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/spf13/cobra"
)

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

func resolvePairHostAndWorkspace(opts pairOptions, baseDir string, out io.Writer) (string, string) {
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
			_, _ = fmt.Fprintf(out, "Notice: current directory is unavailable; using %s as defaultWorkspace\n", fallback)
		} else {
			_, _ = fmt.Fprintf(out, "Notice: directory %q is unavailable; using %s as defaultWorkspace\n", origWS, fallback)
		}
		ws = fallback
	}
	return hostName, ws
}

func claimHostOnServer(
	httpClient *http.Client,
	cfg *config.NodeConfig,
	code, fp string,
	engines []map[string]any,
) (hostID, deviceToken, accountScope string, err error) {
	kind := "linux"
	switch runtime.GOOS {
	case "darwin":
		kind = "mac"
	case "windows":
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
		return "", "", "", fmt.Errorf("build claim request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := httpClient.Do(req)
	if err != nil {
		return "", "", "", fmt.Errorf("claim request failed: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusCreated {
		if resp.StatusCode == http.StatusConflict {
			var errResp struct {
				Error   string `json:"error"`
				Message string `json:"message"`
			}
			if json.Unmarshal(body, &errResp) == nil && errResp.Error == "host_already_bound_to_another_account" {
				return "", "", "", fmt.Errorf(
					"pairing rejected (HTTP 409 host_already_bound_to_another_account): this machine instance is already bound to another MuseDesk account; unbind it from the previous account in the web console or run 'musedesk-node unbind' on this machine first",
				)
			}
		}
		return "", "", "", fmt.Errorf("claim rejected (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var res struct {
		HostID       string `json:"hostId"`
		DeviceToken  string `json:"deviceToken"`
		AccountScope string `json:"accountScope"`
	}
	if err := json.Unmarshal(body, &res); err != nil || strings.TrimSpace(res.HostID) == "" || strings.TrimSpace(res.DeviceToken) == "" {
		return "", "", "", fmt.Errorf("unexpected claim response: %s", strings.TrimSpace(string(body)))
	}
	return strings.TrimSpace(res.HostID), strings.TrimSpace(res.DeviceToken), strings.TrimSpace(res.AccountScope), nil
}

func archivePriorDataOnPair(
	baseDir, dataDir string,
	prevCfg, cfg *config.NodeConfig,
	forceArchive bool,
	now time.Time,
	out io.Writer,
) error {
	hasData, err := config.HasUserData(dataDir)
	if err != nil {
		return fmt.Errorf("inspect local data directory: %w", err)
	}
	existingOwner, _ := config.LoadDataOwner(dataDir)
	shouldArchive, reason := config.ShouldArchiveOnPair(
		hasData, existingOwner, prevCfg, cfg.ServerURL, cfg.HostID, cfg.AccountScope, forceArchive,
	)
	if !shouldArchive {
		return nil
	}
	labelHostID := ""
	if existingOwner != nil && strings.TrimSpace(existingOwner.HostID) != "" {
		labelHostID = existingOwner.HostID
	} else if prevCfg != nil && strings.TrimSpace(prevCfg.HostID) != "" {
		labelHostID = prevCfg.HostID
	}
	archivedPath, aerr := config.ArchiveDataDir(baseDir, labelHostID, now)
	if aerr != nil {
		return fmt.Errorf("archive previous local data before switching binding: %w", aerr)
	}
	if archivedPath != "" {
		_, _ = fmt.Fprintf(out, "Archived previous local data to %s (reason: %s)\n", archivedPath, reason)
	}
	return nil
}

func resolvePairDeps(opts pairOptions) (io.Writer, func() time.Time, *http.Client, func(context.Context) []map[string]any, func(*config.NodeConfig, *config.InstanceLock) error) {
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
	return out, nowFn, httpClient, detectFn, startFn
}

func runPair(opts pairOptions) error {
	serverURL := strings.TrimRight(strings.TrimSpace(opts.ServerURL), "/")
	code := strings.TrimSpace(opts.Code)
	if serverURL == "" || code == "" {
		return fmt.Errorf("--server and --code are required")
	}

	out, nowFn, httpClient, detectFn, startFn := resolvePairDeps(opts)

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
			//nolint:staticcheck // ST1005: user-facing multi-line upgrade guidance asserted by pair_unbind_test.go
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
	hostName, ws := resolvePairHostAndWorkspace(opts, baseDir, out)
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

	cfg.HostID, cfg.DeviceToken, cfg.AccountScope, err = claimHostOnServer(httpClient, cfg, code, fp, engines)
	if err != nil {
		return err
	}

	dataDir := filepath.Join(baseDir, "data")
	if err := archivePriorDataOnPair(baseDir, dataDir, prevCfg, cfg, opts.ArchiveData, nowFn(), out); err != nil {
		return err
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
		_, _ = fmt.Fprintln(out, `Tip: Run "musedesk-node service install" to keep MuseDesk running silently in the background on sign-in.`)
	}
	if opts.NoStart {
		_, _ = fmt.Fprintf(out, "Paired successfully (hostId=%s, server=%s, home=%s)\n", cfg.HostID, cfg.ServerURL, baseDir)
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
	in io.Reader, out io.Writer, isInteractive func(io.Reader) bool,
	yes bool, summary, prompt, cancelMsg, nonTTYErrMsg string,
) (bool, error) {
	if out == nil {
		out = os.Stdout
	}
	if strings.TrimSpace(summary) != "" {
		if !strings.HasSuffix(summary, "\n") {
			summary += "\n"
		}
		_, _ = fmt.Fprint(out, summary)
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
	_, _ = fmt.Fprint(out, prompt)
	line, err := bufio.NewReader(in).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return false, fmt.Errorf("read confirmation input: %w", err)
	}
	ans := strings.TrimSpace(line)
	if strings.EqualFold(ans, "y") || strings.EqualFold(ans, "yes") {
		return true, nil
	}
	if strings.TrimSpace(cancelMsg) != "" {
		_, _ = fmt.Fprintln(out, cancelMsg)
	}
	return false, nil
}
