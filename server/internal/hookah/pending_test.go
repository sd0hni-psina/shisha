package hookah_test

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/staff"
	"shisha/server/seed"
)

// loginPending inserts a brand new, unconfirmed master (as POST /join's create branch would,
// tech.md §7 v13, P10) and opens a session for them, so f.send(as: name) hits the guard with a real,
// live but unconfirmed staff row.
func (f *fixture) loginPending(t *testing.T, name string) {
	t.Helper()
	var staffID string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(),
		`insert into staff (venue_id, display_name, role) values ($1, $2, 'master') returning id`,
		f.env.Seed.VenueID, name).Scan(&staffID))
	member, err := staff.NewRepository().GetByID(t.Context(), f.env.Pool, f.env.Seed.VenueID, staffID)
	require.NoError(t, err)
	require.False(t, member.Confirmed)
	tokens, err := f.env.Staff.StartSession(t.Context(), f.env.Pool, member, "device-"+name, "apitest", f.env.Clock.Now())
	require.NoError(t, err)
	claims, err := f.env.Issuer.Parse(tokens.Access, f.env.Clock.Now())
	require.NoError(t, err)
	f.claims[name] = auth.Claims{StaffID: member.ID, VenueID: f.env.Seed.VenueID, Role: domain.RoleMaster, SessionID: claims.SessionID}
}

// tech.md §7 v13, P10: a staff member a join code created but nobody confirmed reads the hall like
// anyone else, but every mutation answers staff_pending until an administrator confirms them.
func TestPendingMasterReadsButCannotMutate(t *testing.T) {
	f := setup(t)
	const pending = "Дамир"
	f.loginPending(t, pending)
	table15 := f.object(seed.MainHall, "15")

	state := f.send(t, f.h, call{method: http.MethodGet, path: "/halls/" + f.main + "/state", as: pending})
	require.Equal(t, http.StatusOK, state.Code, state.Body.String())

	start := f.send(t, f.h, call{method: http.MethodPost, path: "/objects/" + table15 + "/hookah", as: pending, key: newKey(900)})
	apitest.RequireError(t, start, http.StatusForbidden, "staff_pending")
	require.Equal(t, 0, f.liveOn(t, table15), "the pending master's rejected start never reaches the database")

	transfer := f.send(t, f.h, call{method: http.MethodPost, path: "/hookahs/" + f.env.Seed.Hookahs["7"] + "/transfer", as: pending,
		body: map[string]any{"to_object_id": table15}})
	apitest.RequireError(t, transfer, http.StatusForbidden, "staff_pending")

	finish := f.send(t, f.h, call{method: http.MethodPost, path: "/hookahs/" + f.env.Seed.Hookahs["7"] + "/finish", as: pending,
		body: map[string]any{"reason": "mistake"}})
	apitest.RequireError(t, finish, http.StatusForbidden, "staff_pending")

	var eventID string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(),
		`select id from service_events where hookah_id = $1 order by seq limit 1`, f.env.Seed.Hookahs["7"]).Scan(&eventID))
	claim := f.send(t, f.h, call{method: http.MethodPost, path: "/service-events/" + eventID + "/claim", as: pending})
	apitest.RequireError(t, claim, http.StatusForbidden, "staff_pending")
	confirm := f.send(t, f.h, call{method: http.MethodPost, path: "/service-events/" + eventID + "/confirm", as: pending})
	apitest.RequireError(t, confirm, http.StatusForbidden, "staff_pending")

	// Confirmed, the very same master acts normally: tech.md §7 v13 gates the identity, not the request shape.
	_, err := f.env.Pool.Exec(t.Context(), `update staff set confirmed_at = $2 where id = $1`, f.claims[pending].StaffID, f.env.Clock.Now())
	require.NoError(t, err)
	started := f.send(t, f.h, call{method: http.MethodPost, path: "/objects/" + table15 + "/hookah", as: pending, key: newKey(901)})
	require.Equal(t, http.StatusCreated, started.Code, started.Body.String())
}
