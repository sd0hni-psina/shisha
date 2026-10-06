package venue

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"math/big"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
)

// maxCodeAttempts bounds the search for a free code (tech.md §7 v4). Even at a thousand venues
// twenty draws all colliding has a chance of 1e-20.
const maxCodeAttempts = 20

// Service holds the venue scenarios: creation with a fresh join code and code rotation.
type Service struct {
	pool   *pgxpool.Pool
	venues *Repository
	clock  func() time.Time
	// codes draws a candidate join code; tests replace it to force collisions.
	codes func() (string, error)
}

func NewService(pool *pgxpool.Pool, venues *Repository, clock func() time.Time) *Service {
	return &Service{pool: pool, venues: venues, clock: clock, codes: randomJoinCode}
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
