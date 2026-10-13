package httpx

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"shisha/server/internal/domain"
)

// Registrar is implemented by each feature handler; the router stays unaware of features.
type Registrar interface {
	Register(mux *http.ServeMux)
}

// Pinger is the health dependency, satisfied by *pgxpool.Pool.
type Pinger interface {
	Ping(ctx context.Context) error
}

// Heartbeat reports how long it has been since a background loop (the scheduler, the push worker)
// last completed a tick, empty ticks included (tech.md §8 v11, T28 of docs/audit-v1.md).
type Heartbeat interface {
	Age(now time.Time) time.Duration
}

type RouterConfig struct {
	Logger     *slog.Logger
	Pinger     Pinger
	Registrars []Registrar
	// Now defaults to time.Now; tests pin it.
	Now func() time.Time
	// Proxy is the reverse proxy whose X-Forwarded-For ClientAddr believes; nil trusts nobody.
	Proxy *ProxyTrust
	// Heartbeats are named background loops /healthz also checks. A nil or empty map keeps the
	// 200/500 behavior of tech.md §8 v3 (tests that do not care about this still pass).
	Heartbeats map[string]Heartbeat
}

const (
	healthTimeout = 2 * time.Second
	// staleAfter is how old a heartbeat may get before /healthz turns 503 (tech.md §8 v11).
	staleAfter = 10 * time.Second
)

// NewRouter assembles the mux with /healthz, every feature route and the catch-all 404,
// wrapped in RequestID → Logger → Recover → WithProxyTrust.
func NewRouter(cfg RouterConfig) http.Handler {
	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	mux := http.NewServeMux()
	mux.Handle("GET /healthz", healthz(cfg.Pinger, cfg.Heartbeats, now))
	for _, r := range cfg.Registrars {
		r.Register(mux)
	}
	// Matches every method and path no other pattern takes, so a wrong method also gets
	// 404 not_found in the unified format instead of ServeMux's plain-text 405.
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		WriteError(w, r, fmt.Errorf("route %s %s: %w", r.Method, r.URL.Path, domain.ErrNotFound))
	})
	return RequestID(Logger(cfg.Logger, now)(Recover(WithProxyTrust(cfg.Proxy)(mux))))
}

type healthBody struct {
	Status string            `json:"status"`
	Checks map[string]string `json:"checks,omitempty"`
}

func healthz(p Pinger, heartbeats map[string]Heartbeat, now func() time.Time) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), healthTimeout)
		defer cancel()
		if err := p.Ping(ctx); err != nil {
			WriteError(w, r, fmt.Errorf("healthz ping: %w", err))
			return
		}

		t := now()
		stale := map[string]bool{}
		degraded := false
		for name, hb := range heartbeats {
			s := hb.Age(t) > staleAfter
			stale[name] = s
			degraded = degraded || s
		}
		if !degraded {
			JSON(w, r, http.StatusOK, healthBody{Status: "ok"})
			return
		}

		// encoding/json sorts string map keys, so the body's checks come out in a stable order
		// without sorting them here.
		checks := map[string]string{"db": "ok"}
		for name, s := range stale {
			if s {
				checks[name] = "stale"
			} else {
				checks[name] = "ok"
			}
		}
		JSON(w, r, http.StatusServiceUnavailable, healthBody{Status: "degraded", Checks: checks})
	})
}
