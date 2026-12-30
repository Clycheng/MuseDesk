package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/spf13/cobra"
)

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

func revokeRemoteHostBinding(httpClient *http.Client, cfg *config.NodeConfig) (string, error) {
	serverBase := strings.TrimRight(strings.TrimSpace(cfg.ServerURL), "/")
	if serverBase == "" {
		return "", fmt.Errorf("remote unbind failed (missing serverUrl in node.json); remove this host in the web console or re-run 'musedesk-node unbind --local-only --yes' to clear local state only")
	}
	req, err := http.NewRequest(http.MethodPost, serverBase+"/api/hosts/unbind", bytes.NewReader([]byte("{}")))
	if err != nil {
		return "", fmt.Errorf("build remote unbind request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Host-ID", cfg.HostID)
	req.Header.Set("Authorization", "Bearer "+cfg.DeviceToken)

	resp, err := httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("remote unbind failed (%w); remove this host in the web console or re-run 'musedesk-node unbind --local-only --yes' to clear local state only", err)
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_ = resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK, http.StatusNoContent:
		return "revoked", nil
	case http.StatusUnauthorized:
		return "already_unbound_or_revoked", nil
	default:
		return "", fmt.Errorf(
			"remote unbind failed (HTTP %d: %s); remove this host in the web console or re-run 'musedesk-node unbind --local-only --yes' to clear local state only",
			resp.StatusCode, strings.TrimSpace(string(body)),
		)
	}
}

func applyUnbindDataPolicy(baseDir, dataDir string, cfg *config.NodeConfig, archiveData bool, now time.Time) (string, error) {
	if archiveData {
		archivedPath, err := config.ArchiveDataDir(baseDir, cfg.HostID, now)
		if err != nil {
			return "", fmt.Errorf("archive local data directory: %w", err)
		}
		return archivedPath, nil
	}
	hasData, herr := config.HasUserData(dataDir)
	if herr != nil {
		return "", fmt.Errorf("inspect local data directory: %w", herr)
	}
	if hasData {
		// Security invariant: unconditionally refresh data/.owner BEFORE deleting node.json
		// so subsequent cross-account or cross-server pairing is guaranteed to archive prior data.
		if serr := config.SaveDataOwner(dataDir, &config.DataOwner{
			ServerURL:    cfg.ServerURL,
			HostID:       cfg.HostID,
			AccountScope: cfg.AccountScope,
			UpdatedAt:    now.UnixMilli(),
		}); serr != nil {
			return "", fmt.Errorf("record data ownership metadata before removing node.json: %w", serr)
		}
	}
	return "", nil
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
	defer func() { _ = lock.Release() }()

	cfg, err := config.Load()
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			_, _ = fmt.Fprintf(out, "This machine is not currently paired (%s not found).\n", filepath.Join(baseDir, "node.json"))
			return nil
		}
		return fmt.Errorf("load %s: %w", filepath.Join(baseDir, "node.json"), err)
	}
	if !config.HasActiveBinding(cfg) {
		_, _ = fmt.Fprintf(out, "This machine is not currently paired (%s has no active binding).\n", filepath.Join(baseDir, "node.json"))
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
		opts.In, out, opts.IsInteractive, opts.Yes, summary,
		"Proceed with unbind? [y/N]: ",
		"Unbind cancelled. No changes were made.",
		"refusing to unbind in non-interactive mode without --yes/-y; re-run with 'musedesk-node unbind --yes'",
	)
	if err != nil || !confirmed {
		return err
	}

	remoteStatus := "skipped (--local-only)"
	if !opts.LocalOnly {
		remoteStatus, err = revokeRemoteHostBinding(httpClient, cfg)
		if err != nil {
			return err
		}
	}

	archivedPath, err := applyUnbindDataPolicy(baseDir, dataDir, cfg, opts.ArchiveData, nowFn())
	if err != nil {
		return err
	}

	if err := config.Remove(); err != nil {
		return fmt.Errorf("remove node.json: %w", err)
	}

	_, _ = fmt.Fprintf(out, "Unbound hostId=%s server=%s (remote=%s)\n", cfg.HostID, cfg.ServerURL, remoteStatus)
	if !opts.ArchiveData {
		_, _ = fmt.Fprintf(out, "Local data kept in %s. Re-pairing with the same account will seamlessly keep your history; pairing with a different account or server will automatically archive it for isolation.\n", dataDir)
	} else if archivedPath != "" {
		_, _ = fmt.Fprintf(out, "Archived local data to %s\nTo restore later, run: musedesk-node restore %s\n", archivedPath, filepath.Base(archivedPath))
	} else {
		_, _ = fmt.Fprintf(out, "No local user data needed archiving in %s\n", dataDir)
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
