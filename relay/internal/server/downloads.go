package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const defaultNodeVersion = "0.6.13"

type nodeTarget struct {
	OS       string
	Arch     string
	Filename string
}

var knownNodeTargets = []nodeTarget{
	{OS: "darwin", Arch: "arm64", Filename: "musedesk-node-darwin-arm64"},
	{OS: "darwin", Arch: "amd64", Filename: "musedesk-node-darwin-amd64"},
	{OS: "linux", Arch: "amd64", Filename: "musedesk-node-linux-amd64"},
	{OS: "linux", Arch: "arm64", Filename: "musedesk-node-linux-arm64"},
	{OS: "windows", Arch: "amd64", Filename: "musedesk-node-windows-amd64.exe"},
	{OS: "windows", Arch: "arm64", Filename: "musedesk-node-windows-arm64.exe"},
}

type cachedDigest struct {
	modTime int64
	size    int64
	sha256  string
}

type manifestFileEntry struct {
	OS       string `json:"os"`
	Arch     string `json:"arch"`
	Filename string `json:"filename"`
	Size     int64  `json:"size"`
	SHA256   string `json:"sha256"`
	URL      string `json:"url"`
}

type downloadManifest struct {
	Version     string              `json:"version"`
	GeneratedAt int64               `json:"generatedAt"`
	Files       []manifestFileEntry `json:"files"`
}

func lookupNodeTarget(name string) (nodeTarget, bool) {
	if name == "" || strings.Contains(name, "..") || strings.Contains(name, "/") || strings.Contains(name, "\\") {
		return nodeTarget{}, false
	}
	for _, t := range knownNodeTargets {
		if t.Filename == name {
			return t, true
		}
	}
	return nodeTarget{}, false
}

func sanitizeNodeVersion(raw string) string {
	v := strings.TrimSpace(raw)
	if v == "" {
		return ""
	}
	rs := []rune(v)
	if len(rs) > 64 {
		return string(rs[:64])
	}
	return v
}

func (s *Server) resolveNodeVersion() string {
	if s.cfg.DownloadsDir != "" {
		if b, err := os.ReadFile(filepath.Join(s.cfg.DownloadsDir, "VERSION")); err == nil {
			if v := sanitizeNodeVersion(string(b)); v != "" {
				return v
			}
		}
	}
	if v := sanitizeNodeVersion(os.Getenv("MUSEDESK_NODE_VERSION")); v != "" {
		return v
	}
	return defaultNodeVersion
}

func (s *Server) cachedFileSHA256(fullPath string, info os.FileInfo) (string, error) {
	modNano := info.ModTime().UnixNano()
	size := info.Size()

	s.digestMu.Lock()
	if s.digestCache != nil {
		if hit, ok := s.digestCache[fullPath]; ok && hit.modTime == modNano && hit.size == size {
			s.digestMu.Unlock()
			return hit.sha256, nil
		}
	}
	s.digestMu.Unlock()

	f, err := os.Open(fullPath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	sum := hex.EncodeToString(h.Sum(nil))

	s.digestMu.Lock()
	if s.digestCache == nil {
		s.digestCache = make(map[string]cachedDigest)
	}
	s.digestCache[fullPath] = cachedDigest{
		modTime: modNano,
		size:    size,
		sha256:  sum,
	}
	s.digestMu.Unlock()
	return sum, nil
}

func (s *Server) handleDownloadBinary(c *gin.Context) {
	rawName := c.Param("filename")
	target, ok := lookupNodeTarget(rawName)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_file", "message": "invalid binary name"})
		return
	}
	if strings.TrimSpace(s.cfg.DownloadsDir) == "" {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "downloads not configured"})
		return
	}
	full := filepath.Join(s.cfg.DownloadsDir, target.Filename)
	f, err := os.Open(full)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "binary not available"})
		return
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil || info.IsDir() {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "binary not available"})
		return
	}

	c.Header("Content-Type", "application/octet-stream")
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, target.Filename))
	c.Header("Content-Length", strconv.FormatInt(info.Size(), 10))
	if c.Request.Method == http.MethodHead {
		c.Status(http.StatusOK)
		return
	}
	http.ServeContent(c.Writer, c.Request, target.Filename, info.ModTime(), f)
}

func (s *Server) handleDownloadManifest(c *gin.Context) {
	files := make([]manifestFileEntry, 0, len(knownNodeTargets))
	if strings.TrimSpace(s.cfg.DownloadsDir) != "" {
		for _, t := range knownNodeTargets {
			full := filepath.Join(s.cfg.DownloadsDir, t.Filename)
			info, err := os.Stat(full)
			if err != nil || info.IsDir() {
				continue
			}
			sum, err := s.cachedFileSHA256(full, info)
			if err != nil {
				continue
			}
			files = append(files, manifestFileEntry{
				OS:       t.OS,
				Arch:     t.Arch,
				Filename: t.Filename,
				Size:     info.Size(),
				SHA256:   sum,
				URL:      "/downloads/" + t.Filename,
			})
		}
	}

	payload, err := json.Marshal(downloadManifest{
		Version:     s.resolveNodeVersion(),
		GeneratedAt: time.Now().UnixMilli(),
		Files:       files,
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "marshal_failed", "message": "failed to build manifest"})
		return
	}

	c.Header("Content-Type", "application/json; charset=utf-8")
	c.Header("Cache-Control", "no-cache")
	c.Header("Content-Length", strconv.Itoa(len(payload)))
	if c.Request.Method == http.MethodHead {
		c.Status(http.StatusOK)
		return
	}
	c.Data(http.StatusOK, "application/json; charset=utf-8", payload)
}

func (s *Server) handleInstallScript(c *gin.Context) {
	origin := strings.NewReplacer(`'`, "", `"`, "", "`", "", "$", "", `\`, "", "\r", "", "\n", "").Replace(s.publicOrigin(c))
	script := fmt.Sprintf(`#!/usr/bin/env sh
set -eu
SERVER='%s'
CODE=""
WORKSPACE=""
HOST_NAME=""
RE_PAIR=0
while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER="${2:-}"; if [ $# -ge 2 ]; then shift 2; else shift; fi ;;
    --code|--pair) CODE="${2:-}"; if [ $# -ge 2 ]; then shift 2; else shift; fi ;;
    --workspace) WORKSPACE="${2:-}"; if [ $# -ge 2 ]; then shift 2; else shift; fi ;;
    --name) HOST_NAME="${2:-}"; if [ $# -ge 2 ]; then shift 2; else shift; fi ;;
    --re-pair) RE_PAIR=1; shift ;;
    *) shift ;;
  esac
done
SERVER=$(printf '%%s' "$SERVER" | sed 's:/*$::')
OS=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)
case "$ARCH" in
  x86_64|amd64) ARCH="amd64" ;;
  arm64|aarch64) ARCH="arm64" ;;
  *) echo "Unsupported arch: $ARCH" >&2; exit 1 ;;
esac
BASE_DIR="${MUSEDESK_HOME:-$HOME/.musedesk}"
BIN_DIR="$BASE_DIR/bin"
mkdir -p "$BIN_DIR"
BIN="$BIN_DIR/musedesk-node"
NODE_JSON="$BASE_DIR/node.json"
TMP_BIN="${BIN}.tmp.$$"
trap 'rm -f "$TMP_BIN"' EXIT
curl -fsSL --retry 5 --retry-delay 2 --retry-all-errors "$SERVER/downloads/musedesk-node-$OS-$ARCH" -o "$TMP_BIN"
chmod +x "$TMP_BIN"
if [ "$OS" = "darwin" ]; then
  xattr -d com.apple.quarantine "$TMP_BIN" >/dev/null 2>&1 || true
  if command -v codesign >/dev/null 2>&1; then
    codesign --force --sign - "$TMP_BIN" >/dev/null 2>&1 || true
  fi
fi
mv -f "$TMP_BIN" "$BIN"
trap - EXIT
echo "Installed $BIN"

norm_url() {
  printf '%%s' "$1" | tr '[:upper:]' '[:lower:]' | sed 's:/*$::'
}
extract_json_str() {
  tr -d '\r\n' < "$1" 2>/dev/null \
    | sed -n 's/.*"'"$2"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
    | head -n 1
}
if [ "$RE_PAIR" -eq 0 ] && [ -f "$NODE_JSON" ]; then
  EXISTING_HOST_ID=$(extract_json_str "$NODE_JSON" "hostId" || true)
  EXISTING_SERVER=$(extract_json_str "$NODE_JSON" "serverUrl" || true)
  if [ -n "$EXISTING_HOST_ID" ] && [ -n "$EXISTING_SERVER" ] \
     && grep -q '"deviceToken"[[:space:]]*:[[:space:]]*"[^"]' "$NODE_JSON" 2>/dev/null \
     && [ "$(norm_url "$EXISTING_SERVER")" = "$(norm_url "$SERVER")" ]; then
    INSTALLED_VER=$("$BIN" version 2>/dev/null || true)
    if [ -n "$INSTALLED_VER" ]; then
      echo "$INSTALLED_VER"
    fi
    echo "Upgraded musedesk-node in place."
    echo "Existing binding (hostId=${EXISTING_HOST_ID}) and all local history were preserved — skipped re-pairing."
    echo "Next step: restart your running daemon (press Ctrl+C and run 'musedesk-node start', or restart your background service)."
    echo "If you intentionally want to re-pair this machine, re-run with --re-pair."
    exit 0
  fi
fi

if [ -n "$CODE" ]; then
  set -- pair --server "$SERVER" --code "$CODE"
  if [ -n "$WORKSPACE" ]; then
    set -- "$@" --workspace "$WORKSPACE"
  fi
  if [ -n "$HOST_NAME" ]; then
    set -- "$@" --name "$HOST_NAME"
  fi
  exec "$BIN" "$@"
fi
"$BIN" doctor
`, origin)
	payload := []byte(script)
	c.Header("Content-Type", "text/plain; charset=utf-8")
	c.Header("Content-Length", strconv.Itoa(len(payload)))
	if c.Request.Method == http.MethodHead {
		c.Status(http.StatusOK)
		return
	}
	c.Data(http.StatusOK, "text/plain; charset=utf-8", payload)
}

func (s *Server) handleInstallPS1(c *gin.Context) {
	origin := strings.NewReplacer(`'`, "", `"`, "", "\r", "", "\n", "").Replace(s.publicOrigin(c))
	script := fmt.Sprintf(`param(
  [string]$Pair = "",
  [string]$Code = "",
  [string]$Server = '%s',
  [string]$Workspace = "",
  [string]$Name = "",
  [switch]$RePair
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {}

$rawArch = ""
try {
  $rawArch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
} catch {}
if (-not $rawArch) {
  $rawArch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
}
switch ($rawArch.ToUpperInvariant()) {
  "X64"   { $arch = "amd64" }
  "AMD64" { $arch = "amd64" }
  "ARM64" { $arch = "arm64" }
  default { throw "Unsupported architecture: $rawArch" }
}

$Server = $Server.TrimEnd("/")
$baseDir = if ($env:MUSEDESK_HOME) { $env:MUSEDESK_HOME } else { Join-Path $env:USERPROFILE ".musedesk" }
$binDir = Join-Path $baseDir "bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
$bin = Join-Path $binDir "musedesk-node.exe"
$oldBin = "$bin.old"
$tmpBin = "$bin.tmp.$PID"
$url = "$Server/downloads/musedesk-node-windows-$arch.exe"

$downloaded = $false
$lastErr = $null
for ($attempt = 1; $attempt -le 5; $attempt++) {
  try {
    Write-Host "Downloading musedesk-node (windows/$arch) from $Server (attempt $attempt/5)..."
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $tmpBin
    if ((Test-Path $tmpBin) -and ((Get-Item $tmpBin).Length -gt 0)) {
      $downloaded = $true
      break
    }
    throw "Downloaded binary is empty"
  } catch {
    $lastErr = $_
    Remove-Item -Force -ErrorAction SilentlyContinue $tmpBin
    if ($attempt -lt 5) {
      Start-Sleep -Seconds (2 * $attempt)
    }
  }
}
if (-not $downloaded) {
  Remove-Item -Force -ErrorAction SilentlyContinue $tmpBin
  throw "Failed to download musedesk-node after 5 attempts: $lastErr"
}

$movedOld = $false
try {
  if (Test-Path $bin) {
    Remove-Item -Force -ErrorAction SilentlyContinue $oldBin
    Move-Item -Force -Path $bin -Destination $oldBin
    $movedOld = $true
  }
  Move-Item -Force -Path $tmpBin -Destination $bin
} catch {
  Remove-Item -Force -ErrorAction SilentlyContinue $tmpBin
  if ($movedOld -and (Test-Path $oldBin) -and (-not (Test-Path $bin))) {
    Move-Item -Force -Path $oldBin -Destination $bin -ErrorAction SilentlyContinue
  }
  throw "Failed to replace musedesk-node binary: $_"
}

$normBinDir = $binDir.TrimEnd("\")
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$entries = @()
if ($userPath) {
  $entries = @($userPath -split ";" | Where-Object { $_.Trim() -ne "" })
}
$existsInPath = $false
foreach ($entry in $entries) {
  if ($entry.Trim().TrimEnd("\").Equals($normBinDir, [System.StringComparison]::OrdinalIgnoreCase)) {
    $existsInPath = $true
    break
  }
}
if (-not $existsInPath) {
  $newUserPath = if ($entries.Count -gt 0) { ($entries + $binDir) -join ";" } else { $binDir }
  [Environment]::SetEnvironmentVariable("Path", $newUserPath, "User")
}

$procEntries = @()
if ($env:Path) {
  $procEntries = @($env:Path -split ";" | Where-Object { $_.Trim() -ne "" })
}
$inProcPath = $false
foreach ($entry in $procEntries) {
  if ($entry.Trim().TrimEnd("\").Equals($normBinDir, [System.StringComparison]::OrdinalIgnoreCase)) {
    $inProcPath = $true
    break
  }
}
if (-not $inProcPath) {
  $env:Path = if ($env:Path) { "$binDir;$env:Path" } else { $binDir }
}

Write-Host "Installed $bin"

$nodeJsonPath = Join-Path $baseDir "node.json"
$alreadyPairedSameServer = $false
$existingHostId = ""
if (-not $RePair -and (Test-Path $nodeJsonPath)) {
  try {
    $nodeCfg = Get-Content -Raw -Path $nodeJsonPath | ConvertFrom-Json
    $cfgServer = if ($nodeCfg.serverUrl) { [string]$nodeCfg.serverUrl } else { "" }
    $cfgHostId = if ($nodeCfg.hostId) { [string]$nodeCfg.hostId } else { "" }
    $hasToken = ($null -ne $nodeCfg.deviceToken) -and ([string]$nodeCfg.deviceToken).Trim().Length -gt 0
    $normCfgServer = $cfgServer.Trim().TrimEnd("/").ToLowerInvariant()
    $normServer = $Server.Trim().TrimEnd("/").ToLowerInvariant()
    if ($hasToken -and $cfgHostId.Trim().Length -gt 0 -and $normCfgServer -ne "" -and $normCfgServer -eq $normServer) {
      $alreadyPairedSameServer = $true
      $existingHostId = $cfgHostId.Trim()
    }
  } catch {}
}
if ($alreadyPairedSameServer) {
  try { & $bin version } catch {}
  Write-Host "Upgraded musedesk-node in place."
  Write-Host "Existing binding (hostId=$existingHostId) and all local history were preserved — skipped re-pairing."
  Write-Host "Next step: restart your running daemon (press Ctrl+C and run 'musedesk-node start', or restart your background service)."
  Write-Host "If you intentionally want to re-pair this machine, re-run with -RePair."
  return
}

$pairCode = if ($Pair) { $Pair } else { $Code }
if ($pairCode) {
  $nodeArgs = @("pair", "--server", $Server, "--code", $pairCode)
  if ($Workspace) {
    $nodeArgs += @("--workspace", $Workspace)
  }
  if ($Name) {
    $nodeArgs += @("--name", $Name)
  }
  & $bin @nodeArgs
} else {
  & $bin doctor
}
`, origin)
	payload := []byte(script)
	c.Header("Content-Type", "text/plain; charset=utf-8")
	c.Header("Content-Length", strconv.Itoa(len(payload)))
	if c.Request.Method == http.MethodHead {
		c.Status(http.StatusOK)
		return
	}
	c.Data(http.StatusOK, "text/plain; charset=utf-8", payload)
}
