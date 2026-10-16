// Package apitest builds API tests on a seeded database: real sessions, real tokens and the real
// router with its middleware, so a test exercises exactly what a client hits.
package apitest

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
	"shisha/server/internal/httpx"
	"shisha/server/internal/layout"
	"shisha/server/internal/realtime"
	"shisha/server/internal/shift"
	"shisha/server/internal/staff"
	"shisha/server/internal/store/storetest"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

// Secret signs every test token.
var Secret = []byte("test-secret-test-secret-test-sec")

// Start is the seed's now and the initial time of the test clock.
var Start = time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)

// AccessTTL and RefreshTTL mirror the .env.example defaults.
const (
	AccessTTL  = 30 * time.Minute
	RefreshTTL = 2160 * time.Hour
)

// Clock is a test clock the services read; Advance moves it.
type Clock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *Clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *Clock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// Env is one seeded database with the services every API test needs.
type Env struct {
	Pool   *pgxpool.Pool
	Seed   seed.Result
	Clock  *Clock
	Issuer *auth.Issuer
	Staff  *staff.Service
	Venues *venue.Service
	// Hub takes the plan.updated of Venues and cuts off the sockets of a member Staff blocks.
	Hub     *realtime.Hub
	Guard   func(http.Handler) http.Handler
	Cookies auth.RefreshCookies
	// Proxy is the trusted proxy of Router; nil trusts nobody, like an empty TRUSTED_PROXY.
	Proxy *httpx.ProxyTrust
}

// New seeds a fresh database for this test.
func New(t *testing.T) *Env {
	t.Helper()
	pool := storetest.New(t)
	res, err := seed.Run(t.Context(), pool, seed.Options{Now: Start})
	require.NoError(t, err)
	clock := &Clock{now: Start}
	issuer := auth.NewIssuer(Secret, AccessTTL)
	hub := realtime.NewHub(clock.Now, slog.New(slog.DiscardHandler))
	svc := staff.NewService(pool, staff.NewRepository(), venue.NewRepository(), layout.NewRepository(), shift.NewRepository(), issuer, hub, clock.Now,
		staff.NewJoinLimits(true, slog.New(slog.DiscardHandler)))
	return &Env{
		Pool:   pool,
		Seed:   res,
		Clock:  clock,
		Issuer: issuer,
		Staff:  svc,
		Venues: venue.NewService(venue.Config{
			Pool: pool, Venues: venue.NewRepository(), Halls: layout.NewRepository(), Bus: hub, Clock: clock.Now,
		}),
		Hub:   hub,
		Guard: auth.Guard(issuer, clock.Now, svc),
		// Production flags: the API tests check Secure and the domain as a deployed server sets them.
		Cookies: auth.RefreshCookies{Domain: "timer.example.kz", Secure: true, TTL: RefreshTTL},
	}
}

// Router is the production router with the given feature handlers.
func (e *Env) Router(registrars ...httpx.Registrar) http.Handler {
	return httpx.NewRouter(httpx.RouterConfig{
		Logger:     slog.New(slog.DiscardHandler),
		Pinger:     e.Pool,
		Registrars: registrars,
		Now:        e.Clock.Now,
		Proxy:      e.Proxy,
	})
}

// Login opens a session for the seeded member with this display name on deviceID and returns its
// access token and session id.
func (e *Env) Login(t *testing.T, name, deviceID string) (token, sessionID string) {
	t.Helper()
	id, ok := e.Seed.Staff[name]
	require.Truef(t, ok, "no seeded staff named %s", name)
	member, err := staff.NewRepository().GetByID(t.Context(), e.Pool, e.Seed.VenueID, id)
	require.NoError(t, err)
	tokens, err := e.Staff.StartSession(t.Context(), e.Pool, member, deviceID, "apitest", e.Clock.Now())
	require.NoError(t, err)
	claims, err := e.Issuer.Parse(tokens.Access, e.Clock.Now())
	require.NoError(t, err)
	return tokens.Access, claims.SessionID
}

// Request describes one call; zero fields are left out.
type Request struct {
	Method string
	Path   string
	Body   any
	// RawBody is sent as is, for malformed JSON.
	RawBody string
	Token   string
	Cookie  string
	Agent   string
	// RemoteAddr is the connection address, ip:port; empty keeps httptest's 192.0.2.1:1234.
	RemoteAddr string
	// ForwardedFor are X-Forwarded-For lines, as a proxy or a forger sends them.
	ForwardedFor []string
}

// Do runs the request through h.
func Do(t *testing.T, h http.Handler, r Request) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	switch {
	case r.RawBody != "":
		body.WriteString(r.RawBody)
	case r.Body != nil:
		require.NoError(t, json.NewEncoder(&body).Encode(r.Body))
	}
	req := httptest.NewRequestWithContext(t.Context(), r.Method, r.Path, &body)
	if body.Len() > 0 {
		req.Header.Set("Content-Type", "application/json")
	}
	if r.Token != "" {
		req.Header.Set("Authorization", "Bearer "+r.Token)
	}
	if r.Cookie != "" {
		// A request cookie carries only name and value; the flags belong to Set-Cookie.
		req.AddCookie(&http.Cookie{Name: auth.RefreshCookieName, Value: r.Cookie}) //nolint:gosec // request side, see above
	}
	if r.Agent != "" {
		req.Header.Set("User-Agent", r.Agent)
	}
	if r.RemoteAddr != "" {
		req.RemoteAddr = r.RemoteAddr
	}
	for _, f := range r.ForwardedFor {
		req.Header.Add("X-Forwarded-For", f)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// Decode reads a JSON response body into T.
func Decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	require.NoErrorf(t, json.Unmarshal(rec.Body.Bytes(), &v), "body: %s", rec.Body.String())
	return v
}

// RequireError checks the status and the error code of the unified format and returns the body.
func RequireError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) httpx.ErrorBody {
	t.Helper()
	require.Equalf(t, status, rec.Code, "body: %s", rec.Body.String())
	body := Decode[httpx.ErrorBody](t, rec)
	require.Equal(t, code, body.Error.Code)
	return body
}

// RefreshCookie returns the hk_rt cookie the response set, or nil.
func RefreshCookie(rec *httptest.ResponseRecorder) *http.Cookie {
	for _, c := range rec.Result().Cookies() {
		if c.Name == auth.RefreshCookieName {
			return c
		}
	}
	return nil
}
