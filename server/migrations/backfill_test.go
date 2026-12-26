package migrations_test

import (
	"encoding/json"
	"log/slog"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
	"shisha/server/internal/store/storetest"
)

// tech.md §6 v14: a venue that saved its plan before slice 8 must still be able to start a hookah.
func TestBackfillMakesAStoredPlanValidAgain(t *testing.T) {
	cases := []struct {
		name                     string
		grace, missed            int
		wantEscalate, wantMissed int
	}{
		{"the default plan gets the default threshold", 120, 600, 180, 600},
		{"a tight plan gets what fits", 120, 200, 79, 200},
		{"a plan with no room gets room", 120, 121, 30, 151},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			dbURL := storetest.NewDatabase(t)
			pool, err := pgxpool.New(ctx, dbURL)
			require.NoError(t, err)
			defer pool.Close()
			f := newFixture(ctx, t, pool)

			plan := domain.DefaultPlan()
			plan.GraceSec, plan.MissedAfterSec = tc.grace, tc.missed
			raw, err := json.Marshal(plan)
			require.NoError(t, err)
			_, err = pool.Exec(ctx, `update venues set service_plan = $2::jsonb - 'escalate_after_sec' where id = $1`, f.venueID, string(raw))
			require.NoError(t, err)
			_, err = pool.Exec(ctx, `delete from goose_db_version where version_id = 6`)
			require.NoError(t, err)

			require.NoError(t, store.Migrate(ctx, dbURL, slog.New(slog.DiscardHandler)))

			require.NoError(t, pool.QueryRow(ctx, `select service_plan from venues where id = $1`, f.venueID).Scan(&raw))
			var got domain.Plan
			require.NoError(t, json.Unmarshal(raw, &got))
			require.NoError(t, domain.ValidatePlan(got))
			require.Equal(t, tc.wantEscalate, got.EscalateAfterSec)
			require.Equal(t, tc.wantMissed, got.MissedAfterSec)
		})
	}
}
