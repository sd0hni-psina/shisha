// Package venue owns venues and their service plan.
package venue

import (
	"context"
	"encoding/json"
	"fmt"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Repository is SQL and mapping only.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

func (r *Repository) GetByID(ctx context.Context, q store.Querier, venueID string) (domain.Venue, error) {
	var v domain.Venue
	err := q.QueryRow(ctx, `select id, name, join_code, timezone from venues where id = $1`, venueID).
		Scan(&v.ID, &v.Name, &v.JoinCode, &v.Timezone)
	if err != nil {
		return domain.Venue{}, fmt.Errorf("get venue %s: %w", venueID, store.NotFound(err))
	}
	return v, nil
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
