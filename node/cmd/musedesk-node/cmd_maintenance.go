package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/maintenance"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/spf13/cobra"
)

var errAttachmentStoreUnavailable = errors.New("attachment store unavailable")

func newMaintenanceCmd() *cobra.Command {
	var dataDir string
	cmd := &cobra.Command{
		Use:   "maintenance",
		Short: "Inspect and run offline zero-impact disk & memory self-maintenance",
	}
	cmd.PersistentFlags().StringVar(&dataDir, "data-dir", "", "Override MuseDesk data directory (default: $MUSEDESK_HOME/data)")
	cmd.AddCommand(
		newMaintenanceReportCmd(&dataDir, "status", "Print managed storage footprint, disk free space, and maintenance config", false),
		newMaintenanceReportCmd(&dataDir, "dry-run", "Preview safely reclaimable managed storage without deleting files", true),
		newMaintenanceReportCmd(&dataDir, "clean", "Execute safe managed cleanup (L1-L3 + L5; never deletes L4 dev caches)", false),
		newMaintenanceConfigCmd(&dataDir),
	)
	return cmd
}

func resolveMaintenanceDirs(dataDirOverride string) (baseDir, dataDir string, err error) {
	if strings.TrimSpace(dataDirOverride) != "" {
		cleanData, absErr := filepath.Abs(filepath.Clean(dataDirOverride))
		if absErr != nil {
			return "", "", absErr
		}
		return filepath.Dir(cleanData), cleanData, nil
	}
	base, err := config.BaseDir()
	if err != nil {
		return "", "", err
	}
	return base, filepath.Join(base, "data"), nil
}

func openOfflineMaintenance(dataDirOverride string) (*maintenance.Scheduler, func(), error) {
	baseDir, dataDir, err := resolveMaintenanceDirs(dataDirOverride)
	if err != nil {
		return nil, func() {}, err
	}
	var st *storage.Store
	var openErr error
	if _, statErr := os.Stat(filepath.Join(dataDir, "node.db")); statErr == nil {
		st, openErr = storage.Open(dataDir)
	}
	cleanup := func() {
		if st != nil {
			_ = st.Close()
		}
	}
	var cachedCWDs []string
	var cwdsErr error
	if st != nil {
		cachedCWDs, cwdsErr = st.ListRegisteredCWDs()
	}
	sched := maintenance.NewScheduler(maintenance.Hooks{
		BaseDir:    baseDir,
		DataDir:    dataDir,
		ActiveCWDs: func() []string { return cachedCWDs },
		ListWorkspaceRoots: func() []string {
			if st == nil || cwdsErr != nil {
				return nil
			}
			wss, listErr := st.ListWorkspaces()
			if listErr != nil {
				return nil
			}
			roots := make([]string, 0, len(wss))
			for _, w := range wss {
				if strings.TrimSpace(w.RootPath) != "" {
					roots = append(roots, w.RootPath)
				}
			}
			return roots
		},
		ReferencedAttachments: func() (map[string]bool, error) {
			if st == nil {
				if openErr != nil {
					return nil, openErr
				}
				return nil, errAttachmentStoreUnavailable
			}
			return st.ListReferencedAttachmentNames()
		},
		CheckpointWAL: func() (int64, int64, bool, error) {
			if st == nil {
				return 0, 0, openErr != nil, nil
			}
			return st.CheckpointWAL()
		},
	})
	return sched, cleanup, nil
}

func newMaintenanceReportCmd(dataDir *string, mode, short string, allowDevCachesFlag bool) *cobra.Command {
	var asJSON, includeDevCaches bool
	cmd := &cobra.Command{
		Use:   mode,
		Short: short,
		RunE: func(cmd *cobra.Command, _ []string) error {
			sched, closeFn, err := openOfflineMaintenance(*dataDir)
			if err != nil {
				return err
			}
			defer closeFn()
			var report protocol.MaintenanceReport
			switch mode {
			case "status":
				report, err = sched.Status(context.Background())
			case "dry-run":
				report, err = sched.DryRun(context.Background(), includeDevCaches)
			case "clean":
				report, err = sched.RunSafeClean(context.Background(), "cli")
			}
			if err != nil {
				return err
			}
			return writeMaintenanceOutput(cmd.OutOrStdout(), report, asJSON)
		},
	}
	cmd.Flags().BoolVar(&asJSON, "json", false, "Emit structured JSON output")
	if allowDevCachesFlag {
		cmd.Flags().BoolVar(&includeDevCaches, "include-dev-caches", false, "Include read-only preview of L4 personal dev build caches")
	}
	return cmd
}

func newMaintenanceConfigCmd(dataDir *string) *cobra.Command {
	var asJSON, autoEnabled bool
	cmd := &cobra.Command{
		Use:   "config",
		Short: "Update self-maintenance settings offline",
		RunE: func(cmd *cobra.Command, _ []string) error {
			sched, closeFn, err := openOfflineMaintenance(*dataDir)
			if err != nil {
				return err
			}
			defer closeFn()
			var patch maintenance.ConfigPatch
			if cmd.Flags().Changed("auto") {
				patch.AutoEnabled = &autoEnabled
			}
			cfg, err := sched.UpdateConfig(patch)
			if err != nil {
				return err
			}
			if asJSON {
				enc := json.NewEncoder(cmd.OutOrStdout())
				enc.SetIndent("", "  ")
				return enc.Encode(cfg)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "autoEnabled=%v intervalHours=%d idleSessionTTLMinutes=%d\n",
				cfg.AutoEnabled, cfg.IntervalHours, cfg.IdleSessionTTLMinutes)
			return err
		},
	}
	cmd.Flags().BoolVar(&autoEnabled, "auto", true, "Enable or disable automatic low-peak self-maintenance")
	cmd.Flags().BoolVar(&asJSON, "json", false, "Emit structured JSON output")
	return cmd
}

func writeMaintenanceOutput(w io.Writer, report protocol.MaintenanceReport, asJSON bool) error {
	if asJSON {
		enc := json.NewEncoder(w)
		enc.SetIndent("", "  ")
		return enc.Encode(report)
	}
	_, err := fmt.Fprintf(w, "mode=%s managed=%dB reclaimable=%dB freed=%dB diskFree=%dB(%.1f%%) lowDisk=%v\n",
		report.Mode, report.ManagedBytes, report.TotalReclaimableBytes, report.TotalFreedBytes,
		report.Disk.FreeBytes, report.Disk.FreePercent, report.Disk.LowDiskAlert)
	return err
}
