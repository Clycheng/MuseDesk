package main

import (
	"context"
	"embed"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/musedesk/musedesk/cloud/internal/config"
	"github.com/musedesk/musedesk/cloud/internal/handler"
	"github.com/musedesk/musedesk/cloud/internal/repo"
)

//go:embed all:webdist
var embeddedWeb embed.FS

const version = "0.2.0"

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))

	cfg := config.Load(version)
	store, err := repo.Open(cfg.DataDir, cfg.DatabaseURL)
	if err != nil {
		slog.Error("failed to open database", "err", err)
		os.Exit(1)
	}
	defer store.Close()

	webFS, err := fs.Sub(embeddedWeb, "webdist")
	if err != nil {
		slog.Error("failed to mount embedded webdist", "err", err)
		os.Exit(1)
	}

	srv := handler.New(cfg, store, webFS)
	httpServer := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           srv.Engine(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		slog.Info("musedesk-server listening",
			"version", version,
			"addr", cfg.ListenAddr,
			"db", store.Driver(),
			"allowSignup", cfg.AllowSignup,
		)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("http server error", "err", err)
			os.Exit(1)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	slog.Info("shutting down musedesk-server...")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
}
