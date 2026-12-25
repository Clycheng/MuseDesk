package server

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/relay/internal/relay"
	"github.com/musedesk/musedesk/relay/internal/store"
)

const (
	Version           = "0.5.0-oss"
	accessCookieName  = "musedesk_oss_token"
)

type Config struct {
	ListenAddr    string
	DataDir       string
	DownloadsDir  string
	PublicURL     string
	AccessToken   string
	NoAuth        bool
	SecureCookies bool
}

type Server struct {
	cfg     Config
	store   *store.Store
	hub     *relay.Hub
	webFS   fs.FS
	upgrader websocket.Upgrader
}

func New(cfg Config, st *store.Store, webFS fs.FS) *Server {
	s := &Server{
		cfg:   cfg,
		store: st,
		webFS: webFS,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  8192,
			WriteBufferSize: 8192,
			CheckOrigin: func(r *http.Request) bool {
				return isAllowedWSOrigin(r, cfg.PublicURL)
			},
		},
	}
	s.hub = relay.NewHub(nil)
	return s
}

func (s *Server) Router() *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())

	r.GET("/healthz", s.handleHealth)
	r.GET("/install.sh", s.handleInstallScript)
	r.GET("/downloads/:filename", s.handleDownload)

	// Open-Source Self-Hosted Token Auth (zero user accounts, zero billing)
	r.GET("/api/session", s.handleSession)
	r.POST("/api/access-token", s.handleAccessToken)
	r.POST("/api/session/logout", s.handleLogout)

	// Public host pairing claim (authenticated by 8-char single-use pair code)
	r.POST("/api/hosts/claim", s.handleClaimHost)
	r.GET("/ws/host", s.handleHostWS)

	// Zero-Knowledge E2EE Cross-Host Memory Sync Vault (host device token OR self-hosted token)
	r.GET("/api/sync/vault", s.handleGetSyncVault)
	r.PUT("/api/sync/vault", s.handlePutSyncVault)
	r.DELETE("/api/sync/vault", s.handleDeleteSyncVault)

	authed := r.Group("/api", s.requireAccess)
	{
		authed.GET("/hosts", s.handleListHosts)
		authed.POST("/hosts/pair-code", s.handleCreatePairCode)
		authed.DELETE("/hosts/:id", s.handleDeleteHost)

		authed.GET("/skills", s.handleListSkills)
		authed.POST("/skills", s.handleInstallSkill)
		authed.PATCH("/skills/:name", s.handleToggleSkill)
		authed.DELETE("/skills/:name", s.handleDeleteSkill)
	}
	r.GET("/ws/client", s.requireAccess, s.handleClientWS)

	r.NoRoute(s.handleSPA)
	return r
}

func isAllowedWSOrigin(r *http.Request, publicURL string) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true // Non-browser clients (musedesk-node CLI, Expo mobile app)
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	if strings.EqualFold(u.Host, r.Host) {
		return true
	}
	if publicURL != "" {
		if pu, perr := url.Parse(publicURL); perr == nil && pu.Host != "" &&
			strings.EqualFold(u.Scheme, pu.Scheme) && strings.EqualFold(u.Host, pu.Host) {
			return true
		}
	}
	if extra := strings.TrimSpace(os.Getenv("MUSEDESK_ALLOWED_ORIGINS")); extra != "" {
		for _, item := range strings.Split(extra, ",") {
			if pu, perr := url.Parse(strings.TrimSpace(item)); perr == nil && pu.Host != "" &&
				strings.EqualFold(u.Scheme, pu.Scheme) && strings.EqualFold(u.Host, pu.Host) {
				return true
			}
		}
	}
	hostOnly := strings.ToLower(u.Hostname())
	reqHostOnly := strings.ToLower(strings.Split(r.Host, ":")[0])
	if (hostOnly == "localhost" || hostOnly == "127.0.0.1") && (reqHostOnly == "localhost" || reqHostOnly == "127.0.0.1") {
		return true
	}
	return false
}

func (s *Server) isTokenValid(candidate string) bool {
	if s.cfg.NoAuth {
		return true
	}
	if candidate == "" || s.cfg.AccessToken == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(s.cfg.AccessToken)) == 1
}

func (s *Server) extractToken(c *gin.Context) string {
	if auth := c.GetHeader("Authorization"); strings.HasPrefix(auth, "Bearer ") {
		return strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
	}
	if q := strings.TrimSpace(c.Query("token")); q != "" {
		return q
	}
	if ck, err := c.Cookie(accessCookieName); err == nil && ck != "" {
		return ck
	}
	return ""
}

func (s *Server) requireAccess(c *gin.Context) {
	if s.cfg.NoAuth || s.isTokenValid(s.extractToken(c)) {
		c.Next()
		return
	}
	c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized", "message": "请先输入自托管访问令牌"})
}

func (s *Server) handleHealth(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"status":       "ok",
		"version":      Version,
		"edition":      "oss",
		"authMode":     "self-hosted",
		"authRequired": !s.cfg.NoAuth,
		"onlineHosts":  s.hub.OnlineHostCount(),
	})
}

func (s *Server) handleSession(c *gin.Context) {
	if !s.cfg.NoAuth && !s.isTokenValid(s.extractToken(c)) {
		c.JSON(http.StatusUnauthorized, gin.H{"authorized": false})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"authorized": true,
		"user": gin.H{
			"id":          "self-hosted",
			"email":       "self-hosted",
			"displayName": "自托管工作台",
			"mode":        "self-hosted",
		},
	})
}

func (s *Server) handleAccessToken(c *gin.Context) {
	var body struct {
		Token string `json:"token"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "请求格式错误"})
		return
	}
	if !s.isTokenValid(strings.TrimSpace(body.Token)) {
		c.JSON(http.StatusUnauthorized, gin.H{"message": "访问令牌无效，请核对中继终端输出的 MUSEDESK_ACCESS_TOKEN"})
		return
	}
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(accessCookieName, strings.TrimSpace(body.Token), 86400*30, "/", "", s.cfg.SecureCookies, true)
	c.JSON(http.StatusOK, gin.H{
		"ok": true,
		"user": gin.H{
			"id":          "self-hosted",
			"email":       "self-hosted",
			"displayName": "自托管工作台",
			"mode":        "self-hosted",
		},
	})
}

func (s *Server) handleLogout(c *gin.Context) {
	c.SetCookie(accessCookieName, "", -1, "/", "", s.cfg.SecureCookies, true)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) publicOrigin(c *gin.Context) string {
	if strings.TrimSpace(s.cfg.PublicURL) != "" {
		return strings.TrimRight(strings.TrimSpace(s.cfg.PublicURL), "/")
	}
	scheme := "http"
	if c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + c.Request.Host
}

func (s *Server) handleCreatePairCode(c *gin.Context) {
	pc, err := s.store.CreatePairCode()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "生成配对码失败"})
		return
	}
	origin := s.publicOrigin(c)
	c.JSON(http.StatusCreated, gin.H{
		"code":      pc.Code,
		"expiresAt": pc.ExpiresAt,
		"command":   fmt.Sprintf("curl -fsSL %s/install.sh | sh -s -- --server %s --code %s", origin, origin, pc.Code),
	})
}

func (s *Server) handleClaimHost(c *gin.Context) {
	var body struct {
		Code      string             `json:"code"`
		Name      string             `json:"name"`
		Kind      string             `json:"kind"`
		OS        string             `json:"os"`
		Arch      string             `json:"arch"`
		PublicKey string             `json:"publicKey"`
		Engines   []store.EngineInfo `json:"engines"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "invalid body"})
		return
	}
	ok, err := s.store.ConsumePairCode(strings.ToUpper(strings.TrimSpace(body.Code)))
	if err != nil || !ok {
		c.JSON(http.StatusBadRequest, gin.H{"message": "配对码无效或已过期"})
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		name = "My Host"
	}
	kind := body.Kind
	if kind == "" {
		kind = "mac"
	}
	now := time.Now().UnixMilli()
	hostID := "hst_" + store.RandomHex(12)
	createdAt := now
	// Reuse existing host record when the same machine re-pairs (matches publicKey or name+os+arch)
	if existing, lerr := s.store.ListHosts(); lerr == nil {
		for _, eh := range existing {
			sameKey := body.PublicKey != "" && eh.PublicKey == body.PublicKey
			sameMachine := eh.Name == name && eh.OS == body.OS && eh.Arch == body.Arch
			if sameKey || sameMachine {
				hostID = eh.ID
				if eh.CreatedAt > 0 {
					createdAt = eh.CreatedAt
				}
				break
			}
		}
	}
	deviceToken := "dtk_" + store.RandomHex(24)
	h := store.Host{
		ID:              hostID,
		Name:            name,
		Kind:            kind,
		OS:              body.OS,
		Arch:            body.Arch,
		PublicKey:       body.PublicKey,
		DeviceTokenHash: store.HashToken(deviceToken),
		Engines:         body.Engines,
		LastSeenAt:      now,
		CreatedAt:       createdAt,
	}
	if err := s.store.SaveHost(h); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "保存主机失败"})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"hostId": hostID, "deviceToken": deviceToken})
}

func (s *Server) handleListHosts(c *gin.Context) {
	list, err := s.store.ListHosts()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "读取主机失败"})
		return
	}
	for i := range list {
		if s.hub.IsHostOnline(list[i].ID) {
			list[i].Status = "online"
		} else {
			list[i].Status = "offline"
		}
	}
	c.JSON(http.StatusOK, gin.H{"hosts": list})
}

func (s *Server) handleDeleteHost(c *gin.Context) {
	if err := s.store.DeleteHost(c.Param("id")); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "解绑失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleListSkills(c *gin.Context) {
	list, err := s.store.ListSkills()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "读取技能失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"skills": list})
}

func (s *Server) handleInstallSkill(c *gin.Context) {
	var body struct {
		Source      string `json:"source"`
		Description string `json:"description"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.Source) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"message": "source 不能为空"})
		return
	}
	src := strings.TrimSpace(body.Source)
	parts := strings.Split(strings.Trim(src, "/"), "/")
	name := parts[len(parts)-1]
	sk := store.Skill{
		Name:        name,
		Source:      src,
		Description: body.Description,
		Enabled:     true,
		InstalledAt: time.Now().UnixMilli(),
	}
	if err := s.store.UpsertSkill(sk); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"message": "保存技能失败"})
		return
	}
	env, _ := json.Marshal(map[string]any{
		"v": 1, "type": "skill.sync", "ts": time.Now().UnixMilli(),
		"body": map[string]any{"action": "install", "skill": sk},
	})
	s.hub.BroadcastToAllHosts(env)
	c.JSON(http.StatusCreated, gin.H{"skill": sk})
}

func (s *Server) handleToggleSkill(c *gin.Context) {
	var body struct {
		Enabled bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": "invalid body"})
		return
	}
	sk, err := s.store.ToggleSkill(c.Param("name"), body.Enabled)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"message": "skill not found"})
		return
	}
	env, _ := json.Marshal(map[string]any{
		"v": 1, "type": "skill.sync", "ts": time.Now().UnixMilli(),
		"body": map[string]any{"action": "toggle", "skill": sk},
	})
	s.hub.BroadcastToAllHosts(env)
	c.JSON(http.StatusOK, gin.H{"skill": sk})
}

func (s *Server) handleDeleteSkill(c *gin.Context) {
	name := c.Param("name")
	_ = s.store.DeleteSkill(name)
	env, _ := json.Marshal(map[string]any{
		"v": 1, "type": "skill.sync", "ts": time.Now().UnixMilli(),
		"body": map[string]any{"action": "remove", "name": name},
	})
	s.hub.BroadcastToAllHosts(env)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleHostWS(c *gin.Context) {
	hostID := c.Query("hostId")
	tok := strings.TrimSpace(strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer "))
	host, err := s.store.GetHost(hostID)
	if err != nil || host == nil || subtle.ConstantTimeCompare([]byte(store.HashToken(tok)), []byte(host.DeviceTokenHash)) != 1 {
		c.AbortWithStatus(http.StatusUnauthorized)
		return
	}
	conn, err := s.upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	peer := relay.NewPeer("hp_"+store.RandomHex(8), hostID, true, conn)
	s.hub.RegisterHost(peer)
	s.hub.ServePeer(peer, func(p *relay.Peer, raw []byte) {
		var env struct {
			Type string `json:"type"`
			Body struct {
				Engines []store.EngineInfo `json:"engines"`
			} `json:"body"`
		}
		if json.Unmarshal(raw, &env) == nil && env.Type == "host.capabilities" && len(env.Body.Engines) > 0 {
			_ = s.store.UpdateHostEngines(p.HostID, env.Body.Engines)
		}
		s.hub.BroadcastToClients(p.HostID, raw)
	})
}

func (s *Server) handleClientWS(c *gin.Context) {
	hostID := c.Query("hostId")
	if host, err := s.store.GetHost(hostID); err != nil || host == nil {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	conn, err := s.upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	peer := relay.NewPeer("cp_"+store.RandomHex(8), hostID, false, conn)
	s.hub.RegisterClient(peer)
	s.hub.ServePeer(peer, func(p *relay.Peer, raw []byte) {
		s.hub.SendToHost(p.HostID, raw)
	})
}

func (s *Server) handleInstallScript(c *gin.Context) {
	origin := s.publicOrigin(c)
	script := fmt.Sprintf(`#!/usr/bin/env sh
set -eu
SERVER="%s"
CODE=""
WORKSPACE=""
HOST_NAME=""
while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER="${2:-}"; shift 2 ;;
    --code|--pair) CODE="${2:-}"; shift 2 ;;
    --workspace) WORKSPACE="${2:-}"; shift 2 ;;
    --name) HOST_NAME="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done
OS=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)
case "$ARCH" in
  x86_64|amd64) ARCH="amd64" ;;
  arm64|aarch64) ARCH="arm64" ;;
  *) echo "Unsupported arch: $ARCH" >&2; exit 1 ;;
esac
mkdir -p "$HOME/.musedesk/bin"
BIN="$HOME/.musedesk/bin/musedesk-node"
TMP_BIN="${BIN}.tmp.$$"
trap 'rm -f "$TMP_BIN"' EXIT
curl -fsSL "$SERVER/downloads/musedesk-node-$OS-$ARCH" -o "$TMP_BIN"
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
	c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(script))
}

func (s *Server) handleDownload(c *gin.Context) {
	name := filepath.Base(c.Param("filename"))
	if !strings.HasPrefix(name, "musedesk-node-") {
		c.Status(http.StatusNotFound)
		return
	}
	p := filepath.Join(s.cfg.DownloadsDir, name)
	if _, err := os.Stat(p); err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	c.File(p)
}

func (s *Server) handleSPA(c *gin.Context) {
	p := c.Request.URL.Path
	if strings.HasPrefix(p, "/api/") || strings.HasPrefix(p, "/ws/") {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found"})
		return
	}
	if s.webFS == nil {
		c.String(http.StatusOK, "MuseDesk OSS Relay running")
		return
	}
	rel := strings.TrimPrefix(filepath.Clean(p), "/")
	if rel != "" && rel != "." {
		if f, err := s.webFS.Open(rel); err == nil {
			_ = f.Close()
			c.FileFromFS(rel, http.FS(s.webFS))
			return
		}
	}
	indexBytes, err := fs.ReadFile(s.webFS, "index.html")
	if err != nil {
		c.String(http.StatusOK, "MuseDesk OSS Relay running")
		return
	}
	c.Data(http.StatusOK, "text/html; charset=utf-8", indexBytes)
}
