package migrations_test

import (
	"context"
	"errors"
	"log/slog"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/store"
	"shisha/server/internal/store/storetest"
)

// Tables of tech.md §6. A missing one means the migration drifted from the spec.
var specTables = []string{
	"accounts", "venues", "halls", "tables", "staff", "staff_sessions", "push_subscriptions",
	"join_attempts", "hookahs", "service_events", "hookah_transfers", "push_deliveries", "shifts",
}

func TestMigrationCreatesEverySpecTable(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()

	for _, name := range specTables {
		var exists bool
		err := pool.QueryRow(ctx,
			`select exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = $1)`,
			name).Scan(&exists)
		require.NoError(t, err)
		require.Truef(t, exists, "table %s is missing", name)
	}
}

func TestSecondMigrationRunIsANoOp(t *testing.T) {
	dbURL := storetest.NewDatabase(t)
	require.NoError(t, store.Migrate(t.Context(), dbURL, slog.New(slog.DiscardHandler)))
}

// fixture inserts the minimum rows every constraint test needs and returns their ids.
type fixture struct {
	venueID, hallID, tableID, staffID string
}

func newFixture(ctx context.Context, t *testing.T, q store.Querier) fixture {
	t.Helper()
	var f fixture
	var accountID string
	require.NoError(t, q.QueryRow(ctx,
		`insert into accounts (email, password_hash, display_name) values ('o@example.kz', '!', 'Owner') returning id`).Scan(&accountID))
	require.NoError(t, q.QueryRow(ctx,
		`insert into venues (owner_id, name, join_code, service_plan) values ($1, 'V', '1234', '{}') returning id`, accountID).Scan(&f.venueID))
	require.NoError(t, q.QueryRow(ctx,
		`insert into halls (venue_id, name) values ($1, 'H') returning id`, f.venueID).Scan(&f.hallID))
	f.tableID = insertObject(ctx, t, q, f.hallID, "table", "1")
	require.NoError(t, q.QueryRow(ctx,
		`insert into staff (venue_id, display_name, role) values ($1, 'M', 'master') returning id`, f.venueID).Scan(&f.staffID))
	return f
}

func insertObject(ctx context.Context, t *testing.T, q store.Querier, hallID, kind, label string) string {
	t.Helper()
	var id string
	require.NoError(t, q.QueryRow(ctx,
		`insert into tables (hall_id, kind, label, shape, x, y, w, h) values ($1, $2, $3, 'rect', 0, 0, 8, 6) returning id`,
		hallID, kind, label).Scan(&id))
	return id
}

func insertHookah(ctx context.Context, q store.Querier, f fixture, state string) (string, error) {
	var id string
	err := q.QueryRow(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, plan_snapshot, started_by)
		values ($1, $2, $3, $4, now(), now() + interval '80 minutes', '{}', $5)
		returning id`, f.venueID, f.hallID, f.tableID, state, f.staffID).Scan(&id)
	return id, err
}

func requireViolation(t *testing.T, err error, code string) {
	t.Helper()
	var pgErr *pgconn.PgError
	require.Truef(t, errors.As(err, &pgErr), "want postgres error %s, got %v", code, err)
	require.Equal(t, code, pgErr.Code)
}

const (
	uniqueViolation = "23505"
	checkViolation  = "23514"
)

func TestObjectKindOutsideTheThreeKindsIsRejected(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)

	_, err := pool.Exec(ctx,
		`insert into tables (hall_id, kind, label, shape, x, y, w, h) values ($1, 'wall', 'x', 'rect', 0, 0, 1, 1)`, f.hallID)
	requireViolation(t, err, checkViolation)
}

func TestOneLiveHookahPerObject(t *testing.T) {
	cases := []struct {
		name       string
		firstState string
		wantErr    bool
	}{
		{name: "a second hookah next to an active one is rejected", firstState: "active", wantErr: true},
		{name: "a second hookah next to an expired one is rejected", firstState: "expired", wantErr: true},
		{name: "a new hookah after the first finished is allowed", firstState: "finished", wantErr: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pool := storetest.New(t)
			ctx := t.Context()
			f := newFixture(ctx, t, pool)

			_, err := insertHookah(ctx, pool, f, tc.firstState)
			require.NoError(t, err)
			_, err = insertHookah(ctx, pool, f, "active")
			if tc.wantErr {
				requireViolation(t, err, uniqueViolation)
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestObjectLabelsAreUniquePerHallAmongLiveServiceableObjects(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)

	t.Run("a duplicate table label is rejected", func(t *testing.T) {
		_, err := pool.Exec(ctx,
			`insert into tables (hall_id, kind, label, shape, x, y, w, h) values ($1, 'bar_seat', '1', 'rect', 0, 0, 1, 1)`, f.hallID)
		requireViolation(t, err, uniqueViolation)
	})
	t.Run("several partitions share the empty label", func(t *testing.T) {
		insertObject(ctx, t, pool, f.hallID, "partition", "")
		insertObject(ctx, t, pool, f.hallID, "partition", "")
	})
	t.Run("a label of an archived object is reusable", func(t *testing.T) {
		archived := insertObject(ctx, t, pool, f.hallID, "table", "7")
		_, err := pool.Exec(ctx, `update tables set archived_at = now() where id = $1`, archived)
		require.NoError(t, err)
		insertObject(ctx, t, pool, f.hallID, "table", "7")
	})
}

func TestPushSubscriptionEndpointIsUnique(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)

	var sessionID string
	require.NoError(t, pool.QueryRow(ctx,
		`insert into staff_sessions (staff_id, device_id, refresh_token_hash) values ($1, 'd1', 'h') returning id`, f.staffID).Scan(&sessionID))
	insert := `insert into push_subscriptions (session_id, endpoint, p256dh, auth) values ($1, 'https://push.invalid/1', 'k', 'a')`
	_, err := pool.Exec(ctx, insert, sessionID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, insert, sessionID)
	requireViolation(t, err, uniqueViolation)
}

func TestPushDeliveryIsUniquePerEventSubscriptionAndAttempt(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)

	hookahID, err := insertHookah(ctx, pool, f, "active")
	require.NoError(t, err)
	var eventID, sessionID, subID string
	require.NoError(t, pool.QueryRow(ctx, `
		insert into service_events (hookah_id, seq, kind, title, due_at, state)
		values ($1, 1, 'check', 't', now(), 'due') returning id`, hookahID).Scan(&eventID))
	require.NoError(t, pool.QueryRow(ctx,
		`insert into staff_sessions (staff_id, device_id, refresh_token_hash) values ($1, 'd1', 'h') returning id`, f.staffID).Scan(&sessionID))
	require.NoError(t, pool.QueryRow(ctx,
		`insert into push_subscriptions (session_id, endpoint, p256dh, auth) values ($1, 'https://push.invalid/1', 'k', 'a') returning id`,
		sessionID).Scan(&subID))

	insert := `insert into push_deliveries (service_event_id, subscription_id, attempt, status) values ($1, $2, 1, 'queued')`
	_, err = pool.Exec(ctx, insert, eventID, subID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, insert, eventID, subID)
	requireViolation(t, err, uniqueViolation)
}

// tech.md §6 v13: at most one open shift per staff member.
func TestOneOpenShiftPerStaff(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)

	insert := `insert into shifts (venue_id, staff_id, started_at) values ($1, $2, now())`
	_, err := pool.Exec(ctx, insert, f.venueID, f.staffID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, insert, f.venueID, f.staffID)
	requireViolation(t, err, uniqueViolation)
}

// tech.md §6 v13: started_offset_sec stays within the 10 minutes tech.md §7 v13 allows.
func TestStartedOffsetSecRange(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)

	_, err := pool.Exec(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, plan_snapshot, started_by, started_offset_sec)
		values ($1, $2, $3, 'active', now(), now() + interval '80 minutes', '{}', $4, 601)`,
		f.venueID, f.hallID, f.tableID, f.staffID)
	requireViolation(t, err, checkViolation)
}

// tech.md §6 v7: a delivery is retried three times at most.
func TestDeliveryRetriesStayWithinThree(t *testing.T) {
	pool := storetest.New(t)
	ctx := t.Context()
	f := newFixture(ctx, t, pool)
	hookahID, err := insertHookah(ctx, pool, f, "active")
	require.NoError(t, err)
	var eventID, sessionID, subID string
	require.NoError(t, pool.QueryRow(ctx, `
		insert into service_events (hookah_id, seq, kind, title, due_at, state) values ($1, 1, 'check', 'x', now(), 'due') returning id`, hookahID).Scan(&eventID))
	require.NoError(t, pool.QueryRow(ctx, `
		insert into staff_sessions (staff_id, device_id, refresh_token_hash) values ($1, 'd', 'h') returning id`, f.staffID).Scan(&sessionID))
	require.NoError(t, pool.QueryRow(ctx, `
		insert into push_subscriptions (session_id, endpoint, p256dh, auth) values ($1, 'https://push.invalid/1', 'k', 'a') returning id`, sessionID).Scan(&subID))

	var retries int
	require.NoError(t, pool.QueryRow(ctx, `
		insert into push_deliveries (service_event_id, subscription_id, attempt, status) values ($1, $2, 1, 'queued')
		returning retries`, eventID, subID).Scan(&retries))
	require.Zero(t, retries, "a new delivery has not been retried")
	_, err = pool.Exec(ctx, `update push_deliveries set retries = 3`)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update push_deliveries set retries = 4`)
	requireViolation(t, err, checkViolation)
}
