package staff_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/seed"
)

// joinNew creates a brand new master through the real POST /join flow and returns their staff id and
// access token, so the test exercises exactly what a client gets.
func joinNew(t *testing.T, f *manageFixture, name, device string) (staffID, token string) {
	t.Helper()
	rec := f.do(t, http.MethodPost, "/join", "", map[string]any{"code": seed.JoinCode, "display_name": name, "device_id": device})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	got := apitest.Decode[domain.JoinSession](t, rec)
	claims, err := f.env.Issuer.Parse(got.AccessToken, f.env.Clock.Now())
	require.NoError(t, err)
	return claims.StaffID, got.AccessToken
}

// column reads any single nullable timestamptz column of staff by id.
func (f *manageFixture) column(t *testing.T, staffID, col string) *time.Time {
	t.Helper()
	var at *time.Time
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select `+col+` from staff where id = $1`, staffID).Scan(&at))
	return at
}

// tech.md §7 v13, P10: a join the code could not match to an existing master starts unconfirmed.
func TestJoinOfANewNameStartsUnconfirmed(t *testing.T) {
	f := setupManage(t)
	staffID, _ := joinNew(t, f, "Дамир", "device-damir")
	require.Nil(t, f.column(t, staffID, "confirmed_at"))

	list := apitest.Decode[[]domain.Staff](t, f.do(t, http.MethodGet, "/venues/current/staff", seed.Owner, nil))
	for _, m := range list {
		if m.ID == staffID {
			require.False(t, m.Confirmed)
			return
		}
	}
	t.Fatal("new master missing from the staff list")
}

// A join that matches an existing master by name, case-insensitive, finds that same confirmed record
// rather than creating a new, unconfirmed one: tech.md §7 v13 only gates masterNamed's create branch.
func TestJoinOfAnExistingNameStaysConfirmed(t *testing.T) {
	f := setupManage(t)
	staffID, _ := joinNew(t, f, "ерлан", "device-erlan-2")
	require.Equal(t, f.env.Seed.Staff[erlan], staffID, "the existing Ерлан, not a new one")
	require.NotNil(t, f.column(t, staffID, "confirmed_at"))
}

func TestConfirmNeedsManagesStaffAndIsIdempotent(t *testing.T) {
	f := setupManage(t)
	staffID, _ := joinNew(t, f, "Дамир", "device-damir")

	apitest.RequireError(t, f.do(t, http.MethodPost, "/staff/"+staffID+"/confirm", erlan, nil), http.StatusForbidden, "forbidden")

	rec := f.do(t, http.MethodPost, "/staff/"+staffID+"/confirm", seed.Owner, nil)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, apitest.Decode[domain.Staff](t, rec).Confirmed)
	first := f.column(t, staffID, "confirmed_at")
	require.NotNil(t, first)

	f.env.Clock.Advance(time.Second)
	rec = f.do(t, http.MethodPost, "/staff/"+staffID+"/confirm", aigerim, nil)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, first.Equal(*f.column(t, staffID, "confirmed_at")), "a repeat confirm keeps the first time")
}

// tech.md §7 v13, P10: renaming follows POST /join's own trim, length and case-insensitive uniqueness
// rule, including against the owner's and admins' names.
func TestRenameTrimsAndRefusesATakenName(t *testing.T) {
	f := setupManage(t)

	rec := f.patch(t, seed.Owner, timur, map[string]any{"display_name": "  Тимурлан  "})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "Тимурлан", apitest.Decode[domain.Staff](t, rec).DisplayName)

	rec = f.patch(t, seed.Owner, erlan, map[string]any{"display_name": "тимурлан"})
	body := apitest.RequireError(t, rec, http.StatusBadRequest, "validation_failed")
	require.Equal(t, map[string]any{"fields": map[string]any{"display_name": "taken"}}, body.Error.Details)

	apitest.RequireError(t, f.patch(t, seed.Owner, erlan, map[string]any{"display_name": aigerim}), http.StatusBadRequest, "validation_failed")

	rec = f.patch(t, seed.Owner, erlan, map[string]any{"display_name": "   "})
	body = apitest.RequireError(t, rec, http.StatusBadRequest, "validation_failed")
	require.Equal(t, map[string]any{"fields": map[string]any{"display_name": "required"}}, body.Error.Details)
}

// An admin follows the same staff rules for a rename as for role and block: masters only, never self,
// never the owner (tech.md §7 v8, unchanged by v13).
func TestRenameFollowsTheSameStaffRulesAsRoleAndBlock(t *testing.T) {
	f := setupManage(t)
	apitest.RequireError(t, f.patch(t, aigerim, seed.Owner, map[string]any{"display_name": "X"}), http.StatusForbidden, "forbidden")
	apitest.RequireError(t, f.patch(t, erlan, timur, map[string]any{"display_name": "X"}), http.StatusForbidden, "forbidden")
	apitest.RequireError(t, f.patch(t, aigerim, aigerim, map[string]any{"display_name": "X"}), http.StatusForbidden, "forbidden")
}

// claim sets claimed_by and confirmed_by of the seeded hookah's first event directly, so the merge
// test does not need the hookah router wired into this package's fixture just to produce history.
func (f *manageFixture) claimAndConfirm(t *testing.T, hookahLabel, name string) (eventID string) {
	t.Helper()
	require.NoError(t, f.env.Pool.QueryRow(t.Context(),
		`select id from service_events where hookah_id = $1 order by seq limit 1`, f.env.Seed.Hookahs[hookahLabel]).Scan(&eventID))
	_, err := f.env.Pool.Exec(t.Context(),
		`update service_events set claimed_by = $2, claimed_at = now(), confirmed_by = $2, confirmed_at = now() where id = $1`,
		eventID, f.env.Seed.Staff[name])
	require.NoError(t, err)
	return eventID
}

// tech.md §7 v13, P10: merging reassigns every historical reference and blocks the dissolved record,
// which drops out of the active roster but keeps its row for the foreign keys.
func TestMergeReassignsHistoryAndBlocksTheSource(t *testing.T) {
	f := setupManage(t)
	eventID := f.claimAndConfirm(t, "7", erlan)

	rec := f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, map[string]any{"into_staff_id": f.env.Seed.Staff[timur]})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, f.env.Seed.Staff[timur], apitest.Decode[domain.Staff](t, rec).ID)

	var hookahStartedBy, eventClaimedBy, eventConfirmedBy string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select started_by from hookahs where id = $1`, f.env.Seed.Hookahs["7"]).Scan(&hookahStartedBy))
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select claimed_by, confirmed_by from service_events where id = $1`, eventID).
		Scan(&eventClaimedBy, &eventConfirmedBy))
	require.Equal(t, f.env.Seed.Staff[timur], hookahStartedBy, "the hookah Ерлан started now credits Тимур")
	require.Equal(t, f.env.Seed.Staff[timur], eventClaimedBy)
	require.Equal(t, f.env.Seed.Staff[timur], eventConfirmedBy)

	list := apitest.Decode[[]domain.Staff](t, f.do(t, http.MethodGet, "/venues/current/staff", seed.Owner, nil))
	found := false
	for _, m := range list {
		if m.ID != f.env.Seed.Staff[erlan] {
			continue
		}
		found = true
		require.True(t, m.Blocked)
		require.NotNil(t, m.MergedInto)
		require.Equal(t, f.env.Seed.Staff[timur], *m.MergedInto)
		require.Equal(t, "Тимур", *m.MergedIntoName)
	}
	require.True(t, found, "the merged record stays in the full roster")

	apitest.RequireError(t, f.do(t, http.MethodGet, "/me", erlan, nil), http.StatusUnauthorized, "unauthorized")
}

func TestMergeIsIdempotentOnRetry(t *testing.T) {
	f := setupManage(t)
	body := map[string]any{"into_staff_id": f.env.Seed.Staff[timur]}
	rec := f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, body)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	rec = f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, body)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, f.env.Seed.Staff[timur], apitest.Decode[domain.Staff](t, rec).ID)
}

func TestMergeRefusesSelfRoleMismatchAndAlreadyMergedElsewhere(t *testing.T) {
	f := setupManage(t)
	apitest.RequireError(t,
		f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, map[string]any{"into_staff_id": f.env.Seed.Staff[erlan]}),
		http.StatusBadRequest, "validation_failed")
	apitest.RequireError(t,
		f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, map[string]any{"into_staff_id": f.env.Seed.Staff[aigerim]}),
		http.StatusForbidden, "forbidden")
	apitest.RequireError(t,
		f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", erlan, map[string]any{"into_staff_id": f.env.Seed.Staff[timur]}),
		http.StatusForbidden, "forbidden")

	require.Equal(t, http.StatusOK,
		f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, map[string]any{"into_staff_id": f.env.Seed.Staff[timur]}).Code)
	apitest.RequireError(t,
		f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, map[string]any{"into_staff_id": f.env.Seed.Staff[aigerim]}),
		http.StatusForbidden, "forbidden")
}

// tech.md §7 v13, T6: the device list carries no token, and a block or an explicit revoke both end it,
// but revoking alone never sets blocked_at.
func TestSessionsListsDevicesAndRevokeEndsThemWithoutBlocking(t *testing.T) {
	f := setupManage(t)
	joinNew(t, f, timur, "device-timur-second")

	rec := f.do(t, http.MethodGet, "/staff/"+f.env.Seed.Staff[timur]+"/sessions", seed.Owner, nil)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	sessions := apitest.Decode[[]domain.StaffSession](t, rec)
	// Тимур already holds two sessions before this test: one from the seed's push fixture ("seed-2")
	// and one setupManage opened to mint a bearer token ("device-Тимур"); this join adds a third.
	require.Len(t, sessions, 3)

	apitest.RequireError(t, f.do(t, http.MethodGet, "/staff/"+f.env.Seed.Staff[timur]+"/sessions", timur, nil), http.StatusForbidden, "forbidden")

	rec = f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[timur]+"/sessions/revoke", seed.Owner, nil)
	require.Equal(t, http.StatusNoContent, rec.Code)
	require.Equal(t, []kick{{venueID: f.env.Seed.VenueID, staffID: f.env.Seed.Staff[timur], blockedInDB: false}}, f.kicks.take())
	require.Nil(t, f.blockedAt(t, timur), "revoking sessions alone never blocks")

	apitest.RequireError(t, f.do(t, http.MethodGet, "/me", timur, nil), http.StatusUnauthorized, "unauthorized")

	rec = f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[timur]+"/sessions/revoke", seed.Owner, nil)
	require.Equal(t, http.StatusNoContent, rec.Code, "revoking an already-revoked set of sessions is a no-op, not an error")
}

// tech.md §9 v14: a change to a member goes to each of the seed's two hall rooms once, a repeat that
// changes nothing to none.
func TestStaffUpdatedFollowsAChangeAndNotARepeat(t *testing.T) {
	f := setupManage(t)
	damir, _ := joinNew(t, f, "Дамир", "device-damir")
	require.Empty(t, f.bus.take())

	for _, want := range [][]string{{damir, damir}, nil} {
		require.Equal(t, http.StatusOK, f.do(t, http.MethodPost, "/staff/"+damir+"/confirm", seed.Owner, nil).Code)
		require.Equal(t, want, f.bus.take())
	}

	id := f.env.Seed.Staff[erlan]
	require.Equal(t, http.StatusOK, f.patch(t, seed.Owner, erlan, map[string]any{"display_name": "Ерлан А."}).Code)
	require.Equal(t, []string{id, id}, f.bus.take())
	require.Equal(t, http.StatusOK, f.patch(t, seed.Owner, erlan, map[string]any{}).Code)
	require.Empty(t, f.bus.take())
}

// tech.md §7 v14, P2: every answer that carries a Staff says whether the shift is open. The seed opens
// one for each master.
func TestEveryStaffAnswerCarriesTheOpenShift(t *testing.T) {
	f := setupManage(t)
	onShift := func(m domain.Staff) bool {
		require.Equal(t, m.OnShift, m.ShiftStartedAt != nil)
		return m.OnShift
	}
	for _, m := range apitest.Decode[[]domain.Staff](t, f.do(t, http.MethodGet, "/venues/current/staff", seed.Owner, nil)) {
		require.Equal(t, m.Role != domain.RoleOwner, onShift(m), m.DisplayName)
	}
	require.True(t, onShift(apitest.Decode[domain.Staff](t, f.do(t, http.MethodPatch, "/me", erlan, map[string]any{"theme": "light"}))))
	require.True(t, onShift(apitest.Decode[domain.Staff](t, f.patch(t, seed.Owner, erlan, map[string]any{"display_name": "Ерлан А."}))))
	require.True(t, onShift(apitest.Decode[domain.Me](t, f.do(t, http.MethodGet, "/me", erlan, nil)).Staff))
}

// tech.md §7 v14, P10: a record already merged away cannot take another one in.
func TestMergeIntoAMergedRecordIsForbidden(t *testing.T) {
	f := setupManage(t)
	damir, _ := joinNew(t, f, "Дамир", "device-damir")
	require.Equal(t, http.StatusOK,
		f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, map[string]any{"into_staff_id": f.env.Seed.Staff[timur]}).Code)
	apitest.RequireError(t,
		f.do(t, http.MethodPost, "/staff/"+damir+"/merge", seed.Owner, map[string]any{"into_staff_id": f.env.Seed.Staff[erlan]}),
		http.StatusForbidden, "forbidden")
}

// tech.md §7 v14, P10: the name of a merged record is free, so a join under it creates a new master.
func TestJoinByTheNameOfAMergedRecordCreatesANewMaster(t *testing.T) {
	f := setupManage(t)
	require.Equal(t, http.StatusOK,
		f.do(t, http.MethodPost, "/staff/"+f.env.Seed.Staff[erlan]+"/merge", seed.Owner, map[string]any{"into_staff_id": f.env.Seed.Staff[timur]}).Code)
	id, _ := joinNew(t, f, erlan, "device-new")
	require.NotEqual(t, f.env.Seed.Staff[erlan], id)
	require.Nil(t, f.column(t, id, "confirmed_at"))
}
