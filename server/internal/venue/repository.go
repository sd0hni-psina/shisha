// Package venue owns venues and their service plan.
package venue

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Repository is SQL and mapping only.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

const venueColumns = `id, name, join_code, timezone`

func scanVenue(row pgx.Row) (domain.Venue, error) {
	var v domain.Venue
	err := row.Scan(&v.ID, &v.Name, &v.JoinCode, &v.Timezone)
	return v, err
}

func (r *Repository) GetByID(ctx context.Context, q store.Querier, venueID string) (domain.Venue, error) {
	v, err := scanVenue(q.QueryRow(ctx, `select `+venueColumns+` from venues where id = $1`, venueID))
	if err != nil {
		return domain.Venue{}, fmt.Errorf("get venue %s: %w", venueID, store.NotFound(err))
	}
	return v, nil
}

// GetByJoinCode finds the venue a master joins with this code.
func (r *Repository) GetByJoinCode(ctx context.Context, q store.Querier, code string) (domain.Venue, error) {
	v, err := scanVenue(q.QueryRow(ctx, `select `+venueColumns+` from venues where join_code = $1`, code))
	if err != nil {
		return domain.Venue{}, fmt.Errorf("get venue by code: %w", store.NotFound(err))
	}
	return v, nil
}

// Insert creates a venue unless another venue holds the code; inserted is false then, and the
// transaction stays usable for the next code.
func (r *Repository) Insert(ctx context.Context, q store.Querier, ownerID, name, code string, plan domain.Plan, now time.Time) (v domain.Venue, inserted bool, err error) {
	raw, err := json.Marshal(plan)
	if err != nil {
		return domain.Venue{}, false, fmt.Errorf("encode plan: %w", err)
	}
	v, err = scanVenue(q.QueryRow(ctx, `
		insert into venues (owner_id, name, join_code, service_plan, created_at, updated_at)
		values ($1, $2, $3, $4, $5, $5)
		on conflict (join_code) do nothing
		returning `+venueColumns, ownerID, name, code, raw, now))
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Venue{}, false, nil
	}
	if err != nil {
		return domain.Venue{}, false, fmt.Errorf("insert venue %q: %w", name, err)
	}
	return v, true, nil
}

// SetJoinCode replaces the venue's code. set is false when another venue holds the code.
func (r *Repository) SetJoinCode(ctx context.Context, q store.Querier, venueID, code string, now time.Time) (set bool, err error) {
	tag, err := q.Exec(ctx, `update venues set join_code = $2, updated_at = $3 where id = $1`, venueID, code, now)
	if store.IsUniqueViolation(err, "venues_join_code_key") {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("set join code of %s: %w", venueID, store.NotFound(err))
	}
	if tag.RowsAffected() == 0 {
		return false, fmt.Errorf("set join code of %s: %w", venueID, domain.ErrNotFound)
	}
	return true, nil
}

// GetPlan returns the venue's current service plan. Live hookahs never read it: they run on their snapshot.
func (r *Repository) GetPlan(ctx context.Context, q store.Querier, venueID string) (domain.Plan, error) {
	var raw []byte
	if err := q.QueryRow(ctx, `select service_plan from venues where id = $1`, venueID).Scan(&raw); err != nil {
		return domain.Plan{}, fmt.Errorf("get plan of venue %s: %w", venueID, store.NotFound(err))
	}
	var p domain.Plan
	if err := json.Unmarshal(raw, &p); err != nil {
		return domain.Plan{}, fmt.Errorf("decode plan of venue %s: %w", venueID, err)
	}
	return p, nil
}

// SavePlan replaces the venue's service plan. Live hookahs keep their snapshot.
func (r *Repository) SavePlan(ctx context.Context, q store.Querier, venueID string, plan domain.Plan, now time.Time) error {
	raw, err := json.Marshal(plan)
	if err != nil {
		return fmt.Errorf("encode plan: %w", err)
	}
	tag, err := q.Exec(ctx, `update venues set service_plan = $2, updated_at = $3 where id = $1`, venueID, raw, now)
	if err != nil {
		return fmt.Errorf("save plan of %s: %w", venueID, err)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("save plan of %s: %w", venueID, domain.ErrNotFound)
	}
	return nil
}
