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

type RouterConfig struct {
	Logger     *slog.Logger
	Pinger     Pinger
	Registrars []Registrar
	// Now defaults to time.Now; tests pin it.
	Now func() time.Time
	// Proxy is the reverse proxy whose X-Forwarded-For ClientAddr believes; nil trusts nobody.
	Proxy *ProxyTrust
}

const healthTimeout = 2 * time.Second

// NewRouter assembles the mux with /healthz, every feature route and the catch-all 404,
// wrapped in RequestID → Logger → Recover → WithProxyTrust.
func NewRouter(cfg RouterConfig) http.Handler {
	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	mux := http.NewServeMux()
	mux.Handle("GET /healthz", healthz(cfg.Pinger))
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
	Status string `json:"status"`
}

func healthz(p Pinger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), healthTimeout)
		defer cancel()
		if err := p.Ping(ctx); err != nil {
			WriteError(w, r, fmt.Errorf("healthz ping: %w", err))
			return
		}
		JSON(w, r, http.StatusOK, healthBody{Status: "ok"})
	})
}
