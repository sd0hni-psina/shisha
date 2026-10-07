package push

import (
	"context"
	"fmt"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Service holds the subscription scenarios of tech.md §8 v4.
type Service struct {
	pool  *pgxpool.Pool
	repo  *Repository
	clock func() time.Time
}

func NewService(pool *pgxpool.Pool, repo *Repository, clock func() time.Time) *Service {
	return &Service{pool: pool, repo: repo, clock: clock}
}

// Subscribe stores the device's subscription for its session and retires any other subscription of
// that session, in one transaction. Repeating it with the same endpoint changes nothing.
func (s *Service) Subscribe(ctx context.Context, sessionID string, in domain.PushSubscriptionInput) error {
	if err := validSubscription(in); err != nil {
		return fmt.Errorf("subscribe: %w", err)
	}
	now := s.clock()
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		id, err := s.repo.UpsertSubscription(ctx, tx, sessionID, in, now)
		if err != nil {
			return err
		}
		return s.repo.ExpireOtherSubscriptions(ctx, tx, sessionID, id, now)
	})
	if err != nil {
		return fmt.Errorf("subscribe: %w", err)
	}
	return nil
}

// Unsubscribe stops the subscription with this endpoint if the session owns it; anything else is a
// no-op, so a repeat or a stale endpoint answers the same.
func (s *Service) Unsubscribe(ctx context.Context, sessionID, endpoint string) error {
	if err := s.repo.ExpireSessionSubscription(ctx, s.pool, sessionID, endpoint, s.clock()); err != nil {
		return fmt.Errorf("unsubscribe: %w", err)
	}
	return nil
}

// State is GET /push/subscriptions/current: whether the session has a live subscription and when the
// push service last took a push for it (tech.md §8 v7).
func (s *Service) State(ctx context.Context, sessionID string) (domain.PushState, error) {
	st, err := s.repo.SessionState(ctx, s.pool, sessionID)
	if err != nil {
		return domain.PushState{}, fmt.Errorf("push state: %w", err)
	}
	return st, nil
}

func validSubscription(in domain.PushSubscriptionInput) error {
	u, err := url.Parse(in.Endpoint)
	switch {
	case in.Endpoint == "" || err != nil || u.Scheme != "https" || u.Host == "":
		return fmt.Errorf("endpoint %q: %w", in.Endpoint, domain.ErrPushSubscriptionInvalid)
	case in.Keys.P256dh == "" || in.Keys.Auth == "":
		return fmt.Errorf("missing keys: %w", domain.ErrPushSubscriptionInvalid)
	case in.Standalone == nil:
		return &domain.ValidationError{Fields: map[string]string{"standalone": domain.ReasonRequired}}
	}
	return nil
}
