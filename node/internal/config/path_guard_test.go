package config

import "testing"

func TestValidateUnsafeWindowsPath(t *testing.T) {
	blocked := []string{
		`\\server\share\a.txt`,
		`//server/share/a.txt`,
		`\/server/share/a.txt`,
		`\\?\C:\Users\alice\a.txt`,
		`\\.\pipe\musedesk`,
		`//?/C:/Users/alice/a.txt`,
		`//./PhysicalDrive0`,
		`file://server/share/a.txt`,
		`file://10.0.0.1/c$/secret.txt`,
		`file:////server/share/a.txt`,
		`report.txt:hidden`,
		`engines.json::$DATA`,
		`C:\work\a.txt:Zone.Identifier`,
		`C:/work/notes.txt:stream`,
		`C:foo`,
		`C:..\secret.txt`,
		`C:`,
		`CON`,
		`NUL`,
		`PRN`,
		`AUX`,
		`COM1`,
		`COM9`,
		`LPT1`,
		`LPT9`,
		`nul.txt`,
		`con.tar.gz`,
		`C:\work\aux .\file.txt`,
		`C:\work\sub\COM3.log`,
		"bad\x00path.txt",
	}
	for _, p := range blocked {
		if err := ValidateUnsafeWindowsPath(p); err == nil {
			t.Fatalf("expected unsafe path %q to be blocked", p)
		}
	}

	allowed := []string{
		"",
		`C:\Users\alice\Documents\report.md`,
		`c:/work/sub/data.csv`,
		`file:///C:/Users/alice/report.md`,
		`file://localhost/Users/alice/report.md`,
		`file:///Users/alice/report.md`,
		`file://C:\Users\alice\hero.png`,
		`/Users/alice/project/console.go`,
		`relative/path/nullify.txt`,
		`notes/com10.txt`,
	}
	for _, p := range allowed {
		if err := ValidateUnsafeWindowsPath(p); err != nil {
			t.Fatalf("expected safe path %q to pass, got error: %v", p, err)
		}
	}
}

func TestIsWindowsReservedName(t *testing.T) {
	yes := []string{
		"CON", "con", "PRN", "AUX", "NUL",
		"COM1", "com9", "LPT1", "lpt9",
		"nul.txt", "con.tar.gz", "aux .", "PRN...", "com2.log ",
	}
	for _, name := range yes {
		if !IsWindowsReservedName(name) {
			t.Fatalf("expected %q to be detected as Windows reserved name", name)
		}
	}

	no := []string{
		"", "   ", "console.go", "null.txt", "com0", "com10", "lpt0", "lpt10", "report.csv",
	}
	for _, name := range no {
		if IsWindowsReservedName(name) {
			t.Fatalf("expected %q NOT to be detected as Windows reserved name", name)
		}
	}
}

func TestSensitivePathsCrossPlatformAndTrailingDots(t *testing.T) {
	sensitiveFiles := []string{
		".env",
		".env.",
		".env..",
		".env.production ",
		"engines.json ",
		"engines.json.",
		"id_rsa..",
		"server.pem.",
		"private.key ",
		"NUL",
		"nul.txt",
	}
	for _, f := range sensitiveFiles {
		if !IsSensitiveFilename(f) {
			t.Fatalf("expected sensitive filename %q to be blocked", f)
		}
	}

	sensitivePaths := []string{
		`C:\Users\alice\.musedesk\engines.json`,
		`C:\Users\alice\.musedesk\engines.json `,
		`C:\repo\.GIT\config`,
		`C:\repo\.git.\hooks\post-checkout`,
		`C:\Users\alice\.ssh\id_rsa`,
		`C:\Users\alice\.musedesk\data\node.db`,
		`D:\work\project\.env.`,
	}
	for _, p := range sensitivePaths {
		if !IsSensitiveLocalPath(p) {
			t.Fatalf("expected sensitive local path %q to be blocked", p)
		}
	}

	safePaths := []string{
		`C:\Users\alice\Documents\report.md`,
		`C:\Users\alice\my.git\readme.md`,
		`/Users/alice/work/console.go`,
	}
	for _, p := range safePaths {
		if IsSensitiveLocalPath(p) {
			t.Fatalf("expected safe path %q NOT to be blocked", p)
		}
	}
}

func TestIsFilesystemRoot(t *testing.T) {
	roots := []string{`/`, `///`, `C:\`, `C:/`, `c:`, `D:\`, `z://`}
	for _, r := range roots {
		if !IsFilesystemRoot(r) {
			t.Fatalf("expected %q to be recognized as filesystem root", r)
		}
	}
	nonRoots := []string{"", `/tmp`, `/Users/alice`, `C:\Users`, `D:/work/sub`}
	for _, nr := range nonRoots {
		if IsFilesystemRoot(nr) {
			t.Fatalf("expected %q NOT to be recognized as filesystem root", nr)
		}
	}
}

func TestIsWithinRootCrossPlatform(t *testing.T) {
	cases := []struct {
		target string
		root   string
		want   bool
	}{
		{`c:\Work\sub\a.txt`, `C:\work`, true},
		{`C:/work/sub/a.txt`, `C:\work\`, true},
		{`C:\work`, `c:\Work`, true},
		{`C:\work2\a.txt`, `C:\work`, false},
		{`D:\work\a.txt`, `C:\work`, false},
		{`C:\work\..\outside\a.txt`, `C:\work`, false},
		{`\\server\share\a.txt`, `C:\work`, false},
		{`C:\work\a.txt:hidden`, `C:\work`, false},
		{`C:work\a.txt`, `C:\work`, false},
		{`/Users/alice/work/sub/a.txt`, `/Users/alice/work`, true},
		{`/Users/alice/work2/a.txt`, `/Users/alice/work`, false},
		{`/Users/alice/work/../other/a.txt`, `/Users/alice/work`, false},
		{`/Users/alice/work`, `C:\work`, false},
	}
	for _, tc := range cases {
		got := IsWithinRootCrossPlatform(tc.target, tc.root)
		if got != tc.want {
			t.Fatalf("IsWithinRootCrossPlatform(%q, %q) = %v, want %v", tc.target, tc.root, got, tc.want)
		}
	}
}

func TestIsOtherOSUserHome(t *testing.T) {
	cases := []struct {
		target string
		home   string
		want   bool
	}{
		// macOS
		{"/Users/alice/projects/app", "/Users/alice", false},
		{"/Users/alice", "/Users/alice", false},
		{"/Users/bob/projects", "/Users/alice", true},
		{"/Users/Shared/data", "/Users/alice", true},
		{"/Users/root", "/Users/alice", true},
		{"/Users/alice2/projects", "/Users/alice", true},
		{"/Users", "/Users/alice", true},
		{"/var/folders/xx/tempdir", "/Users/alice", false},
		{"/tmp/workspace", "/Users/alice", false},
		// Linux
		{"/home/alice/code", "/home/alice", false},
		{"/home/bob/code", "/home/alice", true},
		{"/home", "/home/alice", true},
		{"/opt/work", "/home/alice", false},
		// Windows
		{`C:\Users\alice\Documents\proj`, `C:\Users\alice`, false},
		{`c:/users/ALICE/proj`, `C:\Users\alice`, false},
		{`C:\Users\bob\Documents`, `C:\Users\alice`, true},
		{`D:\Users\alice\Documents`, `C:\Users\alice`, true},
		{`C:\Users`, `C:\Users\alice`, true},
		{`C:\work\proj`, `C:\Users\alice`, false},
		// System / root account conservatively blocks any user home
		{"/home/alice/code", "/root", true},
		{"/Users/alice/code", "", true},
	}
	for _, tc := range cases {
		got := IsOtherOSUserHome(tc.target, tc.home)
		if got != tc.want {
			t.Fatalf("IsOtherOSUserHome(%q, %q) = %v, want %v", tc.target, tc.home, got, tc.want)
		}
	}
}
