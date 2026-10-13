package scheduler_test

import (
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/seed"
)

// seedFinishedHistory bulk-inserts n finished hookahs on object, each with eventsPerHookah events
// stuck in "due" forever, the way a real finished hookah's history never leaves it (tech.md §7).
// One combined statement: a Go-side loop inserting row by row would dwarf the tick time this test
// means to measure.
func seedFinishedHistory(t *testing.T, pool *pgxpool.Pool, venueID, hallID, tableID, staffID string, n, eventsPerHookah int) {
	t.Helper()
	_, err := pool.Exec(t.Context(), `
		with hs as (
		  insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, finished_at,
		                       finish_reason, plan_snapshot, started_by, finished_by, created_at, updated_at)
		  select $1, $2, $3, 'finished',
		         now() - interval '30 days', now() - interval '30 days' + interval '80 minutes', now() - interval '30 days',
		         'guest_left', '{"missed_after_sec":600,"push_repeat_sec":120,"push_max_attempts":3}'::jsonb,
		         $4, $4, now(), now()
		  from generate_series(1, $5)
		  returning id
		)
		insert into service_events (hookah_id, seq, kind, title, due_at, state, push_attempts, last_push_at)
		select hs.id, s, 'check', 'history', now() - interval '30 days', 'due', 1, now() - interval '30 days'
		from hs, generate_series(1, $6) as s`,
		venueID, hallID, tableID, staffID, n, eventsPerHookah)
	require.NoError(t, err)
}

// tech.md §19 slice 6: the tick on a base of 100,000 finished hookahs stays under 50ms (T24 of
// docs/audit-v1.md). Skipped by default: seeding ~800,000 rows is slow for a PR gate to pay on
// every run. Set PERF_TEST=1 to measure it, and record the duration in the PR body.
func TestTickStaysFastWithALargeFinishedHistory(t *testing.T) {
	if os.Getenv("PERF_TEST") == "" {
		t.Skip("set PERF_TEST=1 to run this (tech.md §19 slice 6, T24 of docs/audit-v1.md)")
	}
	s, bus, pool, res := setup(t)
	tableID := res.Objects[seed.MainHall]["1"]
	staffID := res.Staff["Ерлан"]
	seedFinishedHistory(t, pool, res.VenueID, res.Halls[seed.MainHall], tableID, staffID, 100_000, 7)
	// A bulk insert this large leaves the planner's statistics stale until autovacuum catches up; a
	// real history grows gradually and never hits this cliff. ANALYZE here reproduces steady state.
	_, err := pool.Exec(t.Context(), `analyze hookahs, service_events`)
	require.NoError(t, err)

	// Same moment as TestTickMarksMissedAndExpires: the seeded live hookahs have real work waiting,
	// so the tick is not just scanning an empty history.
	start := time.Now()
	got, err := s.Tick(t.Context(), seedNow.Add(5*time.Minute))
	elapsed := time.Since(start)
	require.NoError(t, err)
	require.Equal(t, 1, got.Missed, "the real missed event among 700,000 history rows is still found")
	bus.take()

	t.Logf("tick over 100,000 finished hookahs took %s", elapsed)
	require.Lessf(t, elapsed, 50*time.Millisecond, "tick took %s, want under 50ms", elapsed)

	var touchedHistory int
	require.NoError(t, pool.QueryRow(t.Context(), `
		select count(*) from service_events e join hookahs h on h.id = e.hookah_id
		where h.state = 'finished' and e.title = 'history' and e.state != 'due'`).Scan(&touchedHistory))
	require.Zero(t, touchedHistory, "a finished hookah's history must never move")
}
