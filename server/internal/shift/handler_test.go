package shift_test

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/internal/hookah"
	"shisha/server/internal/layout"
	"shisha/server/internal/realtime"
	"shisha/server/internal/shift"
	"shisha/server/internal/staff"
	"shisha/server/seed"
)

type msg struct {
	venueID, hallID, eventType string
	data                       any
}

type recordingBus struct {
	mu   sync.Mutex
	msgs []msg
}

func (b *recordingBus) Publish(venueID, hallID, eventType string, data any) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.msgs = append(b.msgs, msg{venueID, hallID, eventType, data})
}

func (b *recordingBus) take() []msg {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := b.msgs
	b.msgs = nil
	return out
}

type fixture struct {
	env    *apitest.Env
	h      http.Handler
	bus    *recordingBus
	tokens map[string]string
}

const (
	erlan   = "Ерлан"
	timur   = "Тимур"
	aigerim = "Айгерим"
)

// setup makes Айгерим an admin; Ерлан and Тимур stay masters. The seed already opens a shift for
// each of the three (tech.md §7 v13): most tests here either rely on that or close it first.
func setup(t *testing.T) *fixture {
	t.Helper()
	env := apitest.New(t)
	bus := &recordingBus{}
	svc := shift.NewService(shift.Config{
		Pool: env.Pool, Shifts: shift.NewRepository(), Staff: staff.NewRepository(), Hookahs: hookah.NewRepository(), Halls: layout.NewRepository(),
		Bus: bus, Clock: env.Clock.Now, Writes: &sync.Mutex{},
	})
	_, err := env.Pool.Exec(t.Context(), `update staff set role = 'admin' where id = $1`, env.Seed.Staff[aigerim])
	require.NoError(t, err)
	f := &fixture{env: env, h: env.Router(shift.NewHandler(svc, env.Guard)), bus: bus, tokens: map[string]string{}}
	for _, name := range []string{seed.Owner, aigerim, erlan, timur} {
		f.tokens[name], _ = env.Login(t, name, "device-"+name)
	}
	return f
}

func (f *fixture) do(t *testing.T, method, path, as string) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, f.h, apitest.Request{Method: method, Path: "/api/v1" + path, Token: f.tokens[as]})
}

// split separates service.unclaimed from the members staff.updated names, one per hall room.
func split(t *testing.T, msgs []msg) (unclaimed []msg, updated []string) {
	t.Helper()
	for _, m := range msgs {
		switch m.eventType {
		case realtime.TypeServiceUnclaimed:
			unclaimed = append(unclaimed, m)
		case realtime.TypeStaffUpdated:
			d, ok := m.data.(realtime.StaffUpdatedData)
			require.True(t, ok)
			updated = append(updated, d.StaffID)
		default:
			t.Fatalf("unexpected %s", m.eventType)
		}
	}
	return unclaimed, updated
}

func (f *fixture) openShifts(t *testing.T, staffID string) int {
	t.Helper()
	var n int
	require.NoError(t, f.env.Pool.QueryRow(t.Context(),
		`select count(*) from shifts where staff_id = $1 and ended_at is null`, staffID).Scan(&n))
	return n
}

// tech.md §7 v13, P2: starting an already-open shift (the seed opens one for every master) answers
// it as is, without a second row.
func TestStartIsIdempotent(t *testing.T) {
	f := setup(t)
	first := apitest.Decode[domain.Shift](t, f.do(t, http.MethodPost, "/shifts/start", erlan))
	second := apitest.Decode[domain.Shift](t, f.do(t, http.MethodPost, "/shifts/start", erlan))
	require.Equal(t, first.ID, second.ID)
	require.Equal(t, 1, f.openShifts(t, f.env.Seed.Staff[erlan]))
}

// tech.md §7 v13, P2: ending a shift drops the member's open claims and publishes service.unclaimed
// for each, so the task returns to everyone else on shift.
func TestEndEndsOwnShiftAndDropsClaims(t *testing.T) {
	f := setup(t)
	// seq 1 is already confirmed by now (seed.go); the claim to drop has to be on a still-open event.
	var eventID, hallID string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(),
		`select id from service_events where hookah_id = $1 and state = 'pending' order by due_at limit 1`,
		f.env.Seed.Hookahs["7"]).Scan(&eventID))
	require.NoError(t, f.env.Pool.QueryRow(t.Context(),
		`select hall_id from hookahs where id = $1`, f.env.Seed.Hookahs["7"]).Scan(&hallID))
	_, err := f.env.Pool.Exec(t.Context(),
		`update service_events set claimed_by = $2, claimed_at = now() where id = $1`, eventID, f.env.Seed.Staff[erlan])
	require.NoError(t, err)

	rec := f.do(t, http.MethodPost, "/shifts/end", erlan)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	out := apitest.Decode[domain.Shift](t, rec)
	require.NotNil(t, out.EndedAt)
	require.Nil(t, out.EndedBy, "ending one's own shift, not a force-close")

	var claimedBy *string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select claimed_by from service_events where id = $1`, eventID).Scan(&claimedBy))
	require.Nil(t, claimedBy)

	msgs, updated := split(t, f.bus.take())
	require.Equal(t, []string{f.env.Seed.Staff[erlan], f.env.Seed.Staff[erlan]}, updated, "one staff.updated per hall room")
	require.Len(t, msgs, 1)
	require.Equal(t, f.env.Seed.VenueID, msgs[0].venueID)
	require.Equal(t, hallID, msgs[0].hallID)
	require.Equal(t, realtime.TypeServiceUnclaimed, msgs[0].eventType)
	require.Equal(t, realtime.ServiceUnclaimedData{EventID: eventID, HookahID: f.env.Seed.Hookahs["7"]}, msgs[0].data)
}

// tech.md §7 v13, P2: no open shift answers the most recently closed one, so a retry of a lost
// response stays idempotent and does not error.
func TestEndWithNoOpenShiftIsIdempotent(t *testing.T) {
	f := setup(t)
	first := apitest.Decode[domain.Shift](t, f.do(t, http.MethodPost, "/shifts/end", erlan))
	f.bus.take()
	second := apitest.Decode[domain.Shift](t, f.do(t, http.MethodPost, "/shifts/end", erlan))
	require.Equal(t, first, second)
	require.Empty(t, f.bus.take(), "the second time changes nothing and tells nobody")

	// tech.md §9 v14: opening tells the member's other devices once, a repeat does not.
	for _, want := range []int{2, 0} {
		require.Equal(t, http.StatusOK, f.do(t, http.MethodPost, "/shifts/start", erlan).Code)
		_, updated := split(t, f.bus.take())
		require.Len(t, updated, want)
	}
}

// A staff member who never opened a shift (the owner, tech.md §7 v13) gets not_found, not a bare 200.
func TestEndOfANeverOpenedShiftIsNotFound(t *testing.T) {
	f := setup(t)
	apitest.RequireError(t, f.do(t, http.MethodPost, "/shifts/end", seed.Owner), http.StatusNotFound, "not_found")
}

// tech.md §7 v13, P2: force-closing a forgotten shift is owner and admin only.
func TestForceEndNeedsManagesStaff(t *testing.T) {
	f := setup(t)
	path := "/staff/" + f.env.Seed.Staff[timur] + "/shift/end"
	apitest.RequireError(t, f.do(t, http.MethodPost, path, erlan), http.StatusForbidden, "forbidden")

	for _, as := range []string{seed.Owner, aigerim} {
		rec := f.do(t, http.MethodPost, path, as)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		out := apitest.Decode[domain.Shift](t, rec)
		require.NotNil(t, out.EndedBy)
		require.Equal(t, f.env.Seed.Staff[as], *out.EndedBy)
		_, updated := split(t, f.bus.take())
		require.Equal(t, []string{f.env.Seed.Staff[timur], f.env.Seed.Staff[timur]}, updated, "the closed member, not the closer")
		// Re-seed an open shift for the next iteration of the loop.
		_, err := f.env.Pool.Exec(t.Context(), `insert into shifts (venue_id, staff_id, started_at) values ($1, $2, now())`,
			f.env.Seed.VenueID, f.env.Seed.Staff[timur])
		require.NoError(t, err)
	}
}

// A staff id outside the venue, or unknown entirely, is not_found before the shift lookup even runs.
func TestForceEndOfAnUnknownStaffIsNotFound(t *testing.T) {
	f := setup(t)
	apitest.RequireError(t,
		f.do(t, http.MethodPost, "/staff/00000000-0000-4000-8000-000000000000/shift/end", seed.Owner),
		http.StatusNotFound, "not_found")
}
