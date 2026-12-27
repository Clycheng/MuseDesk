package driver

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestFindCLIBinariesWindowsPriorityAndFallback(t *testing.T) {
	root := t.TempDir()
	userProfile := filepath.Join(root, "Users", "alice")
	appData := filepath.Join(userProfile, "AppData", "Roaming")
	localAppData := filepath.Join(userProfile, "AppData", "Local")

	mkdir := func(p string) {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	touch := func(p string) {
		mkdir(filepath.Dir(p))
		if err := os.WriteFile(p, []byte("stub"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	baseEnv := func() cliLookupEnv {
		return cliLookupEnv{
			goos:    "windows",
			homeDir: userProfile,
			getenv: func(k string) string {
				switch k {
				case "USERPROFILE":
					return userProfile
				case "APPDATA":
					return appData
				case "LOCALAPPDATA":
					return localAppData
				default:
					return ""
				}
			},
			lookPath: func(string) (string, error) {
				return "", fmt.Errorf("not in PATH")
			},
			stat: os.Stat,
			glob: filepath.Glob,
		}
	}

	// 1. Empty Windows tree returns empty string for all 3 drivers
	env := baseEnv()
	if got := findClaudeBinaryWithEnv(env); got != "" {
		t.Fatalf("expected empty claude path, got %q", got)
	}
	if got := findCodexBinaryWithEnv(env); got != "" {
		t.Fatalf("expected empty codex path, got %q", got)
	}
	if got := findAgyBinaryWithEnv(env); got != "" {
		t.Fatalf("expected empty agy path, got %q", got)
	}

	// 2. Directory with matching name (claude.exe/) must be ignored; falls back to .cmd then .bat
	localBin := filepath.Join(userProfile, ".local", "bin")
	mkdir(filepath.Join(localBin, "claude.exe")) // directory decoy
	batPath := filepath.Join(localBin, "claude.bat")
	touch(batPath)
	if got := findClaudeBinaryWithEnv(env); got != batPath {
		t.Fatalf("expected claude.bat after skipping directory claude.exe, got %q", got)
	}

	cmdPath := filepath.Join(localBin, "claude.cmd")
	touch(cmdPath)
	if got := findClaudeBinaryWithEnv(env); got != cmdPath {
		t.Fatalf("expected .cmd to beat .bat, got %q", got)
	}

	// 3. Real .exe in lookPath beats .cmd/.bat in lookPath
	exeInPath := filepath.Join(root, "pathbin", "claude.exe")
	cmdInPath := filepath.Join(root, "pathbin", "claude.cmd")
	touch(exeInPath)
	touch(cmdInPath)
	lpEnv := baseEnv()
	lpEnv.lookPath = func(name string) (string, error) {
		switch name {
		case "claude.exe":
			return exeInPath, nil
		case "claude.cmd":
			return cmdInPath, nil
		default:
			return "", fmt.Errorf("not found")
		}
	}
	if got := findClaudeBinaryWithEnv(lpEnv); got != exeInPath {
		t.Fatalf("expected lookPath .exe to win over .cmd, got %q", got)
	}

	// 4. Codex found in %APPDATA%\npm\codex.cmd
	codexCmd := filepath.Join(appData, "npm", "codex.cmd")
	touch(codexCmd)
	if got := findCodexBinaryWithEnv(env); got != codexCmd {
		t.Fatalf("expected codex.cmd in APPDATA\\npm, got %q", got)
	}

	// 5. Antigravity found in %LOCALAPPDATA%\Programs\Google\Antigravity\agy.exe
	agyExe := filepath.Join(localAppData, "Programs", "Google", "Antigravity", "agy.exe")
	touch(agyExe)
	if got := findAgyBinaryWithEnv(env); got != agyExe {
		t.Fatalf("expected agy.exe in LOCALAPPDATA\\Programs\\Google\\Antigravity, got %q", got)
	}

	// 6. Claude glob fallback under %LOCALAPPDATA%\Claude\claude-code\*\*\claude.exe picks newest
	cleanEnv := baseEnv()
	cleanLocal := filepath.Join(root, "fresh-local")
	cleanEnv.homeDir = filepath.Join(root, "fresh-home")
	cleanEnv.getenv = func(k string) string {
		if k == "LOCALAPPDATA" {
			return cleanLocal
		}
		return ""
	}
	v1 := filepath.Join(cleanLocal, "Claude", "claude-code", "1.0.1", "win32-x64", "claude.exe")
	v2 := filepath.Join(cleanLocal, "Claude", "claude-code", "1.2.0", "win32-x64", "claude.exe")
	touch(v1)
	touch(v2)
	if got := findClaudeBinaryWithEnv(cleanEnv); got != v2 {
		t.Fatalf("expected newest claude.exe glob match %q, got %q", v2, got)
	}
}

func TestFindCLIBinariesUnixZeroRegression(t *testing.T) {
	home := t.TempDir()
	claudeBin := filepath.Join(home, ".local", "bin", "claude")
	agyBin := filepath.Join(home, ".local", "bin", "agy")
	if err := os.MkdirAll(filepath.Dir(claudeBin), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(claudeBin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(agyBin, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	env := cliLookupEnv{
		goos:     "darwin",
		homeDir:  home,
		getenv:   func(string) string { return "" },
		lookPath: func(string) (string, error) { return "", fmt.Errorf("not in PATH") },
		stat:     os.Stat,
		glob:     filepath.Glob,
	}
	if got := findClaudeBinaryWithEnv(env); got != claudeBin {
		t.Fatalf("expected unix claude fallback %q, got %q", claudeBin, got)
	}
	if got := findAgyBinaryWithEnv(env); got != agyBin {
		t.Fatalf("expected unix agy fallback %q, got %q", agyBin, got)
	}

	// LookPath wins on Unix
	lpEnv := env
	lpEnv.lookPath = func(name string) (string, error) {
		if name == "codex" {
			return "/custom/bin/codex", nil
		}
		return "", fmt.Errorf("not found")
	}
	if got := findCodexBinaryWithEnv(lpEnv); got != "/custom/bin/codex" {
		t.Fatalf("expected unix lookPath codex, got %q", got)
	}
}
