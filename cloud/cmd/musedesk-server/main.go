package main

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/hex"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/musedesk/musedesk/cloud/internal/api"
	"github.com/musedesk/musedesk/cloud/internal/store"
)

//go:embed all:webdist
var embeddedWeb embed.FS

const version = "0.1.0"

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func main() {
	listenAddr := envOr("MUSEDESK_LISTEN", ":8080")
	dataDir := envOr("MUSEDESK_DATA_DIR", "./data")
	publicURL := strings.TrimSpace(os.Getenv("MUSEDESK_PUBLIC_URL"))
	allowSignup := strings.EqualFold(envOr("MUSEDESK_ALLOW_SIGNUP", "false"), "true")
	secureCookies := strings.EqualFold(envOr("MUSEDESK_SECURE_COOKIES", "false"), "true")

	secretHex := strings.TrimSpace(os.Getenv("MUSEDESK_JWT_SECRET"))
	if secretHex == "" {
		b := make([]byte, 32)
		_, _ = rand.Read(b)
		secretHex = hex.EncodeToString(b)
		log.Println("WARNING: MUSEDESK_JWT_SECRET is unset; generated ephemeral secret for this run")
	}

	st, err := store.Open(dataDir)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}

	webFS, err := fs.Sub(embeddedWeb, "webdist")
	if err != nil {
		log.Fatalf("embed webdist: %v", err)
	}

	srv := api.NewServer(api.Config{
		JWTSecret:     []byte(secretHex),
		AllowSignup:   allowSignup,
		PublicURL:     publicURL,
		SecureCookies: secureCookies,
		Version:       version,
		WebFS:         webFS,
		DownloadsDir:  strings.TrimSpace(os.Getenv("MUSEDESK_DOWNLOADS_DIR")),
	}, st)

	httpServer := &http.Server{
		Addr:              listenAddr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("musedesk-server v%s listening on %s (data=%s, allowSignup=%v)", version, listenAddr, dataDir, allowSignup)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	log.Println("shutting down musedesk-server...")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
}
