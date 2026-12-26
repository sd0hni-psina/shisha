package staff_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
	"shisha/server/internal/layout"
	"shisha/server/internal/staff"
	"shisha/server/internal/store/storetest"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

var seedNow = time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)

// seeded gives each test its own database with the mockup venue.
func seeded(t *testing.T) (*pgxpool.Pool, seed.Result) {
	t.Helper()
	pool := storetest.New(t)
	res, err := seed.Run(t.Context(), pool, seed.Options{Now: seedNow})
	require.NoError(t, err)
	return pool, res
}

// otherVenue adds a second venue with one hall and one master, to prove venue isolation.
func otherVenue(ctx context.Context, t *testing.T, pool *pgxpool.Pool) (venueID, hallID, staffID string) {
	t.Helper()
	var accountID string
	require.NoError(t, pool.QueryRow(ctx, `insert into accounts (email, password_hash, display_name) values ('x@example.kz', '!', 'X') returning id`).Scan(&accountID))
	require.NoError(t, pool.QueryRow(ctx, `insert into venues (owner_id, name, join_code, service_plan) values ($1, 'Другое', '1111', '{}') returning id`, accountID).Scan(&venueID))
	require.NoError(t, pool.QueryRow(ctx, `insert into halls (venue_id, name) values ($1, 'Чужой зал') returning id`, venueID).Scan(&hallID))
	require.NoError(t, pool.QueryRow(ctx, `insert into staff (venue_id, display_name, role) values ($1, 'Чужой', 'master') returning id`, venueID).Scan(&staffID))
	return venueID, hallID, staffID
}

func TestStaffRepositoryGetByID(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	_, _, foreignStaff := otherVenue(ctx, t, pool)
	repo := staff.NewRepository()

	got, err := repo.GetByID(ctx, pool, res.VenueID, res.Staff["Ерлан"])
	require.NoError(t, err)
	// The seed opens a shift for every master at its own now.
	require.NotNil(t, got.ShiftStartedAt)
	require.Equal(t, domain.Staff{
		ID: res.Staff["Ерлан"], VenueID: res.VenueID, DisplayName: "Ерлан",
		Role: domain.RoleMaster, Theme: domain.ThemeDark, Blocked: false, Confirmed: true,
		OnShift: true, ShiftStartedAt: got.ShiftStartedAt,
	}, got)

	cases := []struct {
		name    string
		staffID string
	}{
		{"a member of another venue is not found", foreignStaff},
		{"an unknown id is not found", "00000000-0000-4000-8000-000000000000"},
		{"a malformed id is not found, not an internal error", "not-a-uuid"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := repo.GetByID(ctx, pool, res.VenueID, tc.staffID)
			require.ErrorIs(t, err, domain.ErrNotFound)
		})
	}
}

func TestStaffRepositoryReportsBlockedMembers(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	_, err := pool.Exec(ctx, `update staff set blocked_at = now() where id = $1`, res.Staff["Тимур"])
	require.NoError(t, err)
	got, err := staff.NewRepository().GetByID(ctx, pool, res.VenueID, res.Staff["Тимур"])
	require.NoError(t, err)
	require.True(t, got.Blocked)
}

func TestStaffRepositoryFindByDisplayName(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	got, err := staff.NewRepository().FindByDisplayName(ctx, pool, "Айгерим")
	require.NoError(t, err)
	require.Len(t, got, 1)
	require.Equal(t, res.Staff["Айгерим"], got[0].ID)

	none, err := staff.NewRepository().FindByDisplayName(ctx, pool, "Никто")
	require.NoError(t, err)
	require.Empty(t, none)
}

func TestUpsertSessionIsIdempotentPerDevice(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	repo := staff.NewRepository()
	first, err := repo.UpsertSession(ctx, pool, res.Staff["Ерлан"], "devtoken", "cli", "hash-1", seedNow)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update staff_sessions set revoked_at = now() where id = $1`, first)
	require.NoError(t, err)

	second, err := repo.UpsertSession(ctx, pool, res.Staff["Ерлан"], "devtoken", "cli", "hash-2", seedNow.Add(time.Minute))
	require.NoError(t, err)
	require.Equal(t, first, second, "one device keeps one session")

	var hash string
	var revoked bool
	require.NoError(t, pool.QueryRow(ctx, `select refresh_token_hash, revoked_at is not null from staff_sessions where id = $1`, first).Scan(&hash, &revoked))
	require.Equal(t, "hash-2", hash)
	require.False(t, revoked)
}

func TestVenueRepository(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	repo := venue.NewRepository()

	v, err := repo.GetByID(ctx, pool, res.VenueID)
	require.NoError(t, err)
	require.Equal(t, domain.Venue{ID: res.VenueID, Name: "Кальянная на Абая", JoinCode: seed.JoinCode, Timezone: "Asia/Atyrau"}, v)

	plan, err := repo.GetPlan(ctx, pool, res.VenueID)
	require.NoError(t, err)
	require.Equal(t, domain.DefaultPlan(), plan)

	for _, id := range []string{"00000000-0000-4000-8000-000000000000", "bad"} {
		_, err := repo.GetByID(ctx, pool, id)
		require.ErrorIs(t, err, domain.ErrNotFound)
		_, err = repo.GetPlan(ctx, pool, id)
		require.ErrorIs(t, err, domain.ErrNotFound)
	}
}

func TestLayoutRepository(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	foreignVenue, foreignHall, _ := otherVenue(ctx, t, pool)
	repo := layout.NewRepository()

	halls, err := repo.ListHalls(ctx, pool, res.VenueID)
	require.NoError(t, err)
	require.Len(t, halls, 2)
	require.Equal(t, seed.MainHall, halls[0].Name, "ordered by sort_order")
	require.Equal(t, 160, halls[0].FieldW)
	require.Equal(t, seed.VIPHall, halls[1].Name)

	foreign, err := repo.ListHalls(ctx, pool, foreignVenue)
	require.NoError(t, err)
	require.Len(t, foreign, 1)

	_, err = repo.GetHall(ctx, pool, res.VenueID, foreignHall)
	require.ErrorIs(t, err, domain.ErrNotFound, "a hall of another venue is invisible")
	_, err = repo.GetHall(ctx, pool, res.VenueID, "bad")
	require.ErrorIs(t, err, domain.ErrNotFound)

	main := res.Halls[seed.MainHall]
	_, err = pool.Exec(ctx, `update tables set archived_at = now() where id = $1`, res.Objects[seed.MainHall]["18"])
	require.NoError(t, err)
	objects, err := repo.ListObjects(ctx, pool, main)
	require.NoError(t, err)
	kinds := map[domain.ObjectKind]int{}
	for _, o := range objects {
		kinds[o.Kind]++
		require.NotEqual(t, "18", o.Label, "archived objects are left out")
		require.Equal(t, main, o.HallID)
	}
	require.Equal(t, map[domain.ObjectKind]int{domain.ObjectTable: 17, domain.ObjectBarSeat: 3, domain.ObjectPartition: 3}, kinds)

	empty, err := repo.ListHalls(ctx, pool, "00000000-0000-4000-8000-000000000000")
	require.NoError(t, err)
	require.NotNil(t, empty)
	require.Empty(t, empty)
}
