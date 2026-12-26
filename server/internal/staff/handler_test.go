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
	"shisha/server/internal/realtime"
	"shisha/server/internal/staff"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

var secret = []byte("test-secret-test-secret-test-sec")

// noKick stands in for the hub where no test blocks anyone.
type noKick struct{}

func (noKick) DisconnectStaff(string, string) {}

type api struct {
	router http.Handler
	issuer *auth.Issuer
	pool   *pgxpool.Pool
	svc    *staff.Service
	now    time.Time
}

func newAPI(pool *pgxpool.Pool) api {
	now := time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)
	issuer := auth.NewIssuer(secret, 30*time.Minute)
	svc := staff.NewService(pool, staff.NewRepository(), venue.NewRepository(), layout.NewRepository(), realtime.NewHub(func() time.Time { return now }, slog.New(slog.DiscardHandler)), issuer, noKick{}, func() time.Time { return now },
		staff.NewJoinLimits(true, slog.New(slog.DiscardHandler)))
	h := staff.NewHandler(svc, auth.Guard(issuer, func() time.Time { return now }, svc), auth.RefreshCookies{Domain: "localhost", TTL: time.Hour})
	return api{
		router: httpx.NewRouter(httpx.RouterConfig{Logger: slog.New(slog.DiscardHandler), Pinger: pool, Registrars: []httpx.Registrar{h}}),
		issuer: issuer,
		pool:   pool,
		svc:    svc,
		now:    now,
	}
}

// session opens a real session for the member, as a login would.
func (a api) session(t *testing.T, staffID string) string {
	t.Helper()
	id, err := staff.NewRepository().UpsertSession(t.Context(), a.pool, staffID, "test-device", "test", "hash-"+staffID, a.now)
	require.NoError(t, err)
	return id
}

func (a api) token(t *testing.T, venueID, staffID string, issuedAt time.Time) string {
	t.Helper()
	return a.tokenFor(t, venueID, staffID, a.session(t, staffID), issuedAt)
}

func (a api) tokenFor(t *testing.T, venueID, staffID, sessionID string, issuedAt time.Time) string {
	t.Helper()
	tok, err := a.issuer.Issue(auth.Claims{StaffID: staffID, VenueID: venueID, Role: domain.RoleMaster, SessionID: sessionID}, issuedAt)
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
	require.Empty(t, me.Venue.JoinCode, "tech.md §7 v13: only owner and admin see the real code")
	require.Equal(t, []string{seed.MainHall, seed.VIPHall}, []string{me.Halls[0].Name, me.Halls[1].Name})
}

// tech.md §7 v13, T6: owner and admin still see the real join code GET /me hides from a master.
func TestGetMeShowsTheRealJoinCodeToOwnerAndAdmin(t *testing.T) {
	pool, res := seeded(t)
	a := newAPI(pool)
	_, err := pool.Exec(t.Context(), `update staff set role = 'admin' where display_name = 'Тимур'`)
	require.NoError(t, err)

	for _, name := range []string{seed.Owner, "Тимур"} {
		rec := a.get(t, "Bearer "+a.token(t, res.VenueID, res.Staff[name], a.now))
		var me domain.Me
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &me))
		require.Equal(t, seed.JoinCode, me.Venue.JoinCode, "%s should see the real code", name)
	}
}

// tech.md §7 v13, P2: GET /me answers whether the caller's own shift is open, since nothing else on
// a cold start tells a reloaded app. The owner never has a shift row at all.
func TestGetMeReportsTheCallersOwnShift(t *testing.T) {
	pool, res := seeded(t)
	a := newAPI(pool)

	rec := a.get(t, "Bearer "+a.token(t, res.VenueID, res.Staff["Ерлан"], a.now))
	var me domain.Me
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &me))
	require.True(t, me.Staff.OnShift, "the seed opens a shift for every master")
	require.NotNil(t, me.Staff.ShiftStartedAt)

	_, err := pool.Exec(t.Context(), `update shifts set ended_at = now() where staff_id = $1`, res.Staff["Ерлан"])
	require.NoError(t, err)
	rec = a.get(t, "Bearer "+a.token(t, res.VenueID, res.Staff["Ерлан"], a.now))
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &me))
	require.False(t, me.Staff.OnShift)
	require.Nil(t, me.Staff.ShiftStartedAt)

	rec = a.get(t, "Bearer "+a.token(t, res.VenueID, res.Staff[seed.Owner], a.now))
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &me))
	require.False(t, me.Staff.OnShift, "the owner never has a shift row")
	require.Nil(t, me.Staff.ShiftStartedAt)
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
		{"a token of a deleted member is unauthorized", "Bearer " + a.tokenFor(t, res.VenueID, "00000000-0000-4000-8000-0000000000aa", "00000000-0000-4000-8000-000000000001", a.now), http.StatusUnauthorized, "unauthorized"},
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

// tech.md §8 v4: every guarded request checks the member and the session in the database.
func TestAuthorize(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	a := newAPI(pool)
	erlan := a.session(t, res.Staff["Ерлан"])
	timur := a.session(t, res.Staff["Тимур"])
	revoked := a.session(t, res.Staff["Айгерим"])
	_, err := pool.Exec(ctx, `update staff_sessions set revoked_at = now() where id = $1`, revoked)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update staff set blocked_at = now() where id = $1`, res.Staff["Тимур"])
	require.NoError(t, err)

	member, err := a.svc.Authorize(ctx, auth.Claims{StaffID: res.Staff["Ерлан"], VenueID: res.VenueID, Role: domain.RoleMaster, SessionID: erlan})
	require.NoError(t, err)
	require.Equal(t, "Ерлан", member.DisplayName)

	cases := []struct {
		name    string
		claims  auth.Claims
		wantErr error
	}{
		{"a revoked session is unauthorized", auth.Claims{StaffID: res.Staff["Айгерим"], VenueID: res.VenueID, SessionID: revoked}, domain.ErrUnauthorized},
		{"a session of another member is unauthorized", auth.Claims{StaffID: res.Staff["Ерлан"], VenueID: res.VenueID, SessionID: timur}, domain.ErrUnauthorized},
		{"a member of another venue is unauthorized", auth.Claims{StaffID: res.Staff["Ерлан"], VenueID: "00000000-0000-4000-8000-0000000000bb", SessionID: erlan}, domain.ErrUnauthorized},
		{"a malformed session id is unauthorized", auth.Claims{StaffID: res.Staff["Ерлан"], VenueID: res.VenueID, SessionID: "devtoken"}, domain.ErrUnauthorized},
		{"a blocked master is forbidden", auth.Claims{StaffID: res.Staff["Тимур"], VenueID: res.VenueID, SessionID: timur}, domain.ErrForbidden},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := a.svc.Authorize(ctx, tc.claims)
			require.ErrorIs(t, err, tc.wantErr)
		})
	}
}

func TestGuardTakesTheRoleFromTheDatabase(t *testing.T) {
	pool, res := seeded(t)
	a := newAPI(pool)
	// The token says master; the owner promoted Ерлан meanwhile.
	tok := a.token(t, res.VenueID, res.Staff["Ерлан"], a.now)
	_, err := pool.Exec(t.Context(), `update staff set role = 'admin' where id = $1`, res.Staff["Ерлан"])
	require.NoError(t, err)

	rec := a.get(t, "Bearer "+tok)
	require.Equal(t, http.StatusOK, rec.Code)
	var me domain.Me
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &me))
	require.Equal(t, domain.RoleAdmin, me.Staff.Role)
}

func TestLogoutEndsAccessBeforeTheTokenExpires(t *testing.T) {
	pool, res := seeded(t)
	a := newAPI(pool)
	tok := a.token(t, res.VenueID, res.Staff["Ерлан"], a.now)
	require.Equal(t, http.StatusOK, a.get(t, "Bearer "+tok).Code)

	require.NoError(t, staff.NewRepository().RevokeByRefreshHash(t.Context(), pool, "hash-"+res.Staff["Ерлан"], a.now))
	rec := a.get(t, "Bearer "+tok)
	require.Equal(t, http.StatusUnauthorized, rec.Code)
}
