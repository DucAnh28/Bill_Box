package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/db"
	"github.com/DucAnh28/Bill_Box/backend/internal/httpapi"
	"github.com/DucAnh28/Bill_Box/backend/internal/ledger"
	"github.com/DucAnh28/Bill_Box/backend/internal/mailer"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("load config: %v", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var store *db.Store
	var authSvc *auth.Service
	var ledgerSvc *ledger.Service
	if cfg.DatabaseURL != "" {
		tokenMgr, err := auth.NewTokenManager(cfg.JWTSecret, time.Duration(cfg.JWTTTLHours)*time.Hour)
		if err != nil {
			log.Fatalf("auth configuration error: %v", err)
		}

		dbCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		store, err = db.Open(dbCtx, cfg)
		cancel()
		if err != nil {
			log.Fatalf("open database (schema=%s): %v", cfg.DBSchema, err)
		}
		defer store.Close()
		log.Printf("billbox: connected to PostgreSQL schema=%s (simple_protocol=%v)", cfg.DBSchema, cfg.ShouldUseSimpleProtocol())

		authRepo := db.NewAuthRepo(store)
		inviteMailer := mailer.NewAutoMailer(cfg)
		authSvc = auth.NewService(authRepo, tokenMgr, inviteMailer, cfg.AppBaseURL)
		ledgerSvc = ledger.NewService(db.NewLedgerRepo(store))

		if cfg.SeedAdminEmail != "" && cfg.SeedAdminPassword != "" {
			seedCtx, seedCancel := context.WithTimeout(ctx, 15*time.Second)
			err := authSvc.EnsureBootstrapAdmin(seedCtx, cfg.SeedAdminEmail, cfg.SeedAdminName, cfg.SeedAdminPassword)
			seedCancel()
			if err != nil {
				log.Fatalf("bootstrap admin (%s): %v", cfg.SeedAdminEmail, err)
			}
			log.Printf("billbox: bootstrap admin verified (%s)", cfg.SeedAdminEmail)
		} else if cfg.SeedAdminEmail != "" || cfg.SeedAdminPassword != "" {
			log.Printf("billbox: warning: both SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set to seed bootstrap admin")
		}
	} else {
		log.Printf("billbox: DATABASE_URL is empty; starting without live DB (schema=%s)", cfg.DBSchema)
	}

	router := httpapi.NewRouter(cfg, httpapi.Dependencies{
		DBHealth: store,
		Auth:     authSvc,
		Ledger:   ledgerSvc,
	})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		log.Printf("billbox: listening on %s", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case <-ctx.Done():
		log.Printf("billbox: shutdown signal received")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("billbox: graceful shutdown error: %v", err)
		}
	case err := <-errCh:
		if err != nil {
			log.Fatalf("billbox: server error: %v", err)
		}
	}
}
