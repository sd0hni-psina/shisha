package shift

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/hookah"
	"shisha/server/internal/layout"
	"shisha/server/internal/realtime"
	"shisha/server/internal/staff"
	"shisha/server/internal/store"
)

// Config lists the dependencies of the shift scenarios.
type Config struct {
	Pool    *pgxpool.Pool
	Shifts  *Repository
	Staff   *staff.Repository
	Hookahs *hookah.Repository
	// Halls lists the rooms staff.updated goes to.
	Halls *layout.Repository
	Bus   realtime.Broadcaster
	Clock func() time.Time
	// Writes is shared with the hookah service and the scheduler (tech.md §7 v6): ending a shift
	// clears claimed_by on the member's open tasks too, so its service.unclaimed must reach the room
	// in commit order with every other hookah event, not race one that is settling at the same time.
	Writes *sync.Mutex
}

// Service holds the shift scenarios of tech.md §7 v13 (P2).
type Service struct {
	cfg Config
}

func NewService(cfg Config) *Service { return &Service{cfg: cfg} }

// Start is POST /shifts/start: the caller opens their own shift, idempotently.
func (s *Service) Start(ctx context.Context, actor auth.Claims) (domain.Shift, error) {
	var out domain.Shift
	var halls []domain.Hall
	err := store.WithTx(ctx, s.cfg.Pool, func(tx pgx.Tx) error {
		var opened bool
		var err error
		if out, opened, err = s.cfg.Shifts.Start(ctx, tx, actor.VenueID, actor.StaffID, s.cfg.Clock()); err != nil || !opened {
			return err
		}
		halls, err = s.cfg.Halls.ListHalls(ctx, tx, actor.VenueID)
		return err
	})
	if err != nil {
		return domain.Shift{}, fmt.Errorf("start shift: %w", err)
	}
	s.publishUpdated(actor.VenueID, actor.StaffID, halls)
	return out, nil
}

// End is POST /shifts/end: the caller ends their own shift and loses every claim it was holding.
func (s *Service) End(ctx context.Context, actor auth.Claims) (domain.Shift, error) {
	out, err := s.endAndUnclaim(ctx, actor.VenueID, actor.StaffID, nil)
	if err != nil {
		return domain.Shift{}, fmt.Errorf("end shift: %w", err)
	}
	return out, nil
}

// ForceEnd is POST /staff/{staff_id}/shift/end, roles owner and admin: closing a forgotten shift.
func (s *Service) ForceEnd(ctx context.Context, actor auth.Claims, staffID string) (domain.Shift, error) {
	if !actor.Role.ManagesStaff() {
		return domain.Shift{}, fmt.Errorf("force-end shift as %s: %w", actor.Role, domain.ErrForbidden)
	}
	if _, err := s.cfg.Staff.GetByID(ctx, s.cfg.Pool, actor.VenueID, staffID); err != nil {
		return domain.Shift{}, fmt.Errorf("force-end shift of %s: %w", staffID, err)
	}
	out, err := s.endAndUnclaim(ctx, actor.VenueID, staffID, &actor.StaffID)
	if err != nil {
		return domain.Shift{}, fmt.Errorf("force-end shift of %s: %w", staffID, err)
	}
	return out, nil
}

// publishUpdated tells every hall room that staffID's shift changed (tech.md §9 v14), so their other
// devices, and theirs when an administrator closed the shift, read GET /me again.
func (s *Service) publishUpdated(venueID, staffID string, halls []domain.Hall) {
	for _, h := range halls {
		s.cfg.Bus.Publish(venueID, h.ID, realtime.TypeStaffUpdated, realtime.StaffUpdatedData{StaffID: staffID})
	}
}

// unclaimedMsg is one service.unclaimed to publish once the transaction that produced it has committed.
type unclaimedMsg struct {
	hallID string
	data   realtime.ServiceUnclaimedData
}

// endAndUnclaim closes staffID's shift and drops their open claims in one transaction (tech.md §7
// v13, P2), then publishes service.unclaimed for each and staff.updated: a dedicated small write, like hookah.Service's.
func (s *Service) endAndUnclaim(ctx context.Context, venueID, staffID string, endedBy *string) (domain.Shift, error) {
	s.cfg.Writes.Lock()
	defer s.cfg.Writes.Unlock()
	now := s.cfg.Clock()
	var out domain.Shift
	var msgs []unclaimedMsg
	var halls []domain.Hall
	err := store.WithTx(ctx, s.cfg.Pool, func(tx pgx.Tx) error {
		var closed bool
		var err error
		out, closed, err = s.cfg.Shifts.End(ctx, tx, staffID, endedBy, now)
		if err != nil {
			return err
		}
		if closed {
			if halls, err = s.cfg.Halls.ListHalls(ctx, tx, venueID); err != nil {
				return err
			}
		}
		unclaimed, err := s.cfg.Hookahs.UnclaimAllOf(ctx, tx, staffID)
		if err != nil {
			return err
		}
		for _, ref := range unclaimed {
			live, err := s.cfg.Hookahs.Get(ctx, tx, ref.HookahID)
			if err != nil {
				return err
			}
			msgs = append(msgs, unclaimedMsg{
				hallID: live.Hookah.HallID,
				data:   realtime.ServiceUnclaimedData{EventID: ref.EventID, HookahID: ref.HookahID},
			})
		}
		return nil
	})
	if err != nil {
		return domain.Shift{}, err
	}
	for _, m := range msgs {
		s.cfg.Bus.Publish(venueID, m.hallID, realtime.TypeServiceUnclaimed, m.data)
	}
	s.publishUpdated(venueID, staffID, halls)
	return out, nil
}
