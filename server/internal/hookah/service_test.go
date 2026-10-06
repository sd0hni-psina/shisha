package hookah_test

import (
	"encoding/json"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
	"shisha/server/internal/hookah"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/layout"
	"shisha/server/internal/store/storetest"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

var seedNow = time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)

func seeded(t *testing.T) (*pgxpool.Pool, seed.Result) {
	t.Helper()
	pool := storetest.New(t)
	res, err := seed.Run(t.Context(), pool, seed.Options{Now: seedNow})
	require.NoError(t, err)
	return pool, res
}

func newService(pool *pgxpool.Pool) *hookah.Service {
	return hookah.NewService(hookah.Config{
		Pool: pool, Hookahs: hookah.NewRepository(), Layout: layout.NewRepository(), Venues: venue.NewRepository(),
		Clock: func() time.Time { return seedNow }, Writes: &sync.Mutex{},
	})
}

func TestHallStateHoldsTheHallWithItsLiveHookahs(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	main := res.Halls[seed.MainHall]

	// A finished hookah on table 1 and an archived object must stay out of the snapshot.
	_, err := pool.Exec(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, finished_at, plan_snapshot, started_by)
		values ($1, $2, $3, 'finished', $4, $5, $4, '{}', $6)`,
		res.VenueID, main, res.Objects[seed.MainHall]["1"], seedNow.Add(-time.Hour), seedNow.Add(20*time.Minute), res.Staff["Ерлан"])
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update tables set archived_at = now() where id = $1`, res.Objects[seed.MainHall]["18"])
	require.NoError(t, err)

	state, err := newService(pool).HallState(ctx, res.VenueID, main, seedNow)
	require.NoError(t, err)

	require.Equal(t, seedNow, state.ServerTime)
	require.Equal(t, seed.MainHall, state.Hall.Name)
	require.Equal(t, domain.DefaultPlan(), state.Plan)
	require.Len(t, state.Objects, 23, "24 objects minus the archived one; partitions included")
	require.Len(t, state.Hookahs, 2, "only active and expired hookahs")

	byObject := map[string]domain.Hookah{}
	for _, h := range state.Hookahs {
		byObject[h.ObjectID] = h
		require.Len(t, h.Events, 7, "every event of the default plan")
		require.Equal(t, main, h.HallID)
	}
	table7 := byObject[res.Objects[seed.MainHall]["7"]]
	require.Equal(t, "Ерлан", table7.StartedByName)
	require.Equal(t, domain.StatusGreen, table7.Status, "next shake is 7 minutes away")
	require.NotNil(t, table7.Events[0].ConfirmedByName, "confirmed events carry the master's name")

	// Б1 has the minute-45 shake pending five minutes past due: pending inside warn → yellow.
	bar := byObject[res.Objects[seed.MainHall]["Б1"]]
	require.Equal(t, domain.StatusYellow, bar.Status)
}

func TestHallStateComputesStatusFromThePlanSnapshot(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	// The venue changes its plan after the hookahs started; the live ones keep their snapshot.
	_, err := pool.Exec(ctx, `update venues set service_plan = jsonb_set(service_plan, '{warn_before_sec}', '0')`)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update hookahs set plan_snapshot = jsonb_set(plan_snapshot, '{warn_before_sec}', '600') where id = $1`, res.Hookahs["7"])
	require.NoError(t, err)

	state, err := newService(pool).HallState(ctx, res.VenueID, res.Halls[seed.MainHall], seedNow)
	require.NoError(t, err)
	for _, h := range state.Hookahs {
		if h.ID == res.Hookahs["7"] {
			require.Equal(t, domain.StatusYellow, h.Status, "a 10-minute warning from its own snapshot")
		}
	}
	require.Equal(t, 0, state.Plan.WarnBeforeSec, "the snapshot's plan field is the venue plan")
}

func TestHallStateOfAnotherVenuesOrUnknownHallIsNotFound(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	svc := newService(pool)
	for _, hallID := range []string{"00000000-0000-4000-8000-000000000000", "bad"} {
		_, err := svc.HallState(ctx, res.VenueID, hallID, seedNow)
		require.ErrorIs(t, err, domain.ErrNotFound)
	}
	_, err := svc.HallState(ctx, "00000000-0000-4000-8000-000000000001", res.Halls[seed.MainHall], seedNow)
	require.ErrorIs(t, err, domain.ErrNotFound)
}

func TestHallStateHasTheShapeOfTheSnapshotFixture(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	state, err := newService(pool).HallState(ctx, res.VenueID, res.Halls[seed.MainHall], seedNow)
	require.NoError(t, err)
	state.StaffOnline = []domain.StaffOnline{{ID: res.Staff["Ерлан"], DisplayName: "Ерлан"}}
	got, err := json.Marshal(state)
	require.NoError(t, err)

	raw, err := os.ReadFile("../../../contracts/fixtures/ws_events.json")
	require.NoError(t, err)
	var fx struct {
		Envelopes []struct {
			Envelope struct {
				Type string          `json:"type"`
				Data json.RawMessage `json:"data"`
			} `json:"envelope"`
		} `json:"envelopes"`
	}
	require.NoError(t, json.Unmarshal(raw, &fx))
	for _, e := range fx.Envelopes {
		if e.Envelope.Type == "state.snapshot" {
			httpxtest.RequireSameShape(t, e.Envelope.Data, got)
			return
		}
	}
	t.Fatal("fixture has no state.snapshot")
}
