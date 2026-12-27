package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/spf13/cobra"
)

const (
	windowsServiceTaskName   = "MuseDeskNode"
	windowsSilentScriptName  = "musedesk-node-silent.vbs"
	windowsStartupScriptName = "MuseDeskNode.vbs"
)

type serviceEnv struct {
	goos       string
	baseDir    string
	exePath    string
	appDataDir string
	runCmd     func(name string, args ...string) ([]byte, error)
}

type serviceStatusInfo struct {
	Platform   string
	Status     string
	Method     string
	Executable string
	LogFile    string
}

func defaultServiceEnv() (serviceEnv, error) {
	baseDir, err := config.BaseDir()
	if err != nil {
		return serviceEnv{}, err
	}
	exePath, _ := os.Executable()
	if exePath != "" {
		if resolved, rerr := filepath.EvalSymlinks(exePath); rerr == nil {
			exePath = resolved
		}
	}
	return serviceEnv{
		goos:       runtime.GOOS,
		baseDir:    baseDir,
		exePath:    exePath,
		appDataDir: strings.TrimSpace(os.Getenv("APPDATA")),
		runCmd: func(name string, args ...string) ([]byte, error) {
			return exec.Command(name, args...).CombinedOutput()
		},
	}, nil
}

func (e serviceEnv) logPath() string {
	return filepath.Join(e.baseDir, "logs", "node.log")
}

func (e serviceEnv) silentScriptPath() string {
	return filepath.Join(e.baseDir, "bin", windowsSilentScriptName)
}

func (e serviceEnv) startupScriptPath() string {
	appData := strings.TrimSpace(e.appDataDir)
	if appData == "" {
		return ""
	}
	return filepath.Join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", windowsStartupScriptName)
}

func (e serviceEnv) nodeConfigPath() string {
	return filepath.Join(e.baseDir, "node.json")
}

// cleanupOldBinary best-effort removes leftover "<exePath>.old" (Windows) and
// "<exePath>.prev" (Unix) regular files left behind by atomic binary replacement
// during self-upgrade or /install.ps1.
func cleanupOldBinary(exePath string) error {
	trimmed := strings.TrimSpace(exePath)
	if trimmed == "" {
		return nil
	}
	var firstErr error
	for _, suffix := range []string{".old", ".prev"} {
		stalePath := trimmed + suffix
		info, err := os.Lstat(stalePath)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		if !info.Mode().IsRegular() {
			continue
		}
		if err := os.Remove(stalePath); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func validateVBSPathArg(label, val string) error {
	if strings.ContainsAny(val, "\r\n\x00\"") {
		return fmt.Errorf("invalid %s: contains forbidden control or quote characters", label)
	}
	return nil
}

// normalizeWindowsCLIPathArg strips trailing slashes/backslashes so Win32
// CommandLineToArgvW never treats a trailing `\"` inside `"..."` as an escaped quote.
// Drive roots like `C:\` are converted to `C:/`, which Windows APIs accept cleanly.
func normalizeWindowsCLIPathArg(p string) string {
	trimmed := strings.TrimSpace(p)
	if trimmed == "" {
		return ""
	}
	if len(trimmed) >= 3 && trimmed[1] == ':' &&
		((trimmed[0] >= 'a' && trimmed[0] <= 'z') || (trimmed[0] >= 'A' && trimmed[0] <= 'Z')) &&
		(trimmed[2] == '\\' || trimmed[2] == '/') {
		rest := strings.TrimRight(trimmed[2:], `\/`)
		if rest == "" {
			return trimmed[:2] + "/"
		}
		return trimmed[:2] + rest
	}
	stripped := strings.TrimRight(trimmed, `\/`)
	if stripped == "" {
		return "/"
	}
	return stripped
}

// buildWindowsSilentVBS builds a WScript.Shell VBScript wrapper that launches
// musedesk-node.exe hidden (window style 0) with stdout/stderr appended to logPath.
func buildWindowsSilentVBS(exePath, workspace, logPath string) (string, error) {
	exe := strings.TrimSpace(exePath)
	ws := normalizeWindowsCLIPathArg(workspace)
	logFile := strings.TrimSpace(logPath)
	if exe == "" {
		return "", fmt.Errorf("executable path is required")
	}
	if logFile == "" {
		return "", fmt.Errorf("log path is required")
	}
	if err := validateVBSPathArg("executable path", exe); err != nil {
		return "", err
	}
	if err := validateVBSPathArg("workspace path", ws); err != nil {
		return "", err
	}
	if err := validateVBSPathArg("log path", logFile); err != nil {
		return "", err
	}

	var cmdLine string
	if ws != "" {
		cmdLine = fmt.Sprintf(`cmd.exe /d /c ""%s" start --workspace "%s" >> "%s" 2>&1"`, exe, ws, logFile)
	} else {
		cmdLine = fmt.Sprintf(`cmd.exe /d /c ""%s" start >> "%s" 2>&1"`, exe, logFile)
	}
	escaped := strings.ReplaceAll(cmdLine, `"`, `""`)
	return fmt.Sprintf("Set shell = CreateObject(\"WScript.Shell\")\r\nshell.Run \"%s\", 0, False\r\n", escaped), nil
}

func writeNonWindowsServiceHint(goos string, out io.Writer) {
	if goos == "darwin" {
		fmt.Fprintln(out, `Note: "musedesk-node service" manages Windows sign-in background auto-start. On macOS, use launchd (LaunchAgents) to run "musedesk-node start" in the background.`)
		return
	}
	fmt.Fprintln(out, `Note: "musedesk-node service" manages Windows sign-in background auto-start. On Linux, use systemd --user to run "musedesk-node start" in the background.`)
}

func runServiceInstall(env serviceEnv, workspace string, out io.Writer) (string, error) {
	if st, err := os.Stat(env.nodeConfigPath()); err != nil || st.IsDir() {
		return "", fmt.Errorf(`Node is not paired yet (missing ~/.musedesk/node.json). Run "musedesk-node pair --code <CODE>" first.`)
	}
	if env.goos != "windows" {
		writeNonWindowsServiceHint(env.goos, out)
		return "unsupported-os", nil
	}

	logPath := env.logPath()
	vbsPath := env.silentScriptPath()
	if err := os.MkdirAll(filepath.Dir(logPath), 0o755); err != nil {
		return "", fmt.Errorf("create logs directory: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(vbsPath), 0o755); err != nil {
		return "", fmt.Errorf("create bin directory: %w", err)
	}
	vbsContent, err := buildWindowsSilentVBS(env.exePath, workspace, logPath)
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(vbsPath, []byte(vbsContent), 0o644); err != nil {
		return "", fmt.Errorf("write silent launcher script: %w", err)
	}

	var schErr error
	if env.runCmd != nil {
		taskCmd := fmt.Sprintf(`wscript.exe "%s"`, vbsPath)
		_, schErr = env.runCmd("schtasks", "/Create", "/TN", windowsServiceTaskName, "/SC", "ONLOGON", "/RL", "LIMITED", "/F", "/TR", taskCmd)
	} else {
		schErr = fmt.Errorf("command runner unavailable")
	}

	if schErr == nil {
		if startupPath := env.startupScriptPath(); startupPath != "" {
			_ = os.Remove(startupPath)
		}
		_, _ = env.runCmd("schtasks", "/Run", "/TN", windowsServiceTaskName)
		fmt.Fprintf(out, "Installed background auto-start (method: schtasks). Logs: %s. Run \"musedesk-node service uninstall\" to remove.\n", logPath)
		return "schtasks", nil
	}

	startupPath := env.startupScriptPath()
	if startupPath == "" {
		return "", fmt.Errorf("schtasks failed (%w) and APPDATA is not set for Startup folder fallback", schErr)
	}
	if err := os.MkdirAll(filepath.Dir(startupPath), 0o755); err != nil {
		return "", fmt.Errorf("create Startup directory: %w", err)
	}
	if err := os.WriteFile(startupPath, []byte(vbsContent), 0o644); err != nil {
		return "", fmt.Errorf("write Startup launcher script: %w", err)
	}
	fmt.Fprintf(out, "Installed background auto-start (method: startup-folder). Logs: %s. Run \"musedesk-node service uninstall\" to remove.\n", logPath)
	return "startup-folder", nil
}

func runServiceUninstall(env serviceEnv, out io.Writer) error {
	if env.goos != "windows" {
		writeNonWindowsServiceHint(env.goos, out)
		return nil
	}
	removed := false
	if env.runCmd != nil {
		if _, err := env.runCmd("schtasks", "/Delete", "/TN", windowsServiceTaskName, "/F"); err == nil {
			removed = true
		}
	}
	if startupPath := env.startupScriptPath(); startupPath != "" {
		if err := os.Remove(startupPath); err == nil {
			removed = true
		}
	}
	if err := os.Remove(env.silentScriptPath()); err == nil {
		removed = true
	}
	if removed {
		fmt.Fprintln(out, "Removed MuseDesk background auto-start configuration.")
	} else {
		fmt.Fprintln(out, "MuseDesk background auto-start is not installed.")
	}
	return nil
}

func runServiceStatus(env serviceEnv, out io.Writer) (serviceStatusInfo, error) {
	info := serviceStatusInfo{
		Platform:   env.goos,
		Status:     "not installed",
		Method:     "none",
		Executable: env.exePath,
		LogFile:    env.logPath(),
	}
	if env.goos != "windows" {
		info.Status = "unsupported"
		info.Method = "unsupported-os"
	} else {
		if env.runCmd != nil {
			if _, err := env.runCmd("schtasks", "/Query", "/TN", windowsServiceTaskName); err == nil {
				info.Status = "installed"
				info.Method = "schtasks"
			}
		}
		if info.Status != "installed" {
			if startupPath := env.startupScriptPath(); startupPath != "" {
				if st, err := os.Stat(startupPath); err == nil && !st.IsDir() {
					info.Status = "installed"
					info.Method = "startup-folder"
				}
			}
		}
	}

	fmt.Fprintf(out, "Platform:   %s\n", info.Platform)
	fmt.Fprintf(out, "Status:     %s\n", info.Status)
	fmt.Fprintf(out, "Method:     %s\n", info.Method)
	fmt.Fprintf(out, "Executable: %s\n", info.Executable)
	fmt.Fprintf(out, "Log file:   %s\n", info.LogFile)
	if env.goos != "windows" {
		writeNonWindowsServiceHint(env.goos, out)
	}
	return info, nil
}

func newServiceCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "service",
		Short: "Manage background sign-in auto-start for musedesk-node (Windows)",
	}

	var workspace string
	installCmd := &cobra.Command{
		Use:   "install",
		Short: "Install silent background sign-in auto-start (no administrator privileges required)",
		RunE: func(_ *cobra.Command, _ []string) error {
			env, err := defaultServiceEnv()
			if err != nil {
				return err
			}
			_, err = runServiceInstall(env, workspace, os.Stdout)
			return err
		},
	}
	installCmd.Flags().StringVar(&workspace, "workspace", "", "Optional default workspace directory to pass to musedesk-node start")

	uninstallCmd := &cobra.Command{
		Use:   "uninstall",
		Short: "Remove background sign-in auto-start configuration",
		RunE: func(_ *cobra.Command, _ []string) error {
			env, err := defaultServiceEnv()
			if err != nil {
				return err
			}
			return runServiceUninstall(env, os.Stdout)
		},
	}

	statusCmd := &cobra.Command{
		Use:   "status",
		Short: "Inspect background auto-start status, method, executable, and log file",
		RunE: func(_ *cobra.Command, _ []string) error {
			env, err := defaultServiceEnv()
			if err != nil {
				return err
			}
			_, err = runServiceStatus(env, os.Stdout)
			return err
		},
	}

	cmd.AddCommand(installCmd, uninstallCmd, statusCmd)
	return cmd
}
