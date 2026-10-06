package staff_test

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/layout"
	"shisha/server/internal/staff"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

var secret = []byte("test-secret-test-secret-test-sec")

type api struct {
	router http.Handler
	issuer *auth.Issuer
	now    time.Time
}

func newAPI(pool *pgxpool.Pool) api {
	now := time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)
	issuer := auth.NewIssuer(secret, 30*time.Minute)
	svc := staff.NewService(pool, staff.NewRepository(), venue.NewRepository(), layout.NewRepository())
	h := staff.NewHandler(svc, auth.Guard(issuer, func() time.Time { return now }))
	return api{
		router: httpx.NewRouter(httpx.RouterConfig{Logger: slog.New(slog.DiscardHandler), Pinger: pool, Registrars: []httpx.Registrar{h}}),
		issuer: issuer,
		now:    now,
	}
}

func (a api) token(t *testing.T, venueID, staffID string, issuedAt time.Time) string {
	t.Helper()
	tok, err := a.issuer.Issue(auth.Claims{StaffID: staffID, VenueID: venueID, Role: domain.RoleMaster, SessionID: "00000000-0000-4000-8000-000000000001"}, issuedAt)
	require.NoError(t, err)
	return tok
}

func (a api) get(t *testing.T, authorization string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/me", nil)
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	rec := httptest.NewRecorder()
	a.router.ServeHTTP(rec, req)
	return rec
}

func TestGetMeReturnsTheMemberVenueAndHalls(t *testing.T) {
	pool, res := seeded(t)
	a := newAPI(pool)
	rec := a.get(t, "Bearer "+a.token(t, res.VenueID, res.Staff["Ерлан"], a.now))

	require.Equal(t, http.StatusOK, rec.Code)
	require.Equal(t, "application/json; charset=utf-8", rec.Header().Get("Content-Type"))
	require.NotEmpty(t, rec.Header().Get(httpx.HeaderRequestID))

	var me domain.Me
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &me))
	require.Equal(t, "Ерлан", me.Staff.DisplayName)
	require.Equal(t, domain.RoleMaster, me.Staff.Role)
	require.Equal(t, seed.JoinCode, me.Venue.JoinCode)
	require.Equal(t, []string{seed.MainHall, seed.VIPHall}, []string{me.Halls[0].Name, me.Halls[1].Name})
}

// Contract test of the vertical: the live response has the shape of contracts/fixtures/me.json,
// which the client decoder test reads too.
func TestGetMeMatchesTheContractFixture(t *testing.T) {
	pool, res := seeded(t)
	a := newAPI(pool)
	rec := a.get(t, "Bearer "+a.token(t, res.VenueID, res.Staff["Ерлан"], a.now))
	require.Equal(t, http.StatusOK, rec.Code)

	raw, err := os.ReadFile("../../../contracts/fixtures/me.json")
	require.NoError(t, err)
	var fixture struct {
		Response json.RawMessage `json:"response"`
	}
	require.NoError(t, json.Unmarshal(raw, &fixture))
	httpxtest.RequireSameShape(t, fixture.Response, rec.Body.Bytes())
}

func TestGetMeErrors(t *testing.T) {
	pool, res := seeded(t)
	a := newAPI(pool)
	_, err := pool.Exec(t.Context(), `update staff set blocked_at = now() where id = $1`, res.Staff["Тимур"])
	require.NoError(t, err)

	cases := []struct {
		name       string
		header     string
		wantStatus int
		wantCode   string
	}{
		{"no token is unauthorized", "", http.StatusUnauthorized, "unauthorized"},
		{"a malformed token is unauthorized", "Bearer nope", http.StatusUnauthorized, "unauthorized"},
		{"an expired token is unauthorized", "Bearer " + a.token(t, res.VenueID, res.Staff["Ерлан"], a.now.Add(-time.Hour)), http.StatusUnauthorized, "unauthorized"},
		{"a token of a deleted member is unauthorized", "Bearer " + a.token(t, res.VenueID, "00000000-0000-4000-8000-0000000000aa", a.now), http.StatusUnauthorized, "unauthorized"},
		{"a token with a member of another venue is unauthorized", "Bearer " + a.token(t, "00000000-0000-4000-8000-0000000000bb", res.Staff["Ерлан"], a.now), http.StatusUnauthorized, "unauthorized"},
		{"a blocked master is forbidden", "Bearer " + a.token(t, res.VenueID, res.Staff["Тимур"], a.now), http.StatusForbidden, "forbidden"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := a.get(t, tc.header)
			require.Equal(t, tc.wantStatus, rec.Code)
			var body httpx.ErrorBody
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			require.Equal(t, tc.wantCode, body.Error.Code)
		})
	}
}

func TestDisplayNameFeedsStaffOnline(t *testing.T) {
	pool, res := seeded(t)
	svc := staff.NewService(pool, staff.NewRepository(), venue.NewRepository(), layout.NewRepository())
	name, err := svc.DisplayName(t.Context(), res.VenueID, res.Staff["Айгерим"])
	require.NoError(t, err)
	require.Equal(t, "Айгерим", name)

	_, err = svc.DisplayName(t.Context(), res.VenueID, "00000000-0000-4000-8000-0000000000aa")
	require.ErrorIs(t, err, domain.ErrUnauthorized)
}
