package orchestrator

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFakePNG(t *testing.T, p string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("\x89PNG\r\n\x1a\nfake-png"), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestExtractSafeLocalImagePathsSecurityAndUnicode(t *testing.T) {
	wsDir := t.TempDir()
	outsideDir := t.TempDir()
	sshDir := filepath.Join(wsDir, ".ssh")

	cnDir := filepath.Join(wsDir, "测试 截图")
	cnImg := filepath.Join(cnDir, "屏幕 01.png")
	writeFakePNG(t, cnImg)

	plainImg := filepath.Join(wsDir, "ok.webp")
	writeFakePNG(t, plainImg)

	outsideImg := filepath.Join(outsideDir, "secret.png")
	writeFakePNG(t, outsideImg)

	sshImg := filepath.Join(sshDir, "leak.png")
	writeFakePNG(t, sshImg)

	// Symlink inside allowed workspace pointing to outside secret image -> MUST be rejected!
	escapeLink := filepath.Join(wsDir, "escape.png")
	if err := os.Symlink(outsideImg, escapeLink); err != nil {
		t.Fatal(err)
	}

	encodedCN := strings.ReplaceAll(url.PathEscape(cnImg), "%2F", "/")
	text := strings.Join([]string{
		"[cn](file://" + encodedCN + "#frag)",
		"[escape](file://" + escapeLink + ")",
		"[outside](file://" + outsideImg + ")",
		"[ssh](file://" + sshImg + ")",
		"plain: `" + plainImg + "`",
		"[code](file://" + filepath.Join(wsDir, "main.go") + ")",
	}, "\n")

	got := extractSafeLocalImagePaths(text, []string{wsDir}, isBlockedImagePath)
	if len(got) != 2 {
		t.Fatalf("expected exactly 2 safe images, got %d: %v", len(got), got)
	}
	realCN, _ := filepath.EvalSymlinks(cnImg)
	realPlain, _ := filepath.EvalSymlinks(plainImg)
	if got[0] != realCN || got[1] != realPlain {
		t.Fatalf("unexpected extracted order/paths: got=%v want=[%s %s]", got, realCN, realPlain)
	}
}

func TestExtractSafeLocalImagePathsWildcardTempAndCap12(t *testing.T) {
	baseTmp := t.TempDir()
	allowedSub := filepath.Join(baseTmp, "musedesk-shot")
	disallowedSub := filepath.Join(baseTmp, "other-app")

	var sb strings.Builder
	for i := 1; i <= 15; i++ {
		p := filepath.Join(allowedSub, "img_"+string(rune('a'+i))+".png")
		writeFakePNG(t, p)
		sb.WriteString("[shot](file://" + p + ")\n")
	}
	badTmp := filepath.Join(disallowedSub, "bad.png")
	writeFakePNG(t, badTmp)
	sb.WriteString("[bad](file://" + badTmp + ")\n")

	roots := []string{filepath.Join(baseTmp, "musedesk-*")}
	got := extractSafeLocalImagePaths(sb.String(), roots, isBlockedImagePath)
	if len(got) != 12 {
		t.Fatalf("expected cap 12 images from musedesk-* subdir only, got %d: %v", len(got), got)
	}
	for _, p := range got {
		if strings.Contains(p, "other-app") {
			t.Fatalf("wildcard root leaked non-musedesk subdir: %s", p)
		}
	}
}

func TestIsolatedTenantAllowlistBlocksHostPaths(t *testing.T) {
	hostDir := t.TempDir()
	tenantDir := t.TempDir()
	dataDir := filepath.Join(tenantDir, "data")
	orch := &Orchestrator{
		dataDir:    dataDir,
		tenantID:   "tn_alpha",
		tenantRoot: tenantDir,
	}

	hostImg := filepath.Join(hostDir, "owner-secret.png")
	tenantImg := filepath.Join(tenantDir, "tenant-ok.png")
	writeFakePNG(t, hostImg)
	writeFakePNG(t, tenantImg)

	roots := orch.allowedImageRootsForThread("th_1", hostDir)
	if len(roots) != 2 {
		t.Fatalf("isolated tenant must only have [tenantRoot, attachmentsDir], got %v", roots)
	}
	text := "[host](file://" + hostImg + ")\n[tenant](file://" + tenantImg + ")"
	got := orch.extractSafeTurnImagePaths("th_1", hostDir, text)
	realTenant, _ := filepath.EvalSymlinks(tenantImg)
	if len(got) != 1 || got[0] != realTenant {
		t.Fatalf("isolated tenant MUST reject host image and allow tenant image, got %v", got)
	}
}
