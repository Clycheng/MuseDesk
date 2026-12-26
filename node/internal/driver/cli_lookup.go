package driver

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

type cliLookupEnv struct {
	goos     string
	homeDir  string
	getenv   func(string) string
	lookPath func(string) (string, error)
	stat     func(string) (os.FileInfo, error)
	glob     func(string) ([]string, error)
}

func defaultCLILookupEnv() cliLookupEnv {
	home, _ := os.UserHomeDir()
	return cliLookupEnv{
		goos:     runtime.GOOS,
		homeDir:  home,
		getenv:   os.Getenv,
		lookPath: exec.LookPath,
		stat:     os.Stat,
		glob:     filepath.Glob,
	}
}

func (e cliLookupEnv) envVal(key string) string {
	if e.getenv == nil {
		return ""
	}
	return strings.TrimSpace(e.getenv(key))
}

func (e cliLookupEnv) isFile(p string) bool {
	if strings.TrimSpace(p) == "" || e.stat == nil {
		return false
	}
	st, err := e.stat(p)
	return err == nil && !st.IsDir()
}

func (e cliLookupEnv) isDir(p string) bool {
	if strings.TrimSpace(p) == "" || e.stat == nil {
		return false
	}
	st, err := e.stat(p)
	return err == nil && st.IsDir()
}

func (e cliLookupEnv) newestGlobFile(patterns ...string) string {
	if e.glob == nil {
		return ""
	}
	var valid []string
	for _, pat := range patterns {
		if strings.TrimSpace(pat) == "" {
			continue
		}
		matches, err := e.glob(pat)
		if err != nil {
			continue
		}
		for _, m := range matches {
			if e.isFile(m) {
				valid = append(valid, m)
			}
		}
	}
	if len(valid) == 0 {
		return ""
	}
	sort.Strings(valid)
	return valid[len(valid)-1]
}

func findCLIBinaryWithEnv(
	env cliLookupEnv,
	baseName string,
	unixCandidates []string,
	winExtraDirs []string,
	extraGlob func(cliLookupEnv) string,
) string {
	if env.goos == "windows" {
		if env.lookPath != nil {
			for _, name := range []string{baseName + ".exe", baseName + ".cmd", baseName + ".bat", baseName} {
				if p, err := env.lookPath(name); err == nil && strings.TrimSpace(p) != "" {
					if !env.isDir(p) {
						return p
					}
				}
			}
		}

		userProfile := env.envVal("USERPROFILE")
		if userProfile == "" {
			userProfile = strings.TrimSpace(env.homeDir)
		}
		appData := env.envVal("APPDATA")
		localAppData := env.envVal("LOCALAPPDATA")

		rawDirs := make([]string, 0, 4+len(winExtraDirs))
		if userProfile != "" {
			rawDirs = append(rawDirs, filepath.Join(userProfile, ".local", "bin"))
		}
		if appData != "" {
			rawDirs = append(rawDirs, filepath.Join(appData, "npm"))
		}
		if localAppData != "" {
			rawDirs = append(rawDirs, filepath.Join(localAppData, "Microsoft", "WinGet", "Links"))
		}
		if userProfile != "" {
			rawDirs = append(rawDirs, filepath.Join(userProfile, "scoop", "shims"))
		}
		rawDirs = append(rawDirs, winExtraDirs...)

		seen := make(map[string]bool, len(rawDirs))
		for _, d := range rawDirs {
			cleanDir := strings.TrimSpace(d)
			if cleanDir == "" {
				continue
			}
			key := strings.ToLower(filepath.Clean(cleanDir))
			if seen[key] {
				continue
			}
			seen[key] = true
			for _, ext := range []string{".exe", ".cmd", ".bat"} {
				cand := filepath.Join(cleanDir, baseName+ext)
				if env.isFile(cand) {
					return cand
				}
			}
		}
		if extraGlob != nil {
			if p := extraGlob(env); p != "" {
				return p
			}
		}
		return ""
	}

	if env.lookPath != nil {
		if p, err := env.lookPath(baseName); err == nil && strings.TrimSpace(p) != "" {
			if !env.isDir(p) {
				return p
			}
		}
	}
	for _, cand := range unixCandidates {
		if env.isFile(cand) {
			return cand
		}
	}
	if extraGlob != nil {
		if p := extraGlob(env); p != "" {
			return p
		}
	}
	return ""
}
