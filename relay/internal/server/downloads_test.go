package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/relay/internal/store"
)

func TestDownloadsManifestInstallScriptsAndNodeVersion(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	dlDir := t.TempDir()
	winPayload := []byte("MZ-fake-musedesk-windows-amd64-binary-payload")
	macPayload := []byte("macho-fake-musedesk-darwin-arm64-binary")
	if err := os.WriteFile(filepath.Join(dlDir, "musedesk-node-windows-amd64.exe"), winPayload, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dlDir, "musedesk-node-darwin-arm64"), macPayload, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dlDir, "VERSION"), []byte("0.5.9\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Non-whitelisted decoy file in downloads dir must NOT be downloadable or listed in manifest
	if err := os.WriteFile(filepath.Join(dlDir, "secret.txt"), []byte("top-secret"), 0o600); err != nil {
		t.Fatal(err)
	}

	webFS := fstest.MapFS{
		"index.html": {Data: []byte("<html><body>MuseDesk OSS SPA</body></html>")},
	}
	srv := New(Config{
		AccessToken:  "tok-dl-test",
		DownloadsDir: dlDir,
	}, st, webFS)
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	// 1. GET & HEAD /downloads/musedesk-node-windows-amd64.exe
	getResp, err := http.Get(ts.URL + "/downloads/musedesk-node-windows-amd64.exe")
	if err != nil {
		t.Fatal(err)
	}
	getBody, _ := io.ReadAll(getResp.Body)
	_ = getResp.Body.Close()
	if getResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for GET exe, got %d", getResp.StatusCode)
	}
	if ct := getResp.Header.Get("Content-Type"); ct != "application/octet-stream" {
		t.Fatalf("expected application/octet-stream, got %q", ct)
	}
	if !bytes.Equal(getBody, winPayload) {
		t.Fatalf("GET exe body mismatch")
	}

	headResp, err := http.Head(ts.URL + "/downloads/musedesk-node-windows-amd64.exe")
	if err != nil {
		t.Fatal(err)
	}
	headBody, _ := io.ReadAll(headResp.Body)
	_ = headResp.Body.Close()
	if headResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for HEAD exe, got %d", headResp.StatusCode)
	}
	if ct := headResp.Header.Get("Content-Type"); ct != "application/octet-stream" {
		t.Fatalf("expected application/octet-stream on HEAD, got %q", ct)
	}
	if cl := headResp.Header.Get("Content-Length"); cl != strconv.Itoa(len(winPayload)) {
		t.Fatalf("expected Content-Length %d, got %q", len(winPayload), cl)
	}
	if len(headBody) != 0 {
		t.Fatalf("expected empty body on HEAD, got %d bytes", len(headBody))
	}

	// 2. Illegal filename & traversal -> 400
	for _, bad := range []string{
		"/downloads/secret.txt",
		"/downloads/musedesk-node-evil.exe",
		"/downloads/..%2Fsecret.txt",
		"/downloads/musedesk-node-..windows-amd64.exe",
	} {
		r, err := http.Get(ts.URL + bad)
		if err != nil {
			t.Fatal(err)
		}
		_ = r.Body.Close()
		if r.StatusCode != http.StatusBadRequest {
			t.Fatalf("expected 400 for %s, got %d", bad, r.StatusCode)
		}
	}

	// 3. Valid whitelisted target not present on disk -> 404
	missResp, err := http.Get(ts.URL + "/downloads/musedesk-node-windows-arm64.exe")
	if err != nil {
		t.Fatal(err)
	}
	_ = missResp.Body.Close()
	if missResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for missing binary, got %d", missResp.StatusCode)
	}

	// 4. GET & HEAD /downloads/manifest.json
	mfResp, err := http.Get(ts.URL + "/downloads/manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	mfRaw, _ := io.ReadAll(mfResp.Body)
	_ = mfResp.Body.Close()
	if mfResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for manifest.json, got %d", mfResp.StatusCode)
	}
	var mf downloadManifest
	if err := json.Unmarshal(mfRaw, &mf); err != nil {
		t.Fatalf("invalid manifest json: %v body=%s", err, string(mfRaw))
	}
	if mf.Version != "0.5.9" {
		t.Fatalf("expected manifest version 0.5.9, got %q", mf.Version)
	}
	if len(mf.Files) != 2 {
		t.Fatalf("expected 2 manifest files, got %d: %+v", len(mf.Files), mf.Files)
	}
	wantSum := sha256.Sum256(winPayload)
	wantHex := hex.EncodeToString(wantSum[:])
	foundWin := false
	for _, f := range mf.Files {
		if f.Filename == "musedesk-node-windows-amd64.exe" {
			foundWin = true
			if f.OS != "windows" || f.Arch != "amd64" || f.Size != int64(len(winPayload)) || f.SHA256 != wantHex || f.URL != "/downloads/musedesk-node-windows-amd64.exe" {
				t.Fatalf("unexpected windows manifest entry: %+v", f)
			}
		}
	}
	if !foundWin {
		t.Fatalf("windows-amd64.exe missing from manifest: %+v", mf.Files)
	}

	mfHead, err := http.Head(ts.URL + "/downloads/manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	mfHeadBody, _ := io.ReadAll(mfHead.Body)
	_ = mfHead.Body.Close()
	if mfHead.StatusCode != http.StatusOK || len(mfHeadBody) != 0 {
		t.Fatalf("HEAD manifest failed: status=%d bodyLen=%d", mfHead.StatusCode, len(mfHeadBody))
	}

	// 5. GET & HEAD /install.ps1
	psResp, err := http.Get(ts.URL + "/install.ps1")
	if err != nil {
		t.Fatal(err)
	}
	psBodyBytes, _ := io.ReadAll(psResp.Body)
	_ = psResp.Body.Close()
	psBody := string(psBodyBytes)
	if psResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for /install.ps1, got %d", psResp.StatusCode)
	}
	if ct := psResp.Header.Get("Content-Type"); !strings.Contains(ct, "text/plain") {
		t.Fatalf("unexpected /install.ps1 Content-Type: %q", ct)
	}
	for _, needle := range []string{
		"[string]$Pair",
		"[string]$Code",
		"[string]$Server = '",
		"[string]$Workspace",
		"[string]$Name",
		`$ProgressPreference = "SilentlyContinue"`,
		"OSArchitecture",
		"musedesk-node-windows-$arch.exe",
		"attempt -le 5",
		"$bin.old",
		"Move-Item -Force",
		`GetEnvironmentVariable("Path", "User")`,
		`@($userPath -split ";" | Where-Object { $_.Trim() -ne "" })`,
		`@($env:Path -split ";" | Where-Object { $_.Trim() -ne "" })`,
		"Tls12",
	} {
		if !strings.Contains(psBody, needle) {
			t.Fatalf("/install.ps1 missing required snippet %q", needle)
		}
	}

	// Verify /install.ps1 sanitizes single/double quotes and CRLF in Host into a single-quoted literal
	injReq := httptest.NewRequest(http.MethodGet, "/install.ps1", nil)
	injReq.Host = "evil.example'$(whoami)\"\r\n"
	injRec := httptest.NewRecorder()
	srv.Router().ServeHTTP(injRec, injReq)
	if injRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for injected host /install.ps1, got %d", injRec.Code)
	}
	if !strings.Contains(injRec.Body.String(), "[string]$Server = 'http://evil.example$(whoami)'") {
		t.Fatalf("expected sanitized single-quoted $Server literal, got:\n%s", injRec.Body.String())
	}

	psHead, err := http.Head(ts.URL + "/install.ps1")
	if err != nil {
		t.Fatal(err)
	}
	psHeadBody, _ := io.ReadAll(psHead.Body)
	_ = psHead.Body.Close()
	if psHead.StatusCode != http.StatusOK || len(psHeadBody) != 0 {
		t.Fatalf("HEAD /install.ps1 failed: status=%d bodyLen=%d", psHead.StatusCode, len(psHeadBody))
	}

	// 6. GET & HEAD /install.sh retry flags & darwin codesign preserved
	shResp, err := http.Get(ts.URL + "/install.sh")
	if err != nil {
		t.Fatal(err)
	}
	shBodyBytes, _ := io.ReadAll(shResp.Body)
	_ = shResp.Body.Close()
	shBody := string(shBodyBytes)
	if shResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for /install.sh, got %d", shResp.StatusCode)
	}
	for _, needle := range []string{
		"--retry 5 --retry-delay 2 --retry-all-errors",
		"xattr -d com.apple.quarantine",
		"codesign --force --sign -",
		`mv -f "$TMP_BIN" "$BIN"`,
	} {
		if !strings.Contains(shBody, needle) {
			t.Fatalf("/install.sh missing required snippet %q", needle)
		}
	}

	// 7. POST /api/hosts/pair-code returns both command & windowsCommand
	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/hosts/pair-code", strings.NewReader("{}"))
	req.Header.Set("Authorization", "Bearer tok-dl-test")
	pcResp, err := http.DefaultClient.Do(req)
	if err != nil || pcResp.StatusCode != http.StatusCreated {
		t.Fatalf("pair-code failed: %v status=%d", err, pcResp.StatusCode)
	}
	var pc struct {
		Code           string `json:"code"`
		Command        string `json:"command"`
		WindowsCommand string `json:"windowsCommand"`
	}
	_ = json.NewDecoder(pcResp.Body).Decode(&pc)
	_ = pcResp.Body.Close()
	if !strings.Contains(pc.Command, "/install.sh") || !strings.Contains(pc.Command, pc.Code) {
		t.Fatalf("unexpected unix command: %q", pc.Command)
	}
	if !strings.Contains(pc.WindowsCommand, "/install.ps1") || !strings.Contains(pc.WindowsCommand, "-Pair "+pc.Code) {
		t.Fatalf("unexpected windowsCommand: %q", pc.WindowsCommand)
	}

	// 8. nodeVersion persisted via claim & updated via host.capabilities WS; legacy host without nodeVersion works cleanly
	claimBody, _ := json.Marshal(map[string]any{
		"code":        pc.Code,
		"name":        "Win Box",
		"kind":        "windows",
		"os":          "windows",
		"arch":        "amd64",
		"nodeVersion": "0.5.9",
	})
	clResp, err := http.Post(ts.URL+"/api/hosts/claim", "application/json", bytes.NewReader(claimBody))
	if err != nil || clResp.StatusCode != http.StatusCreated {
		t.Fatalf("claim failed: %v", err)
	}
	var claimed struct {
		HostID      string `json:"hostId"`
		DeviceToken string `json:"deviceToken"`
	}
	_ = json.NewDecoder(clResp.Body).Decode(&claimed)
	_ = clResp.Body.Close()

	listReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/hosts", nil)
	listReq.Header.Set("Authorization", "Bearer tok-dl-test")
	listResp, err := http.DefaultClient.Do(listReq)
	if err != nil {
		t.Fatal(err)
	}
	var hostList struct {
		Hosts []store.Host `json:"hosts"`
	}
	_ = json.NewDecoder(listResp.Body).Decode(&hostList)
	_ = listResp.Body.Close()
	if len(hostList.Hosts) != 1 || hostList.Hosts[0].NodeVersion != "0.5.9" {
		t.Fatalf("expected nodeVersion 0.5.9 after claim, got %+v", hostList.Hosts)
	}

	// Upgrade nodeVersion via host.capabilities over WS, then verify empty nodeVersion does not wipe it
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http")
	hConn, _, err := websocket.DefaultDialer.Dial(wsURL+"/ws/host?hostId="+claimed.HostID, http.Header{
		"Authorization": []string{"Bearer " + claimed.DeviceToken},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer hConn.Close()

	capFrame := `{"v":1,"type":"host.capabilities","body":{"nodeVersion":"0.6.0","engines":[{"engine":"claude","installed":true,"loggedIn":true}]}}`
	if err := hConn.WriteMessage(websocket.TextMessage, []byte(capFrame)); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		h, _ := st.GetHost(claimed.HostID)
		if h != nil && h.NodeVersion == "0.6.0" {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	h, _ := st.GetHost(claimed.HostID)
	if h == nil || h.NodeVersion != "0.6.0" {
		t.Fatalf("expected updated nodeVersion 0.6.0, got %+v", h)
	}

	// Legacy host.capabilities omitting nodeVersion must preserve 0.6.0
	legacyFrame := `{"v":1,"type":"host.capabilities","body":{"engines":[{"engine":"codex","installed":true,"loggedIn":false}]}}`
	if err := hConn.WriteMessage(websocket.TextMessage, []byte(legacyFrame)); err != nil {
		t.Fatal(err)
	}
	time.Sleep(60 * time.Millisecond)
	h2, _ := st.GetHost(claimed.HostID)
	if h2 == nil || h2.NodeVersion != "0.6.0" {
		t.Fatalf("expected legacy host.capabilities to preserve nodeVersion 0.6.0, got %+v", h2)
	}
}

func TestInstallScriptInPlaceUpgradeSandboxAndPS1Guard(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	dlDir := t.TempDir()
	// Serve a small POSIX mock binary for all Unix OS/arch targets so real sh can execute it.
	mockBin := []byte("#!/bin/sh\necho \"$*\" >> \"${MOCK_LOG_FILE:?}\"\nif [ \"${1:-}\" = \"version\" ]; then\n  echo \"musedesk-node v0.6.3\"\nfi\nexit 0\n")
	for _, name := range []string{
		"musedesk-node-darwin-arm64",
		"musedesk-node-darwin-amd64",
		"musedesk-node-linux-arm64",
		"musedesk-node-linux-amd64",
	} {
		if err := os.WriteFile(filepath.Join(dlDir, name), mockBin, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	srv := New(Config{
		AccessToken:  "tok-sandbox",
		DownloadsDir: dlDir,
	}, st, fstest.MapFS{"index.html": {Data: []byte("ok")}})
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	// 1. Verify /install.ps1 includes lossless in-place upgrade guard and -RePair flag while keeping CR-03C1-1/2.
	psResp, err := http.Get(ts.URL + "/install.ps1")
	if err != nil {
		t.Fatal(err)
	}
	psBytes, _ := io.ReadAll(psResp.Body)
	_ = psResp.Body.Close()
	psBody := string(psBytes)
	for _, needle := range []string{
		"[switch]$RePair",
		"$env:MUSEDESK_HOME",
		"node.json",
		"ConvertFrom-Json",
		"Upgraded musedesk-node in place.",
		"re-run with -RePair",
		`@($userPath -split ";" | Where-Object { $_.Trim() -ne "" })`,
		`@($env:Path -split ";" | Where-Object { $_.Trim() -ne "" })`,
	} {
		if !strings.Contains(psBody, needle) {
			t.Fatalf("/install.ps1 missing %q", needle)
		}
	}

	if runtime.GOOS == "windows" {
		return
	}
	shResp, err := http.Get(ts.URL + "/install.sh")
	if err != nil {
		t.Fatal(err)
	}
	shBytes, _ := io.ReadAll(shResp.Body)
	_ = shResp.Body.Close()
	scriptPath := filepath.Join(t.TempDir(), "install.sh")
	if err := os.WriteFile(scriptPath, shBytes, 0o700); err != nil {
		t.Fatal(err)
	}

	runInstall := func(homeDir, logFile string, args ...string) (string, string) {
		t.Helper()
		cmdArgs := append([]string{scriptPath}, args...)
		cmd := exec.Command("sh", cmdArgs...)
		cmd.Env = append(os.Environ(),
			"MUSEDESK_HOME="+homeDir,
			"MOCK_LOG_FILE="+logFile,
		)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("sh install.sh %v failed: %v\noutput:\n%s", args, err, string(out))
		}
		logData, _ := os.ReadFile(logFile)
		return string(out), string(logData)
	}

	const secretToken = "devtok_super_secret_must_never_leak_9988"

	// Case A: Already paired to same server (with trailing slash & uppercase scheme) + --pair -> skips pair, preserves node.json & data, zero token leak.
	homeA := t.TempDir()
	nodeJSONA := `{"hostId":"hst_same_1","serverUrl":"` + strings.ToUpper(ts.URL) + `/","deviceToken":"` + secretToken + `"}`
	if err := os.WriteFile(filepath.Join(homeA, "node.json"), []byte(nodeJSONA), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(homeA, "data"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(homeA, "data", "node.db"), []byte("precious-history"), 0o600); err != nil {
		t.Fatal(err)
	}
	logA := filepath.Join(t.TempDir(), "logA.txt")
	outA, callsA := runInstall(homeA, logA, "--pair", "R6U4-ZAD6")
	if !strings.Contains(outA, "Upgraded musedesk-node in place.") || !strings.Contains(outA, "hst_same_1") {
		t.Fatalf("Case A expected lossless upgrade notice, got:\n%s", outA)
	}
	if strings.Contains(outA, secretToken) {
		t.Fatalf("SECURITY: /install.sh leaked deviceToken in output:\n%s", outA)
	}
	if strings.Contains(callsA, "pair ") {
		t.Fatalf("Case A must skip pair when already paired to same server, got calls:\n%s", callsA)
	}
	gotNodeA, _ := os.ReadFile(filepath.Join(homeA, "node.json"))
	gotDBA, _ := os.ReadFile(filepath.Join(homeA, "data", "node.db"))
	if string(gotNodeA) != nodeJSONA || string(gotDBA) != "precious-history" {
		t.Fatalf("Case A mutated node.json or data/node.db")
	}

	// Case B: Explicit --re-pair overrides skip and invokes pair.
	logB := filepath.Join(t.TempDir(), "logB.txt")
	_, callsB := runInstall(homeA, logB, "--pair", "R6U4-ZAD6", "--re-pair")
	if !strings.Contains(callsB, "pair --server "+ts.URL+" --code R6U4-ZAD6") {
		t.Fatalf("Case B expected --re-pair to invoke pair, got calls:\n%s", callsB)
	}

	// Case C: Unpaired machine invokes pair normally.
	homeC := t.TempDir()
	logC := filepath.Join(t.TempDir(), "logC.txt")
	_, callsC := runInstall(homeC, logC, "--pair", "NEW1-2345")
	if !strings.Contains(callsC, "pair --server "+ts.URL+" --code NEW1-2345") {
		t.Fatalf("Case C expected unpaired install to invoke pair, got calls:\n%s", callsC)
	}

	// Case D: Paired to a different server invokes pair (does not falsely treat as same-server upgrade).
	homeD := t.TempDir()
	nodeJSOND := `{"hostId":"hst_other","serverUrl":"https://other.example.com","deviceToken":"tok_other"}`
	if err := os.WriteFile(filepath.Join(homeD, "node.json"), []byte(nodeJSOND), 0o600); err != nil {
		t.Fatal(err)
	}
	logD := filepath.Join(t.TempDir(), "logD.txt")
	_, callsD := runInstall(homeD, logD, "--pair", "DIFF-9999")
	if !strings.Contains(callsD, "pair --server "+ts.URL+" --code DIFF-9999") {
		t.Fatalf("Case D expected different server to invoke pair, got calls:\n%s", callsD)
	}

	// Case E (CR-03H1-1): Malformed Host header with shell command substitution must be sanitized into single-quoted SERVER='...'.
	injReq := httptest.NewRequest(http.MethodGet, "/install.sh", nil)
	injReq.Host = "evil$(id)'\"`uname`\\x.example.com\r\n"
	injRec := httptest.NewRecorder()
	srv.Router().ServeHTTP(injRec, injReq)
	if injRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for injected host /install.sh, got %d", injRec.Code)
	}
	bodyE := injRec.Body.String()
	wantLine := "SERVER='http://evil(id)unamex.example.com'"
	if !strings.Contains(bodyE, wantLine) {
		t.Fatalf("CR-03H1-1: expected sanitized single-quoted %s, got:\n%s", wantLine, bodyE)
	}
	checkedServerLine := false
	for _, line := range strings.Split(bodyE, "\n") {
		if strings.HasPrefix(line, "SERVER=") {
			checkedServerLine = true
			if strings.ContainsAny(line, "$`\\\"") || !strings.HasPrefix(line, "SERVER='") || !strings.HasSuffix(line, "'") {
				t.Fatalf("CR-03H1-1: unsafe SERVER assignment line: %q", line)
			}
			break
		}
	}
	if !checkedServerLine {
		t.Fatalf("CR-03H1-1: missing SERVER= assignment line in /install.sh")
	}
}
