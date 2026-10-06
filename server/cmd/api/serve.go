package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/auth"
	"shisha/server/internal/httpx"
	"shisha/server/internal/layout"
	"shisha/server/internal/staff"
	"shisha/server/internal/store"
	"shisha/server/internal/venue"
)

const shutdownTimeout = 10 * time.Second

// runner is a background loop (scheduler, push worker) that stops when ctx is canceled.
type runner struct {
	name string
	run  func(ctx context.Context) error
}

// runServe starts the HTTP server and the background loops and shuts all of them down on SIGINT/SIGTERM.
func runServe(ctx context.Context, a app, args []string) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	if err := fs.Parse(args); err != nil {
		return fmt.Errorf("serve flags: %w", err)
	}

	pool, err := store.NewPool(ctx, a.cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("serve: %w", err)
	}
	// Closed last: the server and the loops still use it while they drain.
	defer pool.Close()

	handler, runners := wire(a, pool)

	srv := &http.Server{
		Addr:              a.cfg.HTTPAddr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		// WriteTimeout stays 0: it would cut every WebSocket after the timeout. Plain handlers answer
		// quickly and the WS writer sets its own per-message deadline.
		IdleTimeout: 120 * time.Second,
	}

	loopCtx, stopLoops := context.WithCancel(context.WithoutCancel(ctx))
	var wg sync.WaitGroup
	for _, r := range runners {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := r.run(loopCtx); err != nil && !errors.Is(err, context.Canceled) {
				a.logger.Error("background loop stopped", "loop", r.name, "err", err)
			}
		}()
	}

	serveErr := make(chan error, 1)
	go func() {
		a.logger.Info("http server listening", "addr", a.cfg.HTTPAddr, "env", a.cfg.AppEnv)
		serveErr <- srv.ListenAndServe()
	}()

	select {
	case err := <-serveErr:
		stopLoops()
		wg.Wait()
		return fmt.Errorf("http server: %w", err)
	case <-ctx.Done():
	}

	a.logger.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	shutdownErr := srv.Shutdown(shutdownCtx)
	stopLoops()
	wg.Wait()
	if shutdownErr != nil {
		return fmt.Errorf("shutdown: %w", shutdownErr)
	}
	return nil
}

// wire builds the dependency graph: repositories → services → handlers, plus the background loops.
// Every feature registers its routes here and nowhere else.
func wire(a app, pool *pgxpool.Pool) (http.Handler, []runner) {
	issuer := auth.NewIssuer([]byte(a.cfg.JWTSecret), a.cfg.AccessTTL)
	guard := auth.Guard(issuer, time.Now)

	staffRepo := staff.NewRepository()
	venueRepo := venue.NewRepository()
	layoutRepo := layout.NewRepository()
	staffSvc := staff.NewService(pool, staffRepo, venueRepo, layoutRepo)

	registrars := []httpx.Registrar{
		staff.NewHandler(staffSvc, guard),
	}
	var runners []runner

	return httpx.NewRouter(httpx.RouterConfig{
		Logger:     a.logger,
		Pinger:     pool,
		Registrars: registrars,
	}), runners
}
