package middleware

import (
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/musedesk/musedesk/cloud/internal/auth"
	"github.com/musedesk/musedesk/cloud/internal/model"
	"github.com/musedesk/musedesk/cloud/internal/repo"
)

const (
	SessionCookieName = "musedesk_session"
	UserContextKey    = "musedesk_user"
)

func SecurityHeaders() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "no-referrer")
		c.Next()
	}
}

func StructuredLogger() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		path := c.Request.URL.Path
		if path == "/healthz" {
			return
		}
		slog.Info("http",
			"method", c.Request.Method,
			"path", path,
			"status", c.Writer.Status(),
			"latencyMs", time.Since(start).Milliseconds(),
		)
	}
}

func AuthenticateUser(r *http.Request, jwtSecret []byte, store *repo.Repository) (*model.User, error) {
	var token string
	if hdr := r.Header.Get("Authorization"); strings.HasPrefix(hdr, "Bearer ") {
		token = strings.TrimSpace(strings.TrimPrefix(hdr, "Bearer "))
	} else if cookie, err := r.Cookie(SessionCookieName); err == nil {
		token = cookie.Value
	}
	if token == "" {
		return nil, auth.ErrInvalidToken
	}
	claims, err := auth.VerifyJWT(jwtSecret, token)
	if err != nil {
		return nil, err
	}
	return store.GetUserByID(claims.Sub)
}

func AuthRequired(jwtSecret []byte, store *repo.Repository) gin.HandlerFunc {
	return func(c *gin.Context) {
		u, err := AuthenticateUser(c.Request, jwtSecret, store)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"error":   "unauthorized",
				"message": "authentication required",
			})
			return
		}
		c.Set(UserContextKey, u)
		c.Next()
	}
}

func CurrentUser(c *gin.Context) *model.User {
	v, ok := c.Get(UserContextKey)
	if !ok {
		return nil
	}
	u, _ := v.(*model.User)
	return u
}
