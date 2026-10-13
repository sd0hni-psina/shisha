package cleanup

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Config struct {
	Pool   *pgxpool.Pool
	Repo   *Repository
	Clock  func() time.Time
	Tick   time.Duration
	Logger *slog.Logger
	// RefreshTTL decides a dead session, as tech.md §8 v4 does for refresh itself.
	RefreshTTL time.Duration
}

// Service runs the retention job of tech.md §7 v11 on its own ticker.
type Service struct {
	cfg Config
}

func New(cfg Config) *Service { return &Service{cfg: cfg} }

// Result counts what one run removed.
type Result struct {
	JoinAttempts, PushDeliveries, Sessions int64
}

// Run ticks once immediately, so a fresh deploy does not wait a full Tick before its first sweep,
// then on every Tick after that until ctx is done.
func (s *Service) Run(ctx context.Context) error {
	s.run(ctx)
	t := time.NewTicker(s.cfg.Tick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
			s.run(ctx)
		}
	}
}

func (s *Service) run(ctx context.Context) {
	res, err := s.Tick(ctx, s.cfg.Clock())
	if err != nil {
		s.cfg.Logger.Error("cleanup tick failed", "err", err)
		return
	}
	s.cfg.Logger.Debug("cleanup tick", "join_attempts", res.JoinAttempts, "push_deliveries", res.PushDeliveries, "sessions", res.Sessions)
}

// Tick runs the three deletes against now. No transaction holds them together: each is idempotent
// on its own, and the order between them does not matter (tech.md §7 v11).
func (s *Service) Tick(ctx context.Context, now time.Time) (Result, error) {
	var res Result
	var err error
	if res.JoinAttempts, err = s.cfg.Repo.DeleteOldJoinAttempts(ctx, s.cfg.Pool, now); err != nil {
		return Result{}, err
	}
	if res.PushDeliveries, err = s.cfg.Repo.DeleteOldPushDeliveries(ctx, s.cfg.Pool, now); err != nil {
		return Result{}, err
	}
	if res.Sessions, err = s.cfg.Repo.DeleteDeadSessions(ctx, s.cfg.Pool, now, s.cfg.RefreshTTL); err != nil {
		return Result{}, err
	}
	return res, nil
}
