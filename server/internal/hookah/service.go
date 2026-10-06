package hookah

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/layout"
	"shisha/server/internal/store"
	"shisha/server/internal/venue"
)

// Service holds the hookah scenarios. In slice 0 it builds the hall snapshot for the WS subscribe.
type Service struct {
	pool    *pgxpool.Pool
	hookahs *Repository
	layout  *layout.Repository
	venues  *venue.Repository
}

func NewService(pool *pgxpool.Pool, hookahs *Repository, layout *layout.Repository, venues *venue.Repository) *Service {
	return &Service{pool: pool, hookahs: hookahs, layout: layout, venues: venues}
}

// HallState is the state.snapshot of tech.md §9 and v3 §11, read in one transaction so the hall, its
// objects and its hookahs agree. Statuses are computed at now with each hookah's own plan snapshot.
// staff_online stays empty here: the hub knows who is connected and fills it in.
func (s *Service) HallState(ctx context.Context, venueID, hallID string, now time.Time) (domain.HallState, error) {
	var state domain.HallState
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		hall, err := s.layout.GetHall(ctx, tx, venueID, hallID)
		if err != nil {
			return err
		}
		plan, err := s.venues.GetPlan(ctx, tx, venueID)
		if err != nil {
			return err
		}
		objects, err := s.layout.ListObjects(ctx, tx, hallID)
		if err != nil {
			return err
		}
		live, err := s.hookahs.ListLive(ctx, tx, hallID)
		if err != nil {
			return err
		}
		hookahs := make([]domain.Hookah, 0, len(live))
		for _, l := range live {
			h := l.Hookah
			h.Status = domain.HookahStatus(h, l.Plan, now)
			hookahs = append(hookahs, h)
		}
		state = domain.HallState{ServerTime: now.UTC(), Hall: hall, Plan: plan, Objects: objects, Hookahs: hookahs}
		return nil
	})
	if err != nil {
		return domain.HallState{}, fmt.Errorf("hall state %s: %w", hallID, err)
	}
	return state, nil
}
