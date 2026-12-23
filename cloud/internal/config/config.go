package config

import (
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"os"
	"strings"
)

type Config struct {
	ListenAddr    string
	DataDir       string
	DatabaseURL   string // Optional: postgres://... ; defaults to pure-Go SQLite in DataDir
	JWTSecret     []byte
	PublicURL     string
	AllowSignup   bool
	SecureCookies bool
	DownloadsDir  string
	Version       string
	GinMode       string
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func Load(version string) Config {
	secretHex := strings.TrimSpace(os.Getenv("MUSEDESK_JWT_SECRET"))
	if secretHex == "" {
		b := make([]byte, 32)
		_, _ = rand.Read(b)
		secretHex = hex.EncodeToString(b)
		slog.Warn("MUSEDESK_JWT_SECRET is unset; generated ephemeral secret for this run")
	}

	return Config{
		ListenAddr:    envOr("MUSEDESK_LISTEN", ":8080"),
		DataDir:       envOr("MUSEDESK_DATA_DIR", "./data"),
		DatabaseURL:   strings.TrimSpace(os.Getenv("DATABASE_URL")),
		JWTSecret:     []byte(secretHex),
		PublicURL:     strings.TrimRight(strings.TrimSpace(os.Getenv("MUSEDESK_PUBLIC_URL")), "/"),
		AllowSignup:   strings.EqualFold(envOr("MUSEDESK_ALLOW_SIGNUP", "false"), "true"),
		SecureCookies: strings.EqualFold(envOr("MUSEDESK_SECURE_COOKIES", "false"), "true"),
		DownloadsDir:  strings.TrimSpace(os.Getenv("MUSEDESK_DOWNLOADS_DIR")),
		Version:       version,
		GinMode:       envOr("GIN_MODE", "release"),
	}
}
