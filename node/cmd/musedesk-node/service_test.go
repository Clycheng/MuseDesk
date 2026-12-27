package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCleanupOldBinary(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node.exe")
	old := exe + ".old"

	// 1. Missing .old is a silent no-op
	if err := cleanupOldBinary(exe); err != nil {
		t.Fatalf("expected nil when .old absent, got %v", err)
	}

	// 2. Existing regular .old and .prev files are both deleted
	prev := exe + ".prev"
	if err := os.WriteFile(old, []byte("old-binary"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(prev, []byte("prev-binary"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := cleanupOldBinary(exe); err != nil {
		t.Fatalf("expected nil removing regular .old/.prev, got %v", err)
	}
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatalf("expected .old file to be removed, stat err=%v", err)
	}
	if _, err := os.Stat(prev); !os.IsNotExist(err) {
		t.Fatalf("expected .prev file to be removed, stat err=%v", err)
	}

	// 3. Directory named .old is never deleted
	if err := os.MkdirAll(old, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := cleanupOldBinary(exe); err != nil {
		t.Fatalf("expected nil skipping non-regular .old dir, got %v", err)
	}
	if st, err := os.Stat(old); err != nil || !st.IsDir() {
		t.Fatalf("expected directory .old to remain untouched")
	}
}

func TestBuildWindowsSilentVBS(t *testing.T) {
	vbs, err := buildWindowsSilentVBS(
		`C:\Users\Alice Smith\.musedesk\bin\musedesk-node.exe`,
		`C:\Users\Alice Smith\My Projects`,
		`C:\Users\Alice Smith\.musedesk\logs\node.log`,
	)
	if err != nil {
		t.Fatalf("buildWindowsSilentVBS failed: %v", err)
	}
	if !strings.Contains(vbs, `CreateObject("WScript.Shell")`) || !strings.Contains(vbs, `, 0, False`) {
		t.Fatalf("expected silent WScript.Shell invocation, got:\n%s", vbs)
	}
	if !strings.Contains(vbs, `--workspace ""C:\Users\Alice Smith\My Projects""`) {
		t.Fatalf("expected properly VBS-escaped workspace flag, got:\n%s", vbs)
	}
	if !strings.Contains(vbs, `>> ""C:\Users\Alice Smith\.musedesk\logs\node.log"" 2>&1`) {
		t.Fatalf("expected log redirection, got:\n%s", vbs)
	}

	// Trailing backslashes on --workspace (e.g. from PowerShell/CMD tab completion)
	// must be normalized so Win32 CommandLineToArgvW does not eat the closing quote.
	trailingCases := []struct {
		input string
		want  string
	}{
		{`C:\Users\Alice Smith\My Projects\`, `--workspace ""C:\Users\Alice Smith\My Projects""`},
		{`C:\Users\Alice Smith\My Projects\\\`, `--workspace ""C:\Users\Alice Smith\My Projects""`},
		{`C:\`, `--workspace ""C:/""`},
		{`D:\\`, `--workspace ""D:/""`},
		{`D:/work/proj/`, `--workspace ""D:/work/proj""`},
	}
	for _, tc := range trailingCases {
		got, err := buildWindowsSilentVBS(`C:\node.exe`, tc.input, `C:\log.txt`)
		if err != nil {
			t.Fatalf("buildWindowsSilentVBS(%q) unexpected error: %v", tc.input, err)
		}
		if !strings.Contains(got, tc.want) {
			t.Fatalf("buildWindowsSilentVBS(%q) expected %q, got:\n%s", tc.input, tc.want, got)
		}
		if strings.Contains(got, `\""`) {
			t.Fatalf("buildWindowsSilentVBS(%q) must not leave trailing backslash before quote:\n%s", tc.input, got)
		}
	}

	// Injection attempts with CR/LF/NUL/quotes must fail
	for _, bad := range []string{"C:\\a\r\nb", "C:\\a\x00b", `C:\a"b`} {
		if _, err := buildWindowsSilentVBS(bad, "", `C:\log.txt`); err == nil {
			t.Fatalf("expected invalid exe %q to be rejected", bad)
		}
		if _, err := buildWindowsSilentVBS(`C:\node.exe`, bad, `C:\log.txt`); err == nil {
			t.Fatalf("expected invalid workspace %q to be rejected", bad)
		}
	}
}

func TestServiceInstallRequiresPairConfig(t *testing.T) {
	baseDir := t.TempDir()
	env := serviceEnv{
		goos:       "windows",
		baseDir:    baseDir,
		exePath:    filepath.Join(baseDir, "bin", "musedesk-node.exe"),
		appDataDir: filepath.Join(baseDir, "AppData"),
	}
	var buf bytes.Buffer
	if _, err := runServiceInstall(env, "", &buf); err == nil || !strings.Contains(err.Error(), "musedesk-node pair") {
		t.Fatalf("expected unpaired error guiding pair, got err=%v", err)
	}
}

func TestServiceWindowsSchtasksLifecycle(t *testing.T) {
	baseDir := t.TempDir()
	appData := filepath.Join(baseDir, "AppData")
	if err := os.WriteFile(filepath.Join(baseDir, "node.json"), []byte(`{"hostId":"h1"}`), 0o600); err != nil {
		t.Fatal(err)
	}

	taskInstalled := false
	var calls []string
	env := serviceEnv{
		goos:       "windows",
		baseDir:    baseDir,
		exePath:    filepath.Join(baseDir, "bin", "musedesk-node.exe"),
		appDataDir: appData,
		runCmd: func(name string, args ...string) ([]byte, error) {
			calls = append(calls, name+" "+strings.Join(args, " "))
			if name == "schtasks" && len(args) > 0 {
				switch args[0] {
				case "/Create":
					taskInstalled = true
					return []byte("SUCCESS"), nil
				case "/Run":
					return []byte("SUCCESS"), nil
				case "/Query":
					if taskInstalled {
						return []byte("MuseDeskNode"), nil
					}
					return nil, fmt.Errorf("not found")
				case "/Delete":
					if taskInstalled {
						taskInstalled = false
						return []byte("SUCCESS"), nil
					}
					return nil, fmt.Errorf("not found")
				}
			}
			return nil, fmt.Errorf("unexpected cmd %s", name)
		},
	}

	// Pre-create a stale Startup fallback script; schtasks install must clean it up
	staleStartup := env.startupScriptPath()
	if err := os.MkdirAll(filepath.Dir(staleStartup), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(staleStartup, []byte("stale"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 1. Install succeeds via schtasks
	var out bytes.Buffer
	method, err := runServiceInstall(env, `C:\Users\alice\work`, &out)
	if err != nil || method != "schtasks" {
		t.Fatalf("expected schtasks install, got method=%q err=%v", method, err)
	}
	if !strings.Contains(out.String(), "method: schtasks") || !strings.Contains(out.String(), "service uninstall") {
		t.Fatalf("unexpected install output: %s", out.String())
	}
	if _, err := os.Stat(env.silentScriptPath()); err != nil {
		t.Fatalf("expected silent VBS script to exist: %v", err)
	}
	if _, err := os.Stat(staleStartup); !os.IsNotExist(err) {
		t.Fatalf("expected stale Startup script to be cleaned on schtasks success")
	}
	joinedCalls := strings.Join(calls, "\n")
	if !strings.Contains(joinedCalls, "/RL LIMITED") || !strings.Contains(joinedCalls, "/SC ONLOGON") {
		t.Fatalf("expected non-admin /RL LIMITED /SC ONLOGON schtasks flags, got:\n%s", joinedCalls)
	}

	// 2. Status reports installed / schtasks
	out.Reset()
	st, err := runServiceStatus(env, &out)
	if err != nil || st.Status != "installed" || st.Method != "schtasks" {
		t.Fatalf("unexpected status: %+v err=%v", st, err)
	}
	if !strings.Contains(out.String(), "Platform:   windows") || !strings.Contains(out.String(), "Status:     installed") || !strings.Contains(out.String(), "Method:     schtasks") {
		t.Fatalf("unexpected status formatting:\n%s", out.String())
	}

	// 3. Uninstall cleans task and VBS script; second uninstall is idempotent
	out.Reset()
	if err := runServiceUninstall(env, &out); err != nil {
		t.Fatalf("uninstall failed: %v", err)
	}
	if !strings.Contains(out.String(), "Removed") {
		t.Fatalf("unexpected uninstall output: %s", out.String())
	}
	if _, err := os.Stat(env.silentScriptPath()); !os.IsNotExist(err) {
		t.Fatalf("expected silent VBS script removed on uninstall")
	}

	out.Reset()
	st2, err := runServiceStatus(env, &out)
	if err != nil || st2.Status != "not installed" || st2.Method != "none" {
		t.Fatalf("expected not installed after uninstall, got %+v err=%v", st2, err)
	}

	out.Reset()
	if err := runServiceUninstall(env, &out); err != nil || !strings.Contains(out.String(), "not installed") {
		t.Fatalf("expected idempotent second uninstall, got err=%v out=%s", err, out.String())
	}
}

func TestServiceWindowsStartupFolderFallback(t *testing.T) {
	baseDir := t.TempDir()
	appData := filepath.Join(baseDir, "AppData")
	if err := os.WriteFile(filepath.Join(baseDir, "node.json"), []byte(`{"hostId":"h2"}`), 0o600); err != nil {
		t.Fatal(err)
	}

	env := serviceEnv{
		goos:       "windows",
		baseDir:    baseDir,
		exePath:    filepath.Join(baseDir, "bin", "musedesk-node.exe"),
		appDataDir: appData,
		runCmd: func(name string, args ...string) ([]byte, error) {
			return []byte("access denied by policy"), fmt.Errorf("exit status 1")
		},
	}

	// 1. Install falls back to Startup folder when schtasks fails
	var out bytes.Buffer
	method, err := runServiceInstall(env, "", &out)
	if err != nil || method != "startup-folder" {
		t.Fatalf("expected startup-folder fallback, got method=%q err=%v", method, err)
	}
	if !strings.Contains(out.String(), "method: startup-folder") {
		t.Fatalf("unexpected fallback output: %s", out.String())
	}
	if _, err := os.Stat(env.startupScriptPath()); err != nil {
		t.Fatalf("expected Startup VBS script to exist: %v", err)
	}

	// 2. Status detects startup-folder
	out.Reset()
	st, err := runServiceStatus(env, &out)
	if err != nil || st.Status != "installed" || st.Method != "startup-folder" {
		t.Fatalf("unexpected fallback status: %+v err=%v", st, err)
	}

	// 3. Uninstall removes Startup VBS script cleanly
	out.Reset()
	if err := runServiceUninstall(env, &out); err != nil {
		t.Fatalf("fallback uninstall failed: %v", err)
	}
	if _, err := os.Stat(env.startupScriptPath()); !os.IsNotExist(err) {
		t.Fatalf("expected Startup VBS script removed")
	}
}

func TestServiceNonWindowsGuidance(t *testing.T) {
	baseDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(baseDir, "node.json"), []byte(`{"hostId":"h3"}`), 0o600); err != nil {
		t.Fatal(err)
	}

	for _, goos := range []string{"darwin", "linux"} {
		env := serviceEnv{
			goos:    goos,
			baseDir: baseDir,
			exePath: "/usr/local/bin/musedesk-node",
		}
		var out bytes.Buffer
		st, err := runServiceStatus(env, &out)
		if err != nil || st.Status != "unsupported" || st.Method != "unsupported-os" {
			t.Fatalf("%s status unexpected: %+v err=%v", goos, st, err)
		}
		if goos == "darwin" && !strings.Contains(out.String(), "launchd") {
			t.Fatalf("darwin status missing launchd guidance:\n%s", out.String())
		}
		if goos == "linux" && !strings.Contains(out.String(), "systemd") {
			t.Fatalf("linux status missing systemd guidance:\n%s", out.String())
		}

		out.Reset()
		if _, err := runServiceInstall(env, "", &out); err != nil {
			t.Fatalf("%s install should not crash: %v", goos, err)
		}
		out.Reset()
		if err := runServiceUninstall(env, &out); err != nil {
			t.Fatalf("%s uninstall should not crash: %v", goos, err)
		}
	}
}
