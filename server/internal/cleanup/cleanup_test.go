package cleanup_test

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/cleanup"
	"shisha/server/internal/store/storetest"
)

var now = time.Date(2026, 10, 13, 12, 0, 0, 0, time.UTC)

const refreshTTL = 2160 * time.Hour

func newService(pool *pgxpool.Pool) *cleanup.Service {
	return cleanup.New(cleanup.Config{
		Pool: pool, Repo: cleanup.NewRepository(),
		Clock: func() time.Time { return now }, Tick: time.Hour, RefreshTTL: refreshTTL,
		Logger: slog.New(slog.DiscardHandler),
	})
}

// fixture mirrors migrations_test.go's: one venue, hall, table and staff member, just enough for
// an owning row on every table this package deletes from.
type fixture struct {
	venueID, hallID, tableID, staffID string
}

func newFixture(ctx context.Context, t *testing.T, pool *pgxpool.Pool) fixture {
	t.Helper()
	var f fixture
	var accountID string
	require.NoError(t, pool.QueryRow(ctx,
		`insert into accounts (email, password_hash, display_name) values ('o@example.kz', '!', 'Owner') returning id`).Scan(&accountID))
	require.NoError(t, pool.QueryRow(ctx,
		`insert into venues (owner_id, name, join_code, service_plan) values ($1, 'V', '1234', '{}') returning id`, accountID).Scan(&f.venueID))
	require.NoError(t, pool.QueryRow(ctx,
		`insert into halls (venue_id, name) values ($1, 'H') returning id`, f.venueID).Scan(&f.hallID))
	require.NoError(t, pool.QueryRow(ctx,
		`insert into tables (hall_id, kind, label, shape, x, y, w, h) values ($1, 'table', '1', 'rect', 0, 0, 8, 6) returning id`,
		f.hallID).Scan(&f.tableID))
	require.NoError(t, pool.QueryRow(ctx,
		`insert into staff (venue_id, display_name, role) values ($1, 'M', 'master') returning id`, f.venueID).Scan(&f.staffID))
	return f
}

func insertJoinAttempt(ctx context.Context, t *testing.T, pool *pgxpool.Pool, createdAt time.Time) {
	t.Helper()
	_, err := pool.Exec(ctx, `insert into join_attempts (device_id, code, success, created_at) values ('d', '1234', false, $1)`, createdAt)
	require.NoError(t, err)
}

func insertSession(ctx context.Context, t *testing.T, pool *pgxpool.Pool, staffID, deviceID string, revoked bool, lastSeenAt time.Time) string {
	t.Helper()
	var revokedAt *time.Time
	if revoked {
		revokedAt = &lastSeenAt
	}
	var id string
	require.NoError(t, pool.QueryRow(ctx, `
		insert into staff_sessions (staff_id, device_id, refresh_token_hash, revoked_at, last_seen_at)
		values ($1, $2, 'h', $3, $4) returning id`, staffID, deviceID, revokedAt, lastSeenAt).Scan(&id))
	return id
}

// insertPushDelivery gives subID a delivery at createdAt, against a fresh finished hookah's event:
// finished hookahs carry no one-live-per-table constraint, so the fixture's single table serves
// any number of calls.
func insertPushDelivery(ctx context.Context, t *testing.T, pool *pgxpool.Pool, f fixture, subID string, createdAt time.Time) {
	t.Helper()
	var hookahID, eventID string
	require.NoError(t, pool.QueryRow(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, finished_at, finish_reason, plan_snapshot, started_by)
		values ($1, $2, $3, 'finished', now(), now() + interval '80 minutes', now(), 'guest_left', '{}', $4) returning id`,
		f.venueID, f.hallID, f.tableID, f.staffID).Scan(&hookahID))
	require.NoError(t, pool.QueryRow(ctx, `
		insert into service_events (hookah_id, seq, kind, title, due_at, state)
		values ($1, 1, 'check', 't', now(), 'due') returning id`, hookahID).Scan(&eventID))
	_, err := pool.Exec(ctx, `
		insert into push_deliveries (service_event_id, subscription_id, attempt, status, created_at)
		values ($1, $2, 1, 'sent', $3)`, eventID, subID, createdAt)
	require.NoError(t, err)
}

func countRows(ctx context.Context, t *testing.T, pool *pgxpool.Pool, table string) int {
	t.Helper()
	var n int
	require.NoError(t, pool.QueryRow(ctx, `select count(*) from `+table).Scan(&n))
	return n
}

// tech.md §7 v11: join_attempts older than 24h are removed, newer ones stay.
func TestDeleteOldJoinAttempts(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	insertJoinAttempt(ctx, t, pool, now.Add(-25*time.Hour))
	insertJoinAttempt(ctx, t, pool, now.Add(-23*time.Hour))

	s := newService(pool)
	res, err := s.Tick(ctx, now)
	require.NoError(t, err)
	require.EqualValues(t, 1, res.JoinAttempts)
	require.Equal(t, 1, countRows(ctx, t, pool, "join_attempts"))
}

// tech.md §7 v11: a session is dead once revoked or once /auth/refresh would refuse its cookie.
func TestDeleteDeadSessions(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)

	revoked := insertSession(ctx, t, pool, f.staffID, "d-revoked", true, now.Add(-time.Hour))
	expired := insertSession(ctx, t, pool, f.staffID, "d-expired", false, now.Add(-refreshTTL-time.Minute))
	live := insertSession(ctx, t, pool, f.staffID, "d-live", false, now.Add(-time.Minute))

	s := newService(pool)
	res, err := s.Tick(ctx, now)
	require.NoError(t, err)
	require.EqualValues(t, 2, res.Sessions)

	var remaining []string
	rows, err := pool.Query(ctx, `select id from staff_sessions`)
	require.NoError(t, err)
	for rows.Next() {
		var id string
		require.NoError(t, rows.Scan(&id))
		remaining = append(remaining, id)
	}
	require.NoError(t, rows.Err())
	require.Equal(t, []string{live}, remaining)
	require.NotContains(t, remaining, revoked)
	require.NotContains(t, remaining, expired)
}

// tech.md §6: push_subscriptions cascades off staff_sessions, so a dead session's subscriptions go
// with it without a separate delete.
func TestDeadSessionTakesItsSubscriptionWithIt(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)
	sessionID := insertSession(ctx, t, pool, f.staffID, "d1", true, now.Add(-time.Hour))
	_, err := pool.Exec(ctx, `insert into push_subscriptions (session_id, endpoint, p256dh, auth) values ($1, 'https://push.invalid/x', 'k', 'a')`, sessionID)
	require.NoError(t, err)

	s := newService(pool)
	_, err = s.Tick(ctx, now)
	require.NoError(t, err)
	require.Zero(t, countRows(ctx, t, pool, "push_subscriptions"))
}

// tech.md §7 v11: push_deliveries older than 30 days are removed, newer ones stay.
func TestDeleteOldPushDeliveries(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)
	sessionID := insertSession(ctx, t, pool, f.staffID, "d1", false, now)
	var subID string
	require.NoError(t, pool.QueryRow(ctx,
		`insert into push_subscriptions (session_id, endpoint, p256dh, auth) values ($1, 'https://push.invalid/x', 'k', 'a') returning id`,
		sessionID).Scan(&subID))
	insertPushDelivery(ctx, t, pool, f, subID, now.Add(-31*24*time.Hour))
	insertPushDelivery(ctx, t, pool, f, subID, now.Add(-29*24*time.Hour))

	s := newService(pool)
	res, err := s.Tick(ctx, now)
	require.NoError(t, err)
	require.EqualValues(t, 1, res.PushDeliveries)
	require.Equal(t, 1, countRows(ctx, t, pool, "push_deliveries"))
}

// tech.md §16 Definition of Done: every idempotent mutation gets a double-run test.
func TestTickTwiceAtTheSameMomentRemovesNothingMore(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)
	insertJoinAttempt(ctx, t, pool, now.Add(-25*time.Hour))
	insertSession(ctx, t, pool, f.staffID, "d1", true, now.Add(-time.Hour))

	s := newService(pool)
	first, err := s.Tick(ctx, now)
	require.NoError(t, err)
	require.NotZero(t, first.JoinAttempts+first.Sessions)

	second, err := s.Tick(ctx, now)
	require.NoError(t, err)
	require.Equal(t, cleanup.Result{}, second)
}

// tech.md §7 v11: hookahs, service_events and hookah_transfers are the owner's future report and
// must never be touched here, however old.
func TestHistoryTablesAreNeverTouched(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)
	var hookahID string
	require.NoError(t, pool.QueryRow(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, finished_at, finish_reason, plan_snapshot, started_by)
		values ($1, $2, $3, 'finished', now() - interval '90 days', now() - interval '90 days' + interval '80 minutes',
		        now() - interval '90 days', 'guest_left', '{}', $4) returning id`,
		f.venueID, f.hallID, f.tableID, f.staffID).Scan(&hookahID))
	_, err := pool.Exec(ctx, `
		insert into service_events (hookah_id, seq, kind, title, due_at, state)
		values ($1, 1, 'check', 't', now() - interval '90 days', 'due')`, hookahID)
	require.NoError(t, err)

	s := newService(pool)
	_, err = s.Tick(ctx, now)
	require.NoError(t, err)
	require.Equal(t, 1, countRows(ctx, t, pool, "hookahs"))
	require.Equal(t, 1, countRows(ctx, t, pool, "service_events"))
}

// tech.md §7 v11: Run sweeps once immediately instead of waiting out its first Tick.
func TestRunSweepsImmediatelyOnStart(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	insertJoinAttempt(ctx, t, pool, now.Add(-25*time.Hour))

	s := cleanup.New(cleanup.Config{
		Pool: pool, Repo: cleanup.NewRepository(),
		Clock: func() time.Time { return now }, Tick: time.Hour, RefreshTTL: refreshTTL,
		Logger: slog.New(slog.DiscardHandler),
	})
	runCtx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancel()
	err := s.Run(runCtx)
	require.ErrorIs(t, err, context.DeadlineExceeded)
	require.Zero(t, countRows(ctx, t, pool, "join_attempts"), "the immediate sweep ran well before the first hour-long tick")
}
