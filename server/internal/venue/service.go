package venue

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"math/big"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/layout"
	"shisha/server/internal/realtime"
	"shisha/server/internal/store"
)

// maxCodeAttempts bounds the search for a free code (tech.md §7 v4). Even at a thousand venues
// twenty draws all colliding has a chance of 1e-20.
const maxCodeAttempts = 20

// Service holds the venue scenarios: creation with a fresh join code, code rotation and the service plan.
type Service struct {
	pool   *pgxpool.Pool
	venues *Repository
	halls  *layout.Repository
	bus    realtime.Broadcaster
	clock  func() time.Time
	// codes draws a candidate join code; tests replace it to force collisions.
	codes func() (string, error)
	// planMu runs plan saves one at a time from transaction to publish, so two saves never reach the
	// rooms in an order other than their commits.
	planMu sync.Mutex
}

// Config lists the dependencies of the venue scenarios.
type Config struct {
	Pool   *pgxpool.Pool
	Venues *Repository
	// Halls lists the rooms plan.updated goes to.
	Halls *layout.Repository
	Bus   realtime.Broadcaster
	Clock func() time.Time
}

func NewService(cfg Config) *Service {
	return &Service{pool: cfg.Pool, venues: cfg.Venues, halls: cfg.Halls, bus: cfg.Bus, clock: cfg.Clock, codes: randomJoinCode}
}

// randomJoinCode draws four digits from crypto/rand, leading zeros kept.
func randomJoinCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(10000))
	if err != nil {
		return "", fmt.Errorf("draw join code: %w", err)
	}
	return fmt.Sprintf("%04d", n.Int64()), nil
}

var errNoFreeCode = errors.New("no free join code")

// Create inserts a venue with the default plan of tech.md §7 and a join code no other venue holds,
// inside the caller's transaction: registration creates the account, the venue and the owner at once.
func (s *Service) Create(ctx context.Context, tx pgx.Tx, ownerID, name string) (domain.Venue, error) {
	for range maxCodeAttempts {
		code, err := s.codes()
		if err != nil {
			return domain.Venue{}, err
		}
		v, inserted, err := s.venues.Insert(ctx, tx, ownerID, name, code, domain.DefaultPlan(), s.clock())
		if err != nil {
			return domain.Venue{}, fmt.Errorf("create venue: %w", err)
		}
		if inserted {
			return v, nil
		}
	}
	return domain.Venue{}, fmt.Errorf("create venue: %w", errNoFreeCode)
}

// RotateCode gives the venue a new join code. Only the owner may (tech.md §1, §7 v4): masters see
// the code in their settings, so a master able to rotate it could lock everyone else out.
// The old code stops working at once; issued sessions stay.
func (s *Service) RotateCode(ctx context.Context, venueID string, role domain.Role) (domain.JoinCode, error) {
	if role != domain.RoleOwner {
		return domain.JoinCode{}, fmt.Errorf("rotate code as %s: %w", role, domain.ErrForbidden)
	}
	current, err := s.venues.GetByID(ctx, s.pool, venueID)
	if err != nil {
		return domain.JoinCode{}, fmt.Errorf("rotate code: %w", err)
	}
	for range maxCodeAttempts {
		code, err := s.codes()
		if err != nil {
			return domain.JoinCode{}, err
		}
		if code == current.JoinCode {
			continue
		}
		set, err := s.venues.SetJoinCode(ctx, s.pool, venueID, code, s.clock())
		if err != nil {
			return domain.JoinCode{}, fmt.Errorf("rotate code: %w", err)
		}
		if set {
			return domain.JoinCode{JoinCode: code}, nil
		}
	}
	return domain.JoinCode{}, fmt.Errorf("rotate code: %w", errNoFreeCode)
}

// Plan is GET /venues/current/service-plan: owner and admin read the plan they may change (tech.md §8 v8).
func (s *Service) Plan(ctx context.Context, venueID string, role domain.Role) (domain.Plan, error) {
	if !role.EditsPlan() {
		return domain.Plan{}, fmt.Errorf("read plan as %s: %w", role, domain.ErrForbidden)
	}
	p, err := s.venues.GetPlan(ctx, s.pool, venueID)
	if err != nil {
		return domain.Plan{}, fmt.Errorf("read plan: %w", err)
	}
	return p, nil
}

// SavePlan is PUT /venues/current/service-plan (tech.md §7 v8, §8 v8): the role, the format version and
// the plan rules, in that order. The saved plan goes to every hall room of the venue as plan.updated
// after the commit; live hookahs keep running on their snapshot.
func (s *Service) SavePlan(ctx context.Context, venueID string, role domain.Role, in domain.Plan) (domain.Plan, error) {
	if !role.EditsPlan() {
		return domain.Plan{}, fmt.Errorf("save plan as %s: %w", role, domain.ErrForbidden)
	}
	if err := domain.CheckPlanVersion(in); err != nil {
		return domain.Plan{}, fmt.Errorf("save plan: %w", err)
	}
	p := domain.NormalizePlan(in)
	if err := domain.ValidatePlan(p); err != nil {
		return domain.Plan{}, fmt.Errorf("save plan: %w", err)
	}

	s.planMu.Lock()
	defer s.planMu.Unlock()
	var halls []domain.Hall
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		if err := s.venues.SavePlan(ctx, tx, venueID, p, s.clock()); err != nil {
			return err
		}
		var err error
		halls, err = s.halls.ListHalls(ctx, tx, venueID)
		return err
	})
	if err != nil {
		return domain.Plan{}, fmt.Errorf("save plan: %w", err)
	}
	for _, h := range halls {
		s.bus.Publish(venueID, h.ID, realtime.TypePlanUpdated, realtime.PlanUpdatedData{Plan: p})
	}
	return p, nil
}
