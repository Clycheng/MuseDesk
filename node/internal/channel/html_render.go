package channel

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

func isHTMLFilePath(p string) bool {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(p)))
	return ext == ".html" || ext == ".htm"
}

func findHeadlessBrowser() string {
	candidates := []string{
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		"/Applications/Chromium.app/Contents/MacOS/Chromium",
		"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
		"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
	}
	for _, p := range candidates {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	for _, bin := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"} {
		if p, err := exec.LookPath(bin); err == nil && p != "" {
			return p
		}
	}
	return ""
}

// renderHTMLPreviewPNG renders a local HTML file into a temporary 2x Retina PNG
// screenshot using a locally installed headless Chromium browser so mobile IM
// clients (WeChat ClawBot, Feishu, etc.) receive an instant visual preview in
// addition to the raw .html file.
func renderHTMLPreviewPNG(ctx context.Context, htmlPath string) (string, func(), error) {
	browser := findHeadlessBrowser()
	if browser == "" {
		return "", nil, fmt.Errorf("no local chromium browser available for HTML preview")
	}
	absPath, err := filepath.Abs(htmlPath)
	if err != nil {
		return "", nil, err
	}
	tmpDir, err := os.MkdirTemp("", "musedesk-html-preview-*")
	if err != nil {
		return "", nil, err
	}
	cleanup := func() { _ = os.RemoveAll(tmpDir) }
	outPNG := filepath.Join(tmpDir, "preview.png")

	rctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()

	fileURL := (&url.URL{Scheme: "file", Path: filepath.ToSlash(absPath)}).String()
	cmd := exec.CommandContext(
		rctx,
		browser,
		"--headless=new",
		"--disable-gpu",
		"--hide-scrollbars",
		"--no-first-run",
		"--no-default-browser-check",
		"--force-device-scale-factor=2",
		"--window-size=1280,900",
		"--screenshot="+outPNG,
		fileURL,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		cleanup()
		return "", nil, fmt.Errorf("headless html render failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	st, err := os.Stat(outPNG)
	if err != nil || st.Size() <= 0 || st.Size() > maxChannelMediaBytes {
		cleanup()
		return "", nil, fmt.Errorf("rendered html preview missing or invalid size")
	}
	return outPNG, cleanup, nil
}
