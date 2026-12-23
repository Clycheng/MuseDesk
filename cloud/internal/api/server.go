package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"github.com/musedesk/musedesk/cloud/internal/auth"
	"github.com/musedesk/musedesk/cloud/internal/relay"
	"github.com/musedesk/musedesk/cloud/internal/store"
)

const (
	sessionCookieName = "musedesk_session"
	sessionTTL        = 7 * 24 * time.Hour
	pairCodeTTL       = 10 * time.Minute
)

type Config struct {
	JWTSecret     []byte
	AllowSignup   bool
	PublicURL     string
	SecureCookies bool
	Version       string
	WebFS         fs.FS
	DownloadsDir  string
}

type Server struct {
	cfg      Config
	store    *store.Store
	hub      *relay.Hub
	mux      *http.ServeMux
	upgrader websocket.Upgrader
}

func NewServer(cfg Config, st *store.Store) *Server {
	s := &Server{
		cfg:   cfg,
		store: st,
		mux:   http.NewServeMux(),
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 4096,
			CheckOrigin: func(r *http.Request) bool {
				origin := r.Header.Get("Origin")
				if origin == "" {
					return true // Non-browser clients such as musedesk-node
				}
				if cfg.PublicURL != "" && strings.HasPrefix(origin, strings.TrimRight(cfg.PublicURL, "/")) {
					return true
				}
				// Allow same-host origin
				return strings.Contains(origin, "://"+r.Host)
			},
		},
	}
	s.hub = relay.NewHub(func(hostID string, online bool) {
		st.TouchHost(hostID)
	})
	s.routes()
	return s
}

func (s *Server) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		s.mux.ServeHTTP(w, r)
	})
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /healthz", s.handleHealth)
	s.mux.HandleFunc("GET /install.sh", s.handleInstallScript)
	s.mux.HandleFunc("GET /downloads/{file}", s.handleDownloadBinary)

	// Auth
	s.mux.HandleFunc("POST /api/auth/register", s.handleRegister)
	s.mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	s.mux.HandleFunc("POST /api/auth/logout", s.handleLogout)
	s.mux.HandleFunc("GET /api/auth/me", s.handleMe)

	// Hosts & pairing
	s.mux.HandleFunc("POST /api/hosts/pair-code", s.handleCreatePairCode)
	s.mux.HandleFunc("POST /api/hosts/claim", s.handleClaimHost)
	s.mux.HandleFunc("GET /api/hosts", s.handleListHosts)
	s.mux.HandleFunc("DELETE /api/hosts/{id}", s.handleDeleteHost)

	// Account-level unified skills
	s.mux.HandleFunc("GET /api/skills", s.handleListSkills)
	s.mux.HandleFunc("POST /api/skills", s.handleInstallSkill)
	s.mux.HandleFunc("PATCH /api/skills/{name}", s.handleToggleSkill)
	s.mux.HandleFunc("DELETE /api/skills/{name}", s.handleDeleteSkill)

	// WebSocket relay endpoints
	s.mux.HandleFunc("GET /ws/host", s.handleHostWS)
	s.mux.HandleFunc("GET /ws/client", s.handleClientWS)

	// Static Web UI: landing page (/), real workspace (/app), interactive demo (/demo)
	if s.cfg.WebFS != nil {
		serveHTML := func(name string) http.HandlerFunc {
			return func(w http.ResponseWriter, r *http.Request) {
				b, err := fs.ReadFile(s.cfg.WebFS, name)
				if err != nil {
					http.NotFound(w, r)
					return
				}
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				w.Header().Set("Cache-Control", "no-cache")
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write(b)
			}
		}
		s.mux.HandleFunc("GET /{$}", serveHTML("landing.html"))
		s.mux.HandleFunc("GET /app", serveHTML("app.html"))
		s.mux.HandleFunc("GET /app/", serveHTML("app.html"))
		s.mux.HandleFunc("GET /demo", serveHTML("demo.html"))
		s.mux.HandleFunc("GET /demo/", serveHTML("demo.html"))
		fileServer := http.FileServer(http.FS(s.cfg.WebFS))
		s.mux.Handle("/", fileServer)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]any{"error": code, "message": msg})
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	return dec.Decode(dst)
}

func (s *Server) authenticateUser(r *http.Request) (*store.User, error) {
	var token string
	if hdr := r.Header.Get("Authorization"); strings.HasPrefix(hdr, "Bearer ") {
		token = strings.TrimSpace(strings.TrimPrefix(hdr, "Bearer "))
	} else if c, err := r.Cookie(sessionCookieName); err == nil {
		token = c.Value
	}
	if token == "" {
		return nil, auth.ErrInvalidToken
	}
	claims, err := auth.VerifyJWT(s.cfg.JWTSecret, token)
	if err != nil {
		return nil, err
	}
	return s.store.GetUserByID(claims.Sub)
}

func (s *Server) setSessionCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   s.cfg.SecureCookies,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(sessionTTL.Seconds()),
	})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":      "ok",
		"version":     s.cfg.Version,
		"onlineHosts": s.hub.OnlineHostCount(),
		"initialized": s.store.UserCount() > 0,
		"allowSignup": s.cfg.AllowSignup,
	})
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	// Always allow registering the very first admin user; gate subsequent signups by config.
	if s.store.UserCount() > 0 && !s.cfg.AllowSignup {
		writeError(w, http.StatusForbidden, "signup_disabled", "public registration is disabled on this server")
		return
	}
	var req struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		DisplayName string `json:"displayName"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", "invalid request body")
		return
	}
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	if !strings.Contains(req.Email, "@") || len(req.Password) < 8 {
		writeError(w, http.StatusBadRequest, "invalid_input", "valid email and password (min 8 chars) required")
		return
	}
	if strings.TrimSpace(req.DisplayName) == "" {
		req.DisplayName = strings.Split(req.Email, "@")[0]
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "hash_failed", "failed to hash password")
		return
	}
	u := &store.User{
		ID:           auth.NewID("usr"),
		Email:        req.Email,
		DisplayName:  strings.TrimSpace(req.DisplayName),
		PasswordHash: hash,
		Plan:         store.Plan{Tier: "personal", MaxHosts: 5},
		CreatedAt:    time.Now().UnixMilli(),
	}
	if err := s.store.CreateUser(u); err != nil {
		if errors.Is(err, store.ErrAlreadyExists) {
			writeError(w, http.StatusConflict, "email_exists", "an account with this email already exists")
			return
		}
		writeError(w, http.StatusInternalServerError, "store_error", err.Error())
		return
	}
	token, err := auth.SignJWT(s.cfg.JWTSecret, u.ID, u.Email, sessionTTL)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "token_failed", err.Error())
		return
	}
	s.setSessionCookie(w, token)
	writeJSON(w, http.StatusCreated, map[string]any{
		"token": token,
		"user":  sanitizeUser(u),
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", "invalid request body")
		return
	}
	u, err := s.store.GetUserByEmail(req.Email)
	if err != nil || !auth.VerifyPassword(req.Password, u.PasswordHash) {
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "invalid email or password")
		return
	}
	token, err := auth.SignJWT(s.cfg.JWTSecret, u.ID, u.Email, sessionTTL)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "token_failed", err.Error())
		return
	}
	s.setSessionCookie(w, token)
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"user":  sanitizeUser(u),
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   s.cfg.SecureCookies,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": sanitizeUser(u)})
}

func sanitizeUser(u *store.User) map[string]any {
	return map[string]any{
		"id":          u.ID,
		"email":       u.Email,
		"displayName": u.DisplayName,
		"plan":        u.Plan,
		"createdAt":   u.CreatedAt,
	}
}

func (s *Server) handleCreatePairCode(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	pc, err := s.store.CreatePairCode(auth.NewPairCode(), u.ID, pairCodeTTL)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "store_error", err.Error())
		return
	}
	baseURL := s.cfg.PublicURL
	if baseURL == "" {
		scheme := "http"
		if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
			scheme = "https"
		}
		baseURL = scheme + "://" + r.Host
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"code":      pc.Code,
		"expiresAt": pc.ExpiresAt,
		"command":   fmt.Sprintf("curl -fsSL %s/install.sh | sh -s -- --pair %s", strings.TrimRight(baseURL, "/"), pc.Code),
	})
}

func (s *Server) requestBaseURL(r *http.Request) string {
	if s.cfg.PublicURL != "" {
		return strings.TrimRight(s.cfg.PublicURL, "/")
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func (s *Server) handleInstallScript(w http.ResponseWriter, r *http.Request) {
	base := s.requestBaseURL(r)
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
	w.Header().Set("Content-Type", "text/x-shellscript; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(script))
}

func (s *Server) handleDownloadBinary(w http.ResponseWriter, r *http.Request) {
	if s.cfg.DownloadsDir == "" {
		writeError(w, http.StatusNotFound, "not_found", "downloads not configured")
		return
	}
	name := filepath.Base(r.PathValue("file"))
	if !strings.HasPrefix(name, "musedesk-node-") || strings.Contains(name, "..") {
		writeError(w, http.StatusBadRequest, "invalid_file", "invalid binary name")
		return
	}
	full := filepath.Join(s.cfg.DownloadsDir, name)
	if _, err := os.Stat(full); err != nil {
		writeError(w, http.StatusNotFound, "not_found", "binary not available")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", name))
	http.ServeFile(w, r, full)
}

func (s *Server) handleClaimHost(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code      string             `json:"code"`
		Name      string             `json:"name"`
		Kind      string             `json:"kind"`
		OS        string             `json:"os"`
		Arch      string             `json:"arch"`
		PublicKey string             `json:"publicKey"`
		Engines   []store.EngineInfo `json:"engines"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", "invalid request body")
		return
	}
	if strings.TrimSpace(req.Code) == "" || strings.TrimSpace(req.Name) == "" {
		writeError(w, http.StatusBadRequest, "invalid_input", "code and name are required")
		return
	}
	if req.Kind == "" {
		req.Kind = "mac"
	}
	deviceToken := auth.NewSecretToken()
	h, err := s.store.ClaimPairCode(req.Code, &store.Host{
		ID:              auth.NewID("hst"),
		Name:            strings.TrimSpace(req.Name),
		Kind:            req.Kind,
		OS:              req.OS,
		Arch:            req.Arch,
		PublicKey:       req.PublicKey,
		DeviceTokenHash: auth.SHA256Hex(deviceToken),
		Engines:         req.Engines,
	})
	if err != nil {
		switch {
		case errors.Is(err, store.ErrInvalidPairCode):
			writeError(w, http.StatusUnauthorized, "invalid_pair_code", err.Error())
		case errors.Is(err, store.ErrHostLimitReached):
			writeError(w, http.StatusForbidden, "host_limit_reached", err.Error())
		default:
			writeError(w, http.StatusInternalServerError, "store_error", err.Error())
		}
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"hostId":      h.ID,
		"deviceToken": deviceToken,
		"host":        s.presentHost(h),
	})
}

func (s *Server) presentHost(h *store.Host) map[string]any {
	status := "offline"
	if s.hub.IsHostOnline(h.ID) {
		status = "online"
	}
	engines := h.Engines
	if engines == nil {
		engines = []store.EngineInfo{}
	}
	return map[string]any{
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

func (s *Server) handleListHosts(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	hosts := s.store.ListHostsByUser(u.ID)
	out := make([]map[string]any, 0, len(hosts))
	for _, h := range hosts {
		out = append(out, s.presentHost(h))
	}
	writeJSON(w, http.StatusOK, map[string]any{"hosts": out})
}

func (s *Server) handleDeleteHost(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	hostID := r.PathValue("id")
	if err := s.store.DeleteHost(u.ID, hostID); err != nil {
		writeError(w, http.StatusNotFound, "not_found", "host not found")
		return
	}
	s.hub.DisconnectHost(hostID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleListSkills(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"skills": s.store.ListSkills(u.ID)})
}

func (s *Server) handleInstallSkill(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	var req struct {
		Name        string `json:"name"`
		Source      string `json:"source"`
		Description string `json:"description"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Source) == "" {
		writeError(w, http.StatusBadRequest, "invalid_input", "source is required")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		parts := strings.Split(strings.TrimRight(req.Source, "/"), "/")
		name = strings.ToLower(parts[len(parts)-1])
	}
	sk := &store.Skill{
		Name:        name,
		Source:      strings.TrimSpace(req.Source),
		Description: strings.TrimSpace(req.Description),
		Enabled:     true,
		AddedAt:     time.Now().UnixMilli(),
	}
	if err := s.store.UpsertSkill(u.ID, sk); err != nil {
		writeError(w, http.StatusInternalServerError, "store_error", err.Error())
		return
	}
	s.hub.BroadcastToUserHosts(u.ID, map[string]any{
		"v":    1,
		"type": "skill.sync",
		"ts":   time.Now().UnixMilli(),
		"body": map[string]any{"action": "install", "skill": sk},
	})
	writeJSON(w, http.StatusCreated, map[string]any{"skill": sk})
}

func (s *Server) handleToggleSkill(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", "invalid request body")
		return
	}
	sk, err := s.store.SetSkillEnabled(u.ID, r.PathValue("name"), req.Enabled)
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found", "skill not found")
		return
	}
	s.hub.BroadcastToUserHosts(u.ID, map[string]any{
		"v":    1,
		"type": "skill.sync",
		"ts":   time.Now().UnixMilli(),
		"body": map[string]any{"action": "toggle", "skill": sk},
	})
	writeJSON(w, http.StatusOK, map[string]any{"skill": sk})
}

func (s *Server) handleDeleteSkill(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	name := r.PathValue("name")
	if err := s.store.DeleteSkill(u.ID, name); err != nil {
		writeError(w, http.StatusNotFound, "not_found", "skill not found")
		return
	}
	s.hub.BroadcastToUserHosts(u.ID, map[string]any{
		"v":    1,
		"type": "skill.sync",
		"ts":   time.Now().UnixMilli(),
		"body": map[string]any{"action": "remove", "name": name},
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleHostWS(w http.ResponseWriter, r *http.Request) {
	hostID := r.URL.Query().Get("hostId")
	hdr := r.Header.Get("Authorization")
	if hostID == "" || !strings.HasPrefix(hdr, "Bearer ") {
		writeError(w, http.StatusUnauthorized, "unauthorized", "hostId and bearer device token required")
		return
	}
	token := strings.TrimSpace(strings.TrimPrefix(hdr, "Bearer "))
	h, err := s.store.VerifyHostToken(hostID, auth.SHA256Hex(token))
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "invalid host credentials")
		return
	}
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	peer := relay.NewPeer(auth.NewID("hp"), h.UserID, h.ID, true, conn)
	s.hub.RegisterHost(peer)
	defer s.hub.UnregisterHost(peer)

	s.hub.ServePeer(peer, func(msg []byte) {
		// Intercept plaintext capability metadata updates; forward all frames untouched.
		var env struct {
			Type string `json:"type"`
			Body struct {
				Engines []store.EngineInfo `json:"engines"`
			} `json:"body"`
		}
		if json.Unmarshal(msg, &env) == nil && env.Type == "host.capabilities" && len(env.Body.Engines) > 0 {
			_ = s.store.UpdateHostCapabilities(h.ID, env.Body.Engines)
		}
		s.hub.ForwardFromHost(peer, msg)
	})
}

func (s *Server) handleClientWS(w http.ResponseWriter, r *http.Request) {
	u, err := s.authenticateUser(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	hostID := r.URL.Query().Get("hostId")
	h, err := s.store.GetHost(hostID)
	if err != nil || h.UserID != u.ID {
		writeError(w, http.StatusForbidden, "forbidden", "host not accessible")
		return
	}
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	peer := relay.NewPeer(auth.NewID("cp"), u.ID, h.ID, false, conn)
	replay := r.URL.Query().Get("replay") != "false"
	s.hub.RegisterClient(peer, replay)
	defer s.hub.UnregisterClient(peer)

	s.hub.ServePeer(peer, func(msg []byte) {
		s.hub.ForwardFromClient(peer, msg)
	})
}
