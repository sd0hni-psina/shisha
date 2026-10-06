package staff

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/layout"
	"shisha/server/internal/store"
	"shisha/server/internal/venue"
)

// Service holds the staff scenarios: it opens the transaction and decides, repositories only read.
type Service struct {
	pool   *pgxpool.Pool
	staff  *Repository
	venues *venue.Repository
	layout *layout.Repository
}

func NewService(pool *pgxpool.Pool, staff *Repository, venues *venue.Repository, layout *layout.Repository) *Service {
	return &Service{pool: pool, staff: staff, venues: venues, layout: layout}
}

// Me is GET /me: the staff member, the venue and its halls, read in one transaction so the three
// parts agree. A token of a deleted member is unauthorized; a blocked member is forbidden (tech.md §8).
func (s *Service) Me(ctx context.Context, venueID, staffID string) (domain.Me, error) {
	var me domain.Me
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		member, err := s.member(ctx, tx, venueID, staffID)
		if err != nil {
			return err
		}
		v, err := s.venues.GetByID(ctx, tx, venueID)
		if err != nil {
			return err
		}
		halls, err := s.layout.ListHalls(ctx, tx, venueID)
		if err != nil {
			return err
		}
		me = domain.Me{Staff: member, Venue: v, Halls: halls}
		return nil
	})
	if err != nil {
		return domain.Me{}, fmt.Errorf("me: %w", err)
	}
	return me, nil
}

// DisplayName is the name shown in staff_online; the WS handler checks the member with it.
func (s *Service) DisplayName(ctx context.Context, venueID, staffID string) (string, error) {
	member, err := s.member(ctx, s.pool, venueID, staffID)
	if err != nil {
		return "", fmt.Errorf("display name: %w", err)
	}
	return member.DisplayName, nil
}

func (s *Service) member(ctx context.Context, q store.Querier, venueID, staffID string) (domain.Staff, error) {
	member, err := s.staff.GetByID(ctx, q, venueID, staffID)
	if errors.Is(err, domain.ErrNotFound) {
		// The token is valid but its owner is gone: the session is over.
		return domain.Staff{}, fmt.Errorf("staff %s no longer exists: %w", staffID, domain.ErrUnauthorized)
	}
	if err != nil {
		return domain.Staff{}, err
	}
	if member.Blocked {
		return domain.Staff{}, fmt.Errorf("staff %s is blocked: %w", staffID, domain.ErrForbidden)
	}
	return member, nil
}
