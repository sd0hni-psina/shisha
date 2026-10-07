package hookah_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/seed"
)

func offsets(h domain.Hookah, kind domain.EventKind) []time.Duration {
	var out []time.Duration
	for _, e := range h.Events {
		if e.Kind == kind {
			out = append(out, e.DueAt.Sub(h.StartedAt))
		}
	}
	return out
}

func (f *fixture) hookah(t *testing.T, objectID string) domain.Hookah {
	t.Helper()
	rec := f.send(t, f.h, call{method: http.MethodGet, path: "/halls/" + f.main + "/state", as: erlan})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	for _, h := range apitest.Decode[domain.HallState](t, rec).Hookahs {
		if h.ObjectID == objectID {
			return h
		}
	}
	t.Fatalf("no live hookah on %s", objectID)
	return domain.Hookah{}
}

func (f *fixture) snapshot(t *testing.T, hookahID string) domain.Plan {
	t.Helper()
	var p domain.Plan
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select plan_snapshot from hookahs where id = $1`, hookahID).Scan(&p))
	return p
}

// tech.md §17 slice 5: the shake interval goes from 15 to 12 minutes; a new hookah runs on the new plan,
// one started before the save keeps the old one down to its events, snapshot and scheduler.
func TestAPlanChangeLeavesLiveHookahsOnTheirSnapshot(t *testing.T) {
	f := setup(t)
	table1, table2 := f.object(seed.MainHall, "1"), f.object(seed.MainHall, "2")
	before := f.started(t, table1, newKey(1))

	twelve := domain.DefaultPlan()
	r := 720
	twelve.Steps[1].OffsetSec, twelve.Steps[1].RepeatEverySec = 720, &r
	_, err := f.env.Venues.SavePlan(t.Context(), f.env.Seed.VenueID, domain.RoleAdmin, twelve)
	require.NoError(t, err)

	f.env.Clock.Advance(time.Minute)
	after := f.started(t, table2, newKey(2))

	require.Equal(t, []time.Duration{15 * time.Minute, 45 * time.Minute, 75 * time.Minute}, offsets(before, domain.KindShake))
	require.Equal(t, []time.Duration{12 * time.Minute, 24 * time.Minute, 36 * time.Minute, 48 * time.Minute, 72 * time.Minute}, offsets(after, domain.KindShake),
		"the shake at 60 minutes gives way to the bowl")
	require.Equal(t, domain.DefaultPlan(), f.snapshot(t, before.ID))
	require.Equal(t, twelve, f.snapshot(t, after.ID))

	stillBefore := f.hookah(t, table1)
	require.Equal(t, dueTimes(before), dueTimes(stillBefore), "the save moved no deadline of a live hookah")
	require.True(t, stillBefore.ExpiresAt.Equal(before.ExpiresAt))

	// Twelve minutes after the second start: only the new hookah has a shake due.
	f.env.Clock.Advance(12 * time.Minute)
	_, err = f.sched.Tick(t.Context(), f.env.Clock.Now())
	require.NoError(t, err)
	due := func(h domain.Hookah) []domain.EventKind {
		var out []domain.EventKind
		for _, e := range h.Events {
			if e.State == domain.EventDue {
				out = append(out, e.Kind)
			}
		}
		return out
	}
	require.Equal(t, []domain.EventKind{domain.KindCheck}, due(f.hookah(t, table1)), "13 minutes in, the old plan has only its check due")
	require.Equal(t, []domain.EventKind{domain.KindCheck, domain.KindShake}, due(f.hookah(t, table2)))
}
