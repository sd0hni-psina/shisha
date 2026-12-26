package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/account"
	"shisha/server/internal/auth"
	"shisha/server/internal/cleanup"
	"shisha/server/internal/config"
	"shisha/server/internal/hookah"
	"shisha/server/internal/httpx"
	"shisha/server/internal/layout"
	"shisha/server/internal/push"
	"shisha/server/internal/realtime"
	"shisha/server/internal/scheduler"
	"shisha/server/internal/shift"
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

	pool, err := store.NewPool(ctx, a.cfg.DatabaseURL, poolOptions(a.cfg))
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
		a.logger.Info("http server listening", "addr", a.cfg.HTTPAddr, "env", a.cfg.AppEnv,
			"trusted_proxy", a.cfg.TrustedProxy, "addr_limits", a.cfg.AddrLimits)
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
	cookies := auth.RefreshCookies{Domain: a.cfg.CookieDomain, Secure: a.cfg.SecureCookies(), TTL: a.cfg.RefreshTTL}

	staffRepo := staff.NewRepository()
	venueRepo := venue.NewRepository()
	layoutRepo := layout.NewRepository()
	hookahRepo := hookah.NewRepository()
	pushRepo := push.NewRepository()
	shiftRepo := shift.NewRepository()

	hub := realtime.NewHub(time.Now, a.logger)
	staffSvc := staff.NewService(pool, staffRepo, venueRepo, layoutRepo, hub, issuer, hub, time.Now, staff.NewJoinLimits(a.cfg.AddrLimits, a.logger))
	venueSvc := venue.NewService(venue.Config{Pool: pool, Venues: venueRepo, Halls: layoutRepo, Bus: hub, Clock: time.Now})
	accountSvc := account.NewService(account.Config{
		Pool:       pool,
		Accounts:   account.NewRepository(),
		StaffRepo:  staffRepo,
		Staff:      staffSvc,
		VenueRepo:  venueRepo,
		Venues:     venueSvc,
		Hasher:     auth.NewPasswordHasher(auth.DefaultPasswordIterations),
		Issuer:     issuer,
		RefreshTTL: a.cfg.RefreshTTL,
		Clock:      time.Now,
		Limits:     account.NewLimits(a.cfg.AddrLimits),
	})
	guard := auth.Guard(issuer, time.Now, staffSvc)
	layoutSvc := layout.NewService(pool, layoutRepo, hub, time.Now)
	// One lock for hookah writes and scheduler steps keeps each room's events in commit order.
	hookahWrites := &sync.Mutex{}
	hookahSvc := hookah.NewService(hookah.Config{
		Pool: pool, Hookahs: hookahRepo, Layout: layoutRepo, Venues: venueRepo,
		Bus: hub, Presence: hub, Clock: time.Now, Writes: hookahWrites,
	})
	shiftSvc := shift.NewService(shift.Config{
		Pool: pool, Shifts: shiftRepo, Staff: staffRepo, Hookahs: hookahRepo, Halls: layoutRepo,
		Bus: hub, Clock: time.Now, Writes: hookahWrites,
	})

	registrars := []httpx.Registrar{
		account.NewHandler(accountSvc, cookies),
		staff.NewHandler(staffSvc, guard, cookies),
		venue.NewHandler(venueSvc, guard),
		layout.NewHandler(layoutSvc, guard),
		hookah.NewHandler(hookahSvc, guard),
		shift.NewHandler(shiftSvc, guard),
		push.NewHandler(a.cfg.VAPIDPublicKey, push.NewService(pool, pushRepo, time.Now), guard),
		realtime.NewHandler(realtime.HandlerConfig{
			Hub:            hub,
			Issuer:         issuer,
			Snapshotter:    hookahSvc,
			Staff:          staffSvc,
			Clock:          time.Now,
			Logger:         a.logger,
			AllowedOrigins: originHosts(a.cfg.PublicOrigin),
			AnyOrigin:      !a.cfg.IsProd(),
			EchoDisabled:   a.cfg.IsProd(),
		}),
	}

	worker := push.NewWorker(push.WorkerConfig{
		Pool: pool, Repo: pushRepo, Sender: newSender(a),
		Clock: time.Now, Tick: a.cfg.PushTick, Logger: a.logger, Workers: a.cfg.PushWorkers,
	})
	sched := scheduler.New(scheduler.Config{
		Pool: pool, Hookahs: hookahRepo, Push: pushRepo, Bus: hub,
		Clock: time.Now, Tick: a.cfg.SchedulerTick, Logger: a.logger, Writes: hookahWrites, WakePush: worker.Wake,
	})
	cleaner := cleanup.New(cleanup.Config{
		Pool: pool, Repo: cleanup.NewRepository(),
		Clock: time.Now, Tick: a.cfg.CleanupTick, RefreshTTL: a.cfg.RefreshTTL, Logger: a.logger,
	})
	runners := []runner{
		{name: "scheduler", run: sched.Run},
		{name: "push worker", run: worker.Run},
		{name: "cleanup", run: cleaner.Run},
	}

	return httpx.NewRouter(httpx.RouterConfig{
		Logger:     a.logger,
		Pinger:     pool,
		Registrars: registrars,
		Proxy:      httpx.NewProxyTrust(a.cfg.TrustedProxy, net.DefaultResolver.LookupNetIP, time.Now),
		Heartbeats: map[string]httpx.Heartbeat{"scheduler": sched, "push": worker},
	}), runners
}

// newSender picks the push provider: fake everywhere except where real VAPID keys are configured.
func newSender(a app) push.Sender {
	if a.cfg.PushProvider == config.PushWebPush {
		return push.NewWebPushSender(a.cfg.VAPIDPublicKey, a.cfg.VAPIDPrivateKey, a.cfg.VAPIDSubject, a.logger)
	}
	return push.NewFakeSender(a.logger)
}

// originHosts turns PUBLIC_ORIGIN into the host pattern the WS origin check accepts.
func originHosts(publicOrigin string) []string {
	u, err := url.Parse(publicOrigin)
	if err != nil || u.Host == "" {
		return nil
	}
	return []string{u.Host}
}
