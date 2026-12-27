package main

import (
	"embed"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"strings"

	"github.com/musedesk/musedesk/relay/internal/server"
	"github.com/musedesk/musedesk/relay/internal/store"
)

//go:embed all:webdist
var embeddedWeb embed.FS

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))

	listen := envOr("MUSEDESK_LISTEN", ":8080")
	dataDir := envOr("MUSEDESK_DATA_DIR", "./data")
	downloadsDir := envOr("MUSEDESK_DOWNLOADS_DIR", "./downloads")
	publicURL := os.Getenv("MUSEDESK_PUBLIC_URL")
	noAuth := strings.EqualFold(os.Getenv("MUSEDESK_NO_AUTH"), "true")
	secureCookies := strings.EqualFold(os.Getenv("MUSEDESK_SECURE_COOKIES"), "true")
	accessToken := strings.TrimSpace(os.Getenv("MUSEDESK_ACCESS_TOKEN"))
	if !noAuth && accessToken == "" {
		accessToken = "mdk_" + store.RandomHex(16)
		slog.Warn("MUSEDESK_ACCESS_TOKEN not set; generated ephemeral self-hosted access token", "token", accessToken)
	}

	st, err := store.Open(dataDir)
	if err != nil {
		slog.Error("open relay store failed", "err", err)
		os.Exit(1)
	}
	defer st.Close()

	webFS, _ := fs.Sub(embeddedWeb, "webdist")
	srv := server.New(server.Config{
		ListenAddr:    listen,
		DataDir:       dataDir,
		DownloadsDir:  downloadsDir,
		PublicURL:     publicURL,
		AccessToken:   accessToken,
		NoAuth:        noAuth,
		SecureCookies: secureCookies,
	}, st, webFS)

	slog.Info("MuseDesk OSS Relay listening", "version", server.Version, "addr", listen, "authRequired", !noAuth)
	if err := http.ListenAndServe(listen, srv.Router()); err != nil {
		slog.Error("server exited", "err", err)
		os.Exit(1)
	}
}

func envOr(k, fb string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return fb
}
