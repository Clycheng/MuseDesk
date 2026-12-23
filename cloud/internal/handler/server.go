package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/cloud/internal/auth"
	"github.com/musedesk/musedesk/cloud/internal/config"
	"github.com/musedesk/musedesk/cloud/internal/middleware"
	"github.com/musedesk/musedesk/cloud/internal/model"
	"github.com/musedesk/musedesk/cloud/internal/relay"
	"github.com/musedesk/musedesk/cloud/internal/repo"
)

const (
	sessionTTL  = 7 * 24 * time.Hour
	pairCodeTTL = 10 * time.Minute
)

type Server struct {
	cfg      config.Config
	repo     *repo.Repository
	hub      *relay.Hub
	webFS    fs.FS
	engine   *gin.Engine
	upgrader websocket.Upgrader
}

func New(cfg config.Config, store *repo.Repository, webFS fs.FS) *Server {
	if cfg.GinMode != "" {
		gin.SetMode(cfg.GinMode)
	}
	r := gin.New()
	r.Use(gin.Recovery(), middleware.SecurityHeaders(), middleware.StructuredLogger())

	s := &Server{
		cfg:    cfg,
		repo:   store,
		webFS:  webFS,
		engine: r,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 4096,
			CheckOrigin: func(req *http.Request) bool {
				origin := req.Header.Get("Origin")
				if origin == "" {
					return true // Non-browser clients such as musedesk-node
				}
				if cfg.PublicURL != "" && strings.HasPrefix(origin, cfg.PublicURL) {
					return true
				}
				return strings.Contains(origin, "://"+req.Host)
			},
		},
	}
	s.hub = relay.NewHub(func(hostID string, _ bool) {
		store.TouchHost(hostID)
	})
	s.registerRoutes()
	return s
}

func (s *Server) Engine() *gin.Engine { return s.engine }

func (s *Server) registerRoutes() {
	r := s.engine

	r.GET("/healthz", s.handleHealth)
	r.GET("/install.sh", s.handleInstallScript)
	r.GET("/downloads/:file", s.handleDownloadBinary)

	// Public auth & host pairing claim
	api := r.Group("/api")
	{
		authGroup := api.Group("/auth")
		authGroup.POST("/register", s.handleRegister)
		authGroup.POST("/login", s.handleLogin)
		authGroup.POST("/logout", s.handleLogout)

		api.POST("/hosts/claim", s.handleClaimHost)

		// Authenticated user endpoints
		authed := api.Group("")
		authed.Use(middleware.AuthRequired(s.cfg.JWTSecret, s.repo))
		{
			authed.GET("/auth/me", s.handleMe)

			authed.POST("/hosts/pair-code", s.handleCreatePairCode)
			authed.GET("/hosts", s.handleListHosts)
			authed.DELETE("/hosts/:id", s.handleDeleteHost)

			authed.GET("/skills", s.handleListSkills)
			authed.POST("/skills", s.handleInstallSkill)
			authed.PATCH("/skills/:name", s.handleToggleSkill)
			authed.DELETE("/skills/:name", s.handleDeleteSkill)
		}
	}

	// WebSocket relay endpoints
	r.GET("/ws/host", s.handleHostWS)
	r.GET("/ws/client", s.handleClientWS)

	// React SPA + static asset serving
	if s.webFS != nil {
		fileServer := http.FileServer(http.FS(s.webFS))
		r.NoRoute(func(c *gin.Context) {
			reqPath := c.Request.URL.Path
			if strings.HasPrefix(reqPath, "/api/") || strings.HasPrefix(reqPath, "/ws/") {
				c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "endpoint not found"})
				return
			}
			clean := strings.TrimPrefix(path.Clean(reqPath), "/")
			if clean != "" && clean != "." {
				if info, err := fs.Stat(s.webFS, clean); err == nil && !info.IsDir() {
					if strings.HasPrefix(clean, "assets/") {
						c.Header("Cache-Control", "public, max-age=31536000, immutable")
					} else {
						c.Header("Cache-Control", "no-cache")
					}
					fileServer.ServeHTTP(c.Writer, c.Request)
					return
				}
			}
			indexBytes, err := fs.ReadFile(s.webFS, "index.html")
			if err != nil {
				c.Status(http.StatusNotFound)
				return
			}
			c.Header("Cache-Control", "no-cache")
			c.Data(http.StatusOK, "text/html; charset=utf-8", indexBytes)
		})
	}
}

func (s *Server) setSessionCookie(c *gin.Context, token string) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(middleware.SessionCookieName, token, int(sessionTTL.Seconds()), "/", "", s.cfg.SecureCookies, true)
}

func sanitizeUser(u *model.User) gin.H {
	return gin.H{
		"id":          u.ID,
		"email":       u.Email,
		"displayName": u.DisplayName,
		"plan":        u.Plan(),
		"createdAt":   u.CreatedAt,
	}
}

func (s *Server) requestBaseURL(r *http.Request) string {
	if s.cfg.PublicURL != "" {
		return s.cfg.PublicURL
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func (s *Server) handleHealth(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"status":      "ok",
		"version":     s.cfg.Version,
		"dbDriver":    s.repo.Driver(),
		"onlineHosts": s.hub.OnlineHostCount(),
		"initialized": s.repo.UserCount() > 0,
		"allowSignup": s.cfg.AllowSignup,
	})
}

func (s *Server) handleRegister(c *gin.Context) {
	if s.repo.UserCount() > 0 && !s.cfg.AllowSignup {
		c.JSON(http.StatusForbidden, gin.H{"error": "signup_disabled", "message": "public registration is disabled on this server"})
		return
	}
	var req struct {
		Email       string `json:"email" binding:"required,email"`
		Password    string `json:"password" binding:"required,min=8"`
		DisplayName string `json:"displayName"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_input", "message": "valid email and password (min 8 chars) required"})
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	displayName := strings.TrimSpace(req.DisplayName)
	if displayName == "" {
		displayName = strings.Split(email, "@")[0]
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "hash_failed", "message": "failed to hash password"})
		return
	}
	u := &model.User{
		ID:           auth.NewID("usr"),
		Email:        email,
		DisplayName:  displayName,
		PasswordHash: hash,
		PlanTier:     "personal",
		MaxHosts:     5,
		CreatedAt:    time.Now().UnixMilli(),
	}
	if err := s.repo.CreateUser(u); err != nil {
		if errors.Is(err, repo.ErrAlreadyExists) {
			c.JSON(http.StatusConflict, gin.H{"error": "email_exists", "message": "该邮箱已被注册"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "store_error", "message": err.Error()})
		return
	}
	token, err := auth.SignJWT(s.cfg.JWTSecret, u.ID, u.Email, sessionTTL)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "token_failed", "message": err.Error()})
		return
	}
	s.setSessionCookie(c, token)
	c.JSON(http.StatusCreated, gin.H{"token": token, "user": sanitizeUser(u)})
}

func (s *Server) handleLogin(c *gin.Context) {
	var req struct {
		Email    string `json:"email" binding:"required"`
		Password string `json:"password" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "bad_json", "message": "请输入邮箱和密码"})
		return
	}
	u, err := s.repo.GetUserByEmail(req.Email)
	if err != nil || !auth.VerifyPassword(req.Password, u.PasswordHash) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid_credentials", "message": "邮箱或密码不正确"})
		return
	}
	token, err := auth.SignJWT(s.cfg.JWTSecret, u.ID, u.Email, sessionTTL)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "token_failed", "message": err.Error()})
		return
	}
	s.setSessionCookie(c, token)
	c.JSON(http.StatusOK, gin.H{"token": token, "user": sanitizeUser(u)})
}

func (s *Server) handleLogout(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(middleware.SessionCookieName, "", -1, "/", "", s.cfg.SecureCookies, true)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleMe(c *gin.Context) {
	u := middleware.CurrentUser(c)
	c.JSON(http.StatusOK, gin.H{"user": sanitizeUser(u)})
}

func (s *Server) handleCreatePairCode(c *gin.Context) {
	u := middleware.CurrentUser(c)
	pc, err := s.repo.CreatePairCode(auth.NewPairCode(), u.ID, pairCodeTTL)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "store_error", "message": err.Error()})
		return
	}
	baseURL := s.requestBaseURL(c.Request)
	c.JSON(http.StatusCreated, gin.H{
		"code":      pc.Code,
		"expiresAt": pc.ExpiresAt * 1000,
		"command":   fmt.Sprintf("curl -fsSL %s/install.sh | sh -s -- --pair %s", baseURL, pc.Code),
	})
}

func (s *Server) handleClaimHost(c *gin.Context) {
	var req struct {
		Code      string             `json:"code" binding:"required"`
		Name      string             `json:"name" binding:"required"`
		Kind      string             `json:"kind"`
		OS        string             `json:"os"`
		Arch      string             `json:"arch"`
		PublicKey string             `json:"publicKey"`
		Engines   []model.EngineInfo `json:"engines"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_input", "message": "code and name are required"})
		return
	}
	if req.Kind == "" {
		req.Kind = "mac"
	}
	deviceToken := auth.NewSecretToken()
	h, err := s.repo.ClaimPairCode(req.Code, &model.Host{
		ID:              auth.NewID("hst"),
		Name:            strings.TrimSpace(req.Name),
		Kind:            req.Kind,
		OS:              req.OS,
		Arch:            req.Arch,
		PublicKey:       req.PublicKey,
		DeviceTokenHash: auth.SHA256Hex(deviceToken),
		Engines:         model.EngineList(req.Engines),
	})
	if err != nil {
		switch {
		case errors.Is(err, repo.ErrInvalidPairCode):
			c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid_pair_code", "message": err.Error()})
		case errors.Is(err, repo.ErrHostLimitReached):
			c.JSON(http.StatusForbidden, gin.H{"error": "host_limit_reached", "message": err.Error()})
		default:
			c.JSON(http.StatusInternalServerError, gin.H{"error": "store_error", "message": err.Error()})
		}
		return
	}
	c.JSON(http.StatusCreated, gin.H{
		"hostId":      h.ID,
		"deviceToken": deviceToken,
		"host":        s.presentHost(h),
	})
}

func (s *Server) presentHost(h *model.Host) gin.H {
	status := "offline"
	if s.hub.IsHostOnline(h.ID) {
		status = "online"
	}
	engines := h.Engines
	if engines == nil {
		engines = model.EngineList{}
	}
	return gin.H{
		"id":         h.ID,
		"name":       h.Name,
		"kind":       h.Kind,
		"os":         h.OS,
		"arch":       h.Arch,
		"publicKey":  h.PublicKey,
		"status":     status,
		"engines":    engines,
		"createdAt":  h.CreatedAt,
		"lastSeenAt": h.LastSeenAt,
	}
}

func (s *Server) handleListHosts(c *gin.Context) {
	u := middleware.CurrentUser(c)
	hosts, err := s.repo.ListHostsByUser(u.ID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "store_error", "message": err.Error()})
		return
	}
	out := make([]gin.H, 0, len(hosts))
	for _, h := range hosts {
		out = append(out, s.presentHost(h))
	}
	c.JSON(http.StatusOK, gin.H{"hosts": out})
}

func (s *Server) handleDeleteHost(c *gin.Context) {
	u := middleware.CurrentUser(c)
	hostID := c.Param("id")
	if err := s.repo.DeleteHost(u.ID, hostID); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "host not found"})
		return
	}
	s.hub.DisconnectHost(hostID)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleListSkills(c *gin.Context) {
	u := middleware.CurrentUser(c)
	skills, err := s.repo.ListSkills(u.ID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "store_error", "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"skills": skills})
}

func (s *Server) handleInstallSkill(c *gin.Context) {
	u := middleware.CurrentUser(c)
	var req struct {
		Name        string `json:"name"`
		Source      string `json:"source" binding:"required"`
		Description string `json:"description"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.Source) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_input", "message": "source is required"})
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		parts := strings.Split(strings.TrimRight(req.Source, "/"), "/")
		name = strings.ToLower(parts[len(parts)-1])
	}
	sk := &model.Skill{
		Name:        name,
		Source:      strings.TrimSpace(req.Source),
		Description: strings.TrimSpace(req.Description),
		Enabled:     true,
		AddedAt:     time.Now().UnixMilli(),
	}
	if err := s.repo.UpsertSkill(u.ID, sk); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "store_error", "message": err.Error()})
		return
	}
	s.hub.BroadcastToUserHosts(u.ID, gin.H{
		"v":    1,
		"type": "skill.sync",
		"ts":   time.Now().UnixMilli(),
		"body": gin.H{"action": "install", "skill": sk},
	})
	c.JSON(http.StatusCreated, gin.H{"skill": sk})
}

func (s *Server) handleToggleSkill(c *gin.Context) {
	u := middleware.CurrentUser(c)
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "bad_json", "message": "invalid request body"})
		return
	}
	sk, err := s.repo.SetSkillEnabled(u.ID, c.Param("name"), req.Enabled)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "skill not found"})
		return
	}
	s.hub.BroadcastToUserHosts(u.ID, gin.H{
		"v":    1,
		"type": "skill.sync",
		"ts":   time.Now().UnixMilli(),
		"body": gin.H{"action": "toggle", "skill": sk},
	})
	c.JSON(http.StatusOK, gin.H{"skill": sk})
}

func (s *Server) handleDeleteSkill(c *gin.Context) {
	u := middleware.CurrentUser(c)
	name := c.Param("name")
	if err := s.repo.DeleteSkill(u.ID, name); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "skill not found"})
		return
	}
	s.hub.BroadcastToUserHosts(u.ID, gin.H{
		"v":    1,
		"type": "skill.sync",
		"ts":   time.Now().UnixMilli(),
		"body": gin.H{"action": "remove", "name": name},
	})
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleInstallScript(c *gin.Context) {
	base := s.requestBaseURL(c.Request)
	script := fmt.Sprintf(`#!/bin/sh
set -eu
SERVER="%s"
PAIR_CODE=""
WORKSPACE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --pair) PAIR_CODE="${2:-}"; shift 2 ;;
    --workspace) WORKSPACE="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

OS=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)
case "$ARCH" in
  arm64|aarch64) ARCH="arm64" ;;
  x86_64|amd64)  ARCH="amd64" ;;
  *) echo "Unsupported arch: $ARCH" >&2; exit 1 ;;
esac
case "$OS" in
  darwin|linux) ;;
  *) echo "Unsupported OS: $OS" >&2; exit 1 ;;
esac

BIN_DIR="$HOME/.musedesk/bin"
BIN="$BIN_DIR/musedesk-node"
mkdir -p "$BIN_DIR"
echo "Downloading musedesk-node (${OS}/${ARCH}) from ${SERVER}..."
curl -fsSL "${SERVER}/downloads/musedesk-node-${OS}-${ARCH}" -o "$BIN"
chmod +x "$BIN"
echo "Installed $BIN"

if [ -n "$PAIR_CODE" ]; then
  if [ -n "$WORKSPACE" ]; then
    exec "$BIN" pair --server "$SERVER" --code "$PAIR_CODE" --workspace "$WORKSPACE"
  else
    exec "$BIN" pair --server "$SERVER" --code "$PAIR_CODE"
  fi
else
  "$BIN" doctor
fi
`, base)
	c.Data(http.StatusOK, "text/x-shellscript; charset=utf-8", []byte(script))
}

func (s *Server) handleDownloadBinary(c *gin.Context) {
	if s.cfg.DownloadsDir == "" {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "downloads not configured"})
		return
	}
	name := filepath.Base(c.Param("file"))
	if !strings.HasPrefix(name, "musedesk-node-") || strings.Contains(name, "..") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_file", "message": "invalid binary name"})
		return
	}
	full := filepath.Join(s.cfg.DownloadsDir, name)
	if _, err := os.Stat(full); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "binary not available"})
		return
	}
	c.FileAttachment(full, name)
}

func (s *Server) handleHostWS(c *gin.Context) {
	hostID := c.Query("hostId")
	hdr := c.GetHeader("Authorization")
	if hostID == "" || !strings.HasPrefix(hdr, "Bearer ") {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized", "message": "hostId and bearer device token required"})
		return
	}
	token := strings.TrimSpace(strings.TrimPrefix(hdr, "Bearer "))
	h, err := s.repo.VerifyHostToken(hostID, auth.SHA256Hex(token))
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized", "message": "invalid host credentials"})
		return
	}
	conn, err := s.upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	peer := relay.NewPeer(auth.NewID("hp"), h.UserID, h.ID, true, conn)
	s.hub.RegisterHost(peer)
	defer s.hub.UnregisterHost(peer)

	s.hub.ServePeer(peer, func(msg []byte) {
		var env struct {
			Type string `json:"type"`
			Body struct {
				Engines []model.EngineInfo `json:"engines"`
			} `json:"body"`
		}
		if json.Unmarshal(msg, &env) == nil && env.Type == "host.capabilities" && len(env.Body.Engines) > 0 {
			_ = s.repo.UpdateHostCapabilities(h.ID, env.Body.Engines)
		}
		s.hub.ForwardFromHost(peer, msg)
	})
}

func (s *Server) handleClientWS(c *gin.Context) {
	u, err := middleware.AuthenticateUser(c.Request, s.cfg.JWTSecret, s.repo)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized", "message": "authentication required"})
		return
	}
	hostID := c.Query("hostId")
	h, err := s.repo.GetHost(hostID)
	if err != nil || h.UserID != u.ID {
		c.JSON(http.StatusForbidden, gin.H{"error": "forbidden", "message": "host not accessible"})
		return
	}
	conn, err := s.upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	peer := relay.NewPeer(auth.NewID("cp"), u.ID, h.ID, false, conn)
	replay := c.Query("replay") != "false"
	s.hub.RegisterClient(peer, replay)
	defer s.hub.UnregisterClient(peer)

	s.hub.ServePeer(peer, func(msg []byte) {
		s.hub.ForwardFromClient(peer, msg)
	})
}
