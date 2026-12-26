package staff_test

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/layout"
	"shisha/server/internal/realtime"
	"shisha/server/internal/staff"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

type kick struct {
	venueID, staffID string
	// blockedInDB is blocked_at read on another connection at the time of the kick.
	blockedInDB bool
}

// kickLog records DisconnectStaff and reads the block from its own connection, which proves the
// sockets are cut off after the commit.
type kickLog struct {
	mu    sync.Mutex
	pool  *pgxpool.Pool
	t     *testing.T
	kicks []kick
}

func (k *kickLog) DisconnectStaff(venueID, staffID string) {
	var blocked bool
	require.NoError(k.t, k.pool.QueryRow(context.Background(), `select blocked_at is not null from staff where id = $1`, staffID).Scan(&blocked))
	k.mu.Lock()
	defer k.mu.Unlock()
	k.kicks = append(k.kicks, kick{venueID: venueID, staffID: staffID, blockedInDB: blocked})
}

func (k *kickLog) take() []kick {
	k.mu.Lock()
	defer k.mu.Unlock()
	out := k.kicks
	k.kicks = nil
	return out
}

// updateLog records the staff.updated of the service: one entry per message, the member it names.
type updateLog struct {
	mu  sync.Mutex
	ids []string
}

func (u *updateLog) Publish(_, _, eventType string, data any) {
	d, ok := data.(realtime.StaffUpdatedData)
	if !ok || eventType != realtime.TypeStaffUpdated {
		return
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	u.ids = append(u.ids, d.StaffID)
}

func (u *updateLog) take() []string {
	u.mu.Lock()
	defer u.mu.Unlock()
	out := u.ids
	u.ids = nil
	return out
}

type manageFixture struct {
	env    *apitest.Env
	h      http.Handler
	kicks  *kickLog
	bus    *updateLog
	tokens map[string]string
}

const (
	erlan   = "Ерлан"
	timur   = "Тимур"
	aigerim = "Айгерим"
)

// setupManage makes Айгерим an admin; Ерлан and Тимур stay masters.
func setupManage(t *testing.T) *manageFixture {
	t.Helper()
	env := apitest.New(t)
	kicks := &kickLog{pool: env.Pool, t: t}
	bus := &updateLog{}
	svc := staff.NewService(env.Pool, staff.NewRepository(), venue.NewRepository(), layout.NewRepository(), bus, env.Issuer, kicks, env.Clock.Now,
		staff.NewJoinLimits(true, slog.New(slog.DiscardHandler)))
	_, err := env.Pool.Exec(t.Context(), `update staff set role = 'admin' where id = $1`, env.Seed.Staff[aigerim])
	require.NoError(t, err)
	f := &manageFixture{env: env, h: env.Router(staff.NewHandler(svc, env.Guard, env.Cookies)), kicks: kicks, bus: bus, tokens: map[string]string{}}
	for _, name := range []string{seed.Owner, aigerim, erlan, timur} {
		f.tokens[name], _ = env.Login(t, name, "device-"+name)
	}
	return f
}

func (f *manageFixture) do(t *testing.T, method, path, as string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, f.h, apitest.Request{Method: method, Path: "/api/v1" + path, Body: body, Token: f.tokens[as]})
}

func (f *manageFixture) patch(t *testing.T, as, target string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return f.do(t, http.MethodPatch, "/staff/"+f.env.Seed.Staff[target], as, body)
}

func (f *manageFixture) blockedAt(t *testing.T, name string) *time.Time {
	t.Helper()
	var at *time.Time
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select blocked_at from staff where id = $1`, f.env.Seed.Staff[name]).Scan(&at))
	return at
}

func TestOwnerAndAdminListEveryMemberAndAMasterIsRefused(t *testing.T) {
	f := setupManage(t)
	_, err := f.env.Pool.Exec(t.Context(), `update staff set blocked_at = $2 where id = $1`, f.env.Seed.Staff[timur], apitest.Start)
	require.NoError(t, err)

	var order []string
	rows, err := f.env.Pool.Query(t.Context(), `select id from staff where venue_id = $1 order by created_at, id`, f.env.Seed.VenueID)
	require.NoError(t, err)
	for rows.Next() {
		var id string
		require.NoError(t, rows.Scan(&id))
		order = append(order, id)
	}
	require.NoError(t, rows.Err())

	for _, as := range []string{seed.Owner, aigerim} {
		rec := f.do(t, http.MethodGet, "/venues/current/staff", as, nil)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		all := apitest.Decode[[]domain.Staff](t, rec)
		byName := map[string]domain.Staff{}
		for _, s := range all {
			byName[s.DisplayName] = s
		}
		ids := make([]string, len(all))
		for i, s := range all {
			ids[i] = s.ID
		}
		require.Equal(t, order, ids, "every member, blocked ones too, by created_at and then id")
		require.True(t, byName[timur].Blocked)
		require.Equal(t, domain.RoleAdmin, byName[aigerim].Role)
	}
	apitest.RequireError(t, f.do(t, http.MethodGet, "/venues/current/staff", erlan, nil), http.StatusForbidden, "forbidden")
}

func TestTheOwnerPromotesAndDemotes(t *testing.T) {
	f := setupManage(t)
	rec := f.patch(t, seed.Owner, erlan, map[string]any{"role": "admin"})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	got := apitest.Decode[domain.Staff](t, rec)
	require.Equal(t, domain.RoleAdmin, got.Role)
	require.False(t, got.Blocked)

	rec = f.patch(t, seed.Owner, aigerim, map[string]any{"role": "master"})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, domain.RoleMaster, apitest.Decode[domain.Staff](t, rec).Role)
	require.Empty(t, f.kicks.take(), "a role change cuts off nobody")

	// tech.md §8 v4: the role comes from the database, so the demoted admin loses the staff screen at once.
	apitest.RequireError(t, f.do(t, http.MethodGet, "/venues/current/staff", aigerim, nil), http.StatusForbidden, "forbidden")
}

// tech.md §17 slice 5: a blocked master loses access at once and cannot join again by code.
func TestABlockCutsOffTheMasterAndTheCode(t *testing.T) {
	f := setupManage(t)
	rec := f.patch(t, aigerim, erlan, map[string]any{"blocked": true})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, apitest.Decode[domain.Staff](t, rec).Blocked)
	at := f.blockedAt(t, erlan)
	require.NotNil(t, at)
	require.True(t, at.Equal(f.env.Clock.Now()))

	require.Equal(t, []kick{{venueID: f.env.Seed.VenueID, staffID: f.env.Seed.Staff[erlan], blockedInDB: true}}, f.kicks.take(),
		"the sockets are cut off once the block is committed")
	// tech.md §7 v13, T6: a block revokes sessions too, so the guard's session lookup fails before it
	// ever reaches the blocked check, same as any other revoked session (unauthorized, not forbidden).
	apitest.RequireError(t, f.do(t, http.MethodGet, "/me", erlan, nil), http.StatusUnauthorized, "unauthorized")
	join := apitest.Do(t, f.h, apitest.Request{Method: http.MethodPost, Path: "/api/v1/join",
		Body: map[string]string{"code": seed.JoinCode, "display_name": erlan, "device_id": "device-erlan-new"}})
	apitest.RequireError(t, join, http.StatusForbidden, "forbidden")
}

func TestARepeatedBlockKeepsTheFirstTimeAndCutsOffAgain(t *testing.T) {
	f := setupManage(t)
	require.Equal(t, http.StatusOK, f.patch(t, seed.Owner, timur, map[string]any{"blocked": true}).Code)
	first := f.blockedAt(t, timur)
	f.env.Clock.Advance(time.Minute)

	rec := f.patch(t, seed.Owner, timur, map[string]any{"blocked": true})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, first.Equal(*f.blockedAt(t, timur)))
	require.Len(t, f.kicks.take(), 2)
}

// tech.md §7 v13, T6: unblocking clears blocked_at and does not kick again, but it does not resurrect
// the session the block revoked either. A lost phone that was blocked and later unblocked must still
// rejoin by code, not simply keep working: resurrecting the old session was the audit's own finding.
func TestAnUnblockClearsTheBlockButNotTheRevokedSession(t *testing.T) {
	f := setupManage(t)
	require.Equal(t, http.StatusOK, f.patch(t, seed.Owner, timur, map[string]any{"blocked": true}).Code)
	f.kicks.take()

	rec := f.patch(t, aigerim, timur, map[string]any{"blocked": false})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.False(t, apitest.Decode[domain.Staff](t, rec).Blocked)
	require.Nil(t, f.blockedAt(t, timur))
	require.Empty(t, f.kicks.take())
	apitest.RequireError(t, f.do(t, http.MethodGet, "/me", timur, nil), http.StatusUnauthorized, "unauthorized")

	join := apitest.Do(t, f.h, apitest.Request{Method: http.MethodPost, Path: "/api/v1/join",
		Body: map[string]string{"code": seed.JoinCode, "display_name": timur, "device_id": "device-timur-new"}})
	require.Equal(t, http.StatusOK, join.Code, join.Body.String(), "unblocked, a fresh join works")
}

func TestTheStaffRulesRefuseWhatTheyDoNotAllow(t *testing.T) {
	f := setupManage(t)
	_, err := f.env.Pool.Exec(t.Context(), `update staff set role = 'admin' where id = $1`, f.env.Seed.Staff[timur])
	require.NoError(t, err)
	cases := []struct {
		name, as, target string
		body             any
	}{
		{"an admin does not promote a master", aigerim, erlan, map[string]any{"role": "admin"}},
		{"an admin does not block another admin", aigerim, timur, map[string]any{"blocked": true}},
		{"an admin does not block the owner", aigerim, seed.Owner, map[string]any{"blocked": true}},
		{"the owner does not block themselves", seed.Owner, seed.Owner, map[string]any{"blocked": true}},
		{"an admin does not demote themselves", aigerim, aigerim, map[string]any{"role": "master"}},
		{"a master blocks nobody", erlan, seed.Owner, map[string]any{"blocked": true}},
		{"a master is refused before the body is read", erlan, timur, map[string]any{"color": "red"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			apitest.RequireError(t, f.patch(t, tc.as, tc.target, tc.body), http.StatusForbidden, "forbidden")
		})
	}
	require.Empty(t, f.kicks.take())
	var admins int
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select count(*) from staff where role = 'admin' and blocked_at is null`).Scan(&admins))
	require.Equal(t, 2, admins, "nothing changed")
}

func TestPatchValidatesTheBodyBeforeLookingForTheMember(t *testing.T) {
	f := setupManage(t)
	body := apitest.RequireError(t, f.patch(t, seed.Owner, erlan, map[string]any{"role": "owner"}), http.StatusBadRequest, "validation_failed")
	require.Equal(t, map[string]any{"fields": map[string]any{"role": "format"}}, body.Error.Details)

	body = apitest.RequireError(t, f.patch(t, seed.Owner, erlan, map[string]any{"name": "Ержан"}), http.StatusBadRequest, "validation_failed")
	require.Contains(t, body.Error.Details["fields"], "body")

	missing := "/staff/7b0c3f52-1d4e-4a6b-8c9d-0e1f2a3b4c5d"
	apitest.RequireError(t, f.do(t, http.MethodPatch, missing, seed.Owner, map[string]any{"role": "owner"}), http.StatusBadRequest, "validation_failed")
	apitest.RequireError(t, f.do(t, http.MethodPatch, missing, seed.Owner, map[string]any{"blocked": true}), http.StatusNotFound, "not_found")
	apitest.RequireError(t, f.do(t, http.MethodPatch, "/staff/not-a-uuid", seed.Owner, map[string]any{"blocked": true}), http.StatusNotFound, "not_found")
}

func TestAMemberOfAnotherVenueIsNotFound(t *testing.T) {
	f := setupManage(t)
	var otherVenue, otherStaff string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `
		insert into venues (owner_id, name, join_code, service_plan)
		select owner_id, 'Чужая', '9999', service_plan from venues where id = $1 returning id`, f.env.Seed.VenueID).Scan(&otherVenue))
	require.NoError(t, f.env.Pool.QueryRow(t.Context(),
		`insert into staff (venue_id, display_name, role) values ($1, 'Чужой', 'master') returning id`, otherVenue).Scan(&otherStaff))
	apitest.RequireError(t, f.do(t, http.MethodPatch, "/staff/"+otherStaff, seed.Owner, map[string]any{"blocked": true}), http.StatusNotFound, "not_found")
	var blocked bool
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select blocked_at is not null from staff where id = $1`, otherStaff).Scan(&blocked))
	require.False(t, blocked)
}

func TestAnEmptyPatchAnswersTheMemberAsIs(t *testing.T) {
	f := setupManage(t)
	for _, body := range []any{map[string]any{}, map[string]any{"role": nil, "blocked": nil}} {
		rec := f.patch(t, seed.Owner, seed.Owner, body)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, domain.RoleOwner, apitest.Decode[domain.Staff](t, rec).Role)
	}
	require.Empty(t, f.kicks.take())
}

// Contract test against contracts/fixtures/settings.json.
func TestStaffAnswersMatchTheContractFixtures(t *testing.T) {
	f := setupManage(t)
	raw, err := os.ReadFile("../../../contracts/fixtures/settings.json")
	require.NoError(t, err)
	var fx map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &fx))

	rec := f.do(t, http.MethodGet, "/venues/current/staff", seed.Owner, nil)
	require.Equal(t, http.StatusOK, rec.Code)
	// The seed creates everyone at one instant, so the order is not fixed: match by role instead.
	byRole := func(raw []byte) map[string]json.RawMessage {
		var list []json.RawMessage
		require.NoError(t, json.Unmarshal(raw, &list))
		out := map[string]json.RawMessage{}
		for _, m := range list {
			var head struct {
				Role string `json:"role"`
			}
			require.NoError(t, json.Unmarshal(m, &head))
			out[head.Role] = m
		}
		return out
	}
	want, got := byRole(fx["staff"]), byRole(rec.Body.Bytes())
	for _, role := range []string{"owner", "master"} {
		httpxtest.RequireSameShape(t, want[role], got[role])
	}

	rec = f.patch(t, seed.Owner, timur, map[string]any{"role": "admin"})
	require.Equal(t, http.StatusOK, rec.Code)
	httpxtest.RequireSameShape(t, fx["staff_patch"], rec.Body.Bytes())
}
