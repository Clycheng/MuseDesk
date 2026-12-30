package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/upgrade"
	"github.com/spf13/cobra"
)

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

func printUpgradeNextStep(out io.Writer, baseDir, targetVersion string) {
	running, holder := config.ProbeInstanceLock(baseDir)
	if running {
		if holder != nil && holder.PID > 0 {
			cmdLabel := strings.TrimSpace(holder.Command)
			if cmdLabel == "" {
				cmdLabel = "start"
			}
			_, _ = fmt.Fprintf(out, "Detected running musedesk-node daemon (pid=%d, command=%s).\n", holder.PID, cmdLabel)
		} else {
			_, _ = fmt.Fprintln(out, "Detected running musedesk-node daemon.")
		}
		_, _ = fmt.Fprintf(out, "Next step: restart the running musedesk-node daemon (press Ctrl+C and run 'musedesk-node start', or restart your background service) for v%s to take effect.\n", targetVersion)
		return
	}
	_, _ = fmt.Fprintln(out, "Next step: run 'musedesk-node start' to launch the updated daemon.")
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
		_, _ = fmt.Fprintf(out, "Current version: v%s\nLatest version:  v%s (server: %s)\n", res.CurrentVersion, res.LatestVersion, res.ServerURL)
		if res.UpdateAvailable {
			_, _ = fmt.Fprintln(out, "Update available. Run 'musedesk-node upgrade' to upgrade in place (preserves node.json and local data).")
		} else {
			_, _ = fmt.Fprintln(out, "musedesk-node is already up to date.")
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
					_, _ = fmt.Fprintf(out, "[%s] %s\n", ev.Stage, ev.Message)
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
		_, _ = fmt.Fprintf(out, "musedesk-node v%s is already up to date (server: %s, latest: v%s).\nExisting binding (node.json) and local data (data/) were not modified.\n", displayVer, res.ServerURL, res.TargetVersion)
		return nil
	}
	_, _ = fmt.Fprintf(out, "Upgraded musedesk-node v%s -> v%s at %s\n", res.PreviousVersion, res.TargetVersion, res.ExePath)
	_, _ = fmt.Fprintln(out, "Existing binding (node.json) and all local history (data/) were preserved untouched.")
	printUpgradeNextStep(out, baseDir, res.TargetVersion)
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

func printArchiveList(out io.Writer, baseDir string) error {
	entries, err := config.ListArchives(baseDir)
	if err != nil {
		return err
	}
	if len(entries) == 0 {
		_, _ = fmt.Fprintf(out, "No archived data directories found in %s.\n", filepath.Join(baseDir, "archive"))
		return nil
	}
	_, _ = fmt.Fprintf(out, "Archived data directories in %s:\n", filepath.Join(baseDir, "archive"))
	for _, e := range entries {
		dbDesc := "no node.db"
		if e.HasNodeDB {
			dbDesc = fmt.Sprintf("node.db %s", formatBytesHuman(e.NodeDBBytes))
		}
		hostDesc := "-"
		if e.Owner != nil && strings.TrimSpace(e.Owner.HostID) != "" {
			hostDesc = e.Owner.HostID
		}
		_, _ = fmt.Fprintf(out, "  - %-36s  %s  %-9s  %-18s  hostId=%s\n",
			e.Name, e.ModTime.UTC().Format("2006-01-02 15:04:05Z"), formatBytesHuman(e.SizeBytes), dbDesc, hostDesc)
	}
	_, _ = fmt.Fprintln(out, "Run 'musedesk-node restore <archive-name>' or 'musedesk-node restore --latest' to restore.")
	return nil
}

func buildRestoreSummary(baseDir, dataDir string, entry *config.ArchiveEntry) (string, error) {
	hasCurrent, err := config.HasUserData(dataDir)
	if err != nil {
		return "", fmt.Errorf("inspect current data directory: %w", err)
	}
	dbDesc := "no"
	if entry.HasNodeDB {
		dbDesc = fmt.Sprintf("yes (%s)", formatBytesHuman(entry.NodeDBBytes))
	}
	backupNote := "current data directory is empty (no backup needed)"
	if hasCurrent {
		backupNote = fmt.Sprintf("current data will be backed up first to %s/pre-restore-<timestamp>", filepath.Join(baseDir, "archive"))
	}
	return fmt.Sprintf("About to restore archived local data:\n  source:  %s\n  node.db: %s\n  target:  %s (%s)\n", entry.Name, dbDesc, dataDir, backupNote), nil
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
		return printArchiveList(out, baseDir)
	}

	// Restore mode: MUST hold node.lock so we never touch a live SQLite WAL.
	lock, err := config.AcquireInstanceLock(baseDir, "restore", "")
	if err != nil {
		return err
	}
	defer func() { _ = lock.Release() }()

	entry, err := config.ResolveArchiveTarget(baseDir, name, opts.Latest)
	if err != nil {
		return err
	}

	summary, err := buildRestoreSummary(baseDir, filepath.Join(baseDir, "data"), entry)
	if err != nil {
		return err
	}
	confirmed, err := confirmAction(
		opts.In, out, opts.IsInteractive, opts.Yes, summary,
		"Proceed with restore? [y/N]: ",
		"Restore cancelled. No changes were made.",
		"refusing to restore in non-interactive mode without --yes/-y; re-run with 'musedesk-node restore --yes ...'",
	)
	if err != nil || !confirmed {
		return err
	}

	res, err := config.RestoreArchive(baseDir, entry.Name, nowFn())
	if err != nil {
		return err
	}
	_, _ = fmt.Fprintf(out, "Restored archive %s -> %s\n", res.RestoredFrom, res.RestoredPath)
	if res.BackupPath != "" {
		_, _ = fmt.Fprintf(out, "Previous data backed up to %s\n", res.BackupPath)
	}
	_, _ = fmt.Fprintln(out, "Next step: run 'musedesk-node start' to resume with the restored history.")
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
