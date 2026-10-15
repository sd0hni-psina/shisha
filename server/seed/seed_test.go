package seed_test

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/store"
	"shisha/server/internal/store/storetest"
	"shisha/server/seed"
)

var now = time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)

func count(ctx context.Context, t *testing.T, pool *pgxpool.Pool, sql string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, pool.QueryRow(ctx, sql, args...).Scan(&n))
	return n
}

// Counts of tech.md §14: one venue, two halls, 22 tables, 3 bar seats, 3 partitions, three masters,
// two live hookahs.
func TestSeedFillsTheMockupVenue(t *testing.T) {
	ctx := t.Context()
	pool := storetest.New(t)
	res, err := seed.Run(ctx, pool, seed.Options{Now: now})
	require.NoError(t, err)

	require.Equal(t, 1, count(ctx, t, pool, `select count(*) from venues`))
	require.Equal(t, 2, count(ctx, t, pool, `select count(*) from halls`))
	require.Equal(t, 22, count(ctx, t, pool, `select count(*) from tables where kind = 'table'`))
	require.Equal(t, 3, count(ctx, t, pool, `select count(*) from tables where kind = 'bar_seat'`))
	require.Equal(t, 3, count(ctx, t, pool, `select count(*) from tables where kind = 'partition'`))
	require.Equal(t, 3, count(ctx, t, pool, `select count(*) from staff where role = 'master'`))
	require.Equal(t, 1, count(ctx, t, pool, `select count(*) from staff where role = 'owner' and account_id is not null`))
	require.Equal(t, 2, count(ctx, t, pool, `select count(*) from hookahs where state = 'active'`))
	require.Equal(t, 3, count(ctx, t, pool, `select count(*) from staff_sessions`))
	require.Equal(t, 3, count(ctx, t, pool, `select count(*) from push_subscriptions where expired_at is null`))
	require.Equal(t, seed.JoinCode, func() string {
		var c string
		require.NoError(t, pool.QueryRow(ctx, `select join_code from venues`).Scan(&c))
		return c
	}())

	require.Len(t, res.Halls, 2)
	require.Len(t, res.Objects[seed.MainHall], 24)
	require.Len(t, res.Objects[seed.VIPHall], 4)
	require.Contains(t, res.Hookahs, "7")
	require.Contains(t, res.Hookahs, "Б1")
}

// tech.md §14 v4: the stored hash stays the hash of the documented password, at the production count.
func TestSeedOwnerPasswordHashMatchesThePassword(t *testing.T) {
	h := auth.NewPasswordHasher(auth.DefaultPasswordIterations)
	ok, err := h.Verify(t.Context(), seed.OwnerPasswordHash, seed.OwnerPassword)
	require.NoError(t, err)
	require.True(t, ok)
	ok, err = h.Verify(t.Context(), seed.OwnerPasswordHash, seed.OwnerPassword+"!")
	require.NoError(t, err)
	require.False(t, ok)
	require.True(t, strings.HasPrefix(seed.OwnerPasswordHash, fmt.Sprintf("pbkdf2-sha256$%d$", auth.DefaultPasswordIterations)))

	ctx := t.Context()
	pool := storetest.New(t)
	_, err = seed.Run(ctx, pool, seed.Options{Now: now})
	require.NoError(t, err)
	var stored string
	require.NoError(t, pool.QueryRow(ctx, `select password_hash from accounts where email = $1`, seed.OwnerEmail).Scan(&stored))
	require.Equal(t, seed.OwnerPasswordHash, stored)
}

func TestSeedObjectsFitTheirField(t *testing.T) {
	ctx := t.Context()
	pool := storetest.New(t)
	_, err := seed.Run(ctx, pool, seed.Options{Now: now})
	require.NoError(t, err)
	require.Zero(t, count(ctx, t, pool, `
		select count(*) from tables t join halls h on h.id = t.hall_id
		where t.x < 0 or t.y < 0 or t.x + t.w > h.field_w or t.y + t.h > h.field_h`))
}

// Every live hookah carries the full materialized plan with the invariants of tech.md §7.
func TestSeedHookahsFollowTheirPlanSnapshot(t *testing.T) {
	ctx := t.Context()
	pool := storetest.New(t)
	res, err := seed.Run(ctx, pool, seed.Options{Now: now})
	require.NoError(t, err)

	for label, id := range res.Hookahs {
		t.Run(label, func(t *testing.T) {
			var started, expires time.Time
			var planRaw []byte
			require.NoError(t, pool.QueryRow(ctx, `select started_at, expires_at, plan_snapshot from hookahs where id = $1`, id).
				Scan(&started, &expires, &planRaw))
			plan := domain.DefaultPlan()
			require.Equal(t, started.Add(domain.ExpireOffset(plan)), expires)

			want := domain.MaterializePlan(plan, started)
			rows, err := pool.Query(ctx, `select seq, kind, due_at, state from service_events where hookah_id = $1 order by seq`, id)
			require.NoError(t, err)
			defer rows.Close()
			i := 0
			for rows.Next() {
				var seq int
				var kind domain.EventKind
				var due time.Time
				var state domain.EventState
				require.NoError(t, rows.Scan(&seq, &kind, &due, &state))
				require.Equal(t, want[i].Seq, seq)
				require.Equal(t, want[i].Kind, kind)
				require.True(t, want[i].DueAt.Equal(due))
				if due.After(now) {
					require.Equal(t, domain.EventPending, state, "future events stay pending")
				}
				i++
			}
			require.NoError(t, rows.Err())
			require.Len(t, want, i)
		})
	}
}

func TestBarSeatHookahLeavesAPastTaskForTheScheduler(t *testing.T) {
	ctx := t.Context()
	pool := storetest.New(t)
	res, err := seed.Run(ctx, pool, seed.Options{Now: now})
	require.NoError(t, err)
	// Pending although due, and still inside missed_after_sec of the plan (600 s).
	require.Equal(t, 1, count(ctx, t, pool, `
		select count(*) from service_events
		where hookah_id = $1 and state = 'pending' and due_at <= $2 and due_at + interval '600 seconds' > $2`,
		res.Hookahs["Б1"], now))
	require.Zero(t, count(ctx, t, pool, `select count(*) from service_events where hookah_id = $1 and state = 'pending' and due_at <= $2`,
		res.Hookahs["7"], now))
}

func TestSeedRefusesAFilledDatabaseUnlessReset(t *testing.T) {
	ctx := t.Context()
	pool := storetest.New(t)
	first, err := seed.Run(ctx, pool, seed.Options{Now: now})
	require.NoError(t, err)

	_, err = seed.Run(ctx, pool, seed.Options{Now: now})
	require.ErrorIs(t, err, seed.ErrNotEmpty)
	require.Equal(t, 1, count(ctx, t, pool, `select count(*) from venues where id = $1`, first.VenueID), "data stays intact")

	second, err := seed.Run(ctx, pool, seed.Options{Now: now, Reset: true})
	require.NoError(t, err)
	require.NotEqual(t, first.VenueID, second.VenueID)
	require.Equal(t, 1, count(ctx, t, pool, `select count(*) from venues`))
	require.Equal(t, 28, count(ctx, t, pool, `select count(*) from tables`))
}

// tech.md §16: migrations apply on a database that already holds the seed.
func TestMigrationsRunOnASeededDatabase(t *testing.T) {
	ctx := t.Context()
	dbURL := storetest.NewDatabase(t)
	pool, err := store.NewPool(ctx, dbURL, store.PoolOptions{})
	require.NoError(t, err)
	t.Cleanup(pool.Close)
	_, err = seed.Run(ctx, pool, seed.Options{Now: now})
	require.NoError(t, err)
	require.NoError(t, store.Migrate(ctx, dbURL, slog.New(slog.DiscardHandler)))
	require.Equal(t, 2, count(ctx, t, pool, `select count(*) from hookahs`))
}
