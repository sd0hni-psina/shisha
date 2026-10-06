package hookah

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/layout"
	"shisha/server/internal/realtime"
	"shisha/server/internal/store"
	"shisha/server/internal/venue"
)

// Presence tells who is connected to a hall room; the hub implements it.
type Presence interface {
	StaffOnline(hallID string) []domain.StaffOnline
}

type Config struct {
	Pool     *pgxpool.Pool
	Hookahs  *Repository
	Layout   *layout.Repository
	Venues   *venue.Repository
	Bus      realtime.Broadcaster
	Presence Presence
	Clock    func() time.Time
	// Writes is shared with the scheduler. Every hookah write holds it from the transaction to the
	// publish, so events reach a room in commit order (tech.md §7 v6): a finish never overtakes the start
	// of the same hookah, and a late service.due never lands after the hookah moved.
	Writes *sync.Mutex
}

// Service holds the hookah scenarios of tech.md §8 v6 and builds the hall snapshot.
type Service struct {
	cfg Config
}

func NewService(cfg Config) *Service { return &Service{cfg: cfg} }

// Actor is who asks: the venue and the staff member from the guard.
type Actor struct {
	VenueID string
	StaffID string
}

// message is one WS event to publish once the transaction that produced it has committed.
type message struct {
	hallID, eventType string
	data              any
}

// write runs fn in one transaction under the shared lock and publishes its messages after the commit.
// The clock is read under the lock too, so started_at follows the commit order.
func (s *Service) write(ctx context.Context, action, venueID string, fn func(tx pgx.Tx, now time.Time) ([]message, error)) error {
	s.cfg.Writes.Lock()
	defer s.cfg.Writes.Unlock()
	now := s.cfg.Clock()
	var msgs []message
	err := store.WithTx(ctx, s.cfg.Pool, func(tx pgx.Tx) error {
		var err error
		msgs, err = fn(tx, now)
		return err
	})
	if err != nil {
		return fmt.Errorf("%s: %w", action, err)
	}
	for _, m := range msgs {
		s.cfg.Bus.Publish(venueID, m.hallID, m.eventType, m.data)
	}
	return nil
}

// current reads a hookah as it stands after the transaction's own writes, with its status at now.
func (s *Service) current(ctx context.Context, tx pgx.Tx, hookahID string, now time.Time) (domain.Hookah, error) {
	l, err := s.cfg.Hookahs.Get(ctx, tx, hookahID)
	if err != nil {
		return domain.Hookah{}, err
	}
	h := l.Hookah
	h.Status = domain.HookahStatus(h, now)
	return h, nil
}

// Start is POST /objects/{id}/hookah. A key the venue already used answers its hookah as it is now, with
// created false and no event (tech.md §8 v6).
func (s *Service) Start(ctx context.Context, a Actor, objectID, rawKey string) (h domain.Hookah, created bool, err error) {
	key, err := domain.IdempotencyKey(rawKey)
	if err != nil {
		return domain.Hookah{}, false, fmt.Errorf("start hookah: %w", err)
	}
	err = s.write(ctx, "start hookah", a.VenueID, func(tx pgx.Tx, now time.Time) ([]message, error) {
		id, found, err := s.cfg.Hookahs.FindByKey(ctx, tx, a.VenueID, key)
		if err != nil {
			return nil, err
		}
		if found {
			h, err = s.current(ctx, tx, id, now)
			return nil, err
		}
		target, err := s.cfg.Hookahs.ShareTarget(ctx, tx, a.VenueID, objectID)
		if err != nil {
			return nil, err
		}
		if err := domain.CheckTarget(target); err != nil {
			return nil, err
		}
		plan, err := s.cfg.Venues.GetPlan(ctx, tx, a.VenueID)
		if err != nil {
			return nil, err
		}
		schedule, err := domain.ScheduleHookah(plan, now)
		if err != nil {
			return nil, err
		}
		id, inserted, err := s.cfg.Hookahs.Insert(ctx, tx, NewHookah{
			VenueID: a.VenueID, HallID: target.HallID, ObjectID: target.ID, StartedBy: a.StaffID,
			Key: key, Plan: plan, Schedule: schedule,
		})
		if err != nil {
			return nil, err
		}
		if !inserted {
			// Another process committed this key between the lookup and the insert.
			if id, _, err = s.cfg.Hookahs.FindByKey(ctx, tx, a.VenueID, key); err != nil {
				return nil, err
			}
			h, err = s.current(ctx, tx, id, now)
			return nil, err
		}
		if err := s.cfg.Hookahs.InsertEvents(ctx, tx, id, schedule.Events); err != nil {
			return nil, err
		}
		if h, err = s.current(ctx, tx, id, now); err != nil {
			return nil, err
		}
		created = true
		// tech.md §9 v6: the list travels in events, hookah.events stays empty.
		bare := h
		bare.Events = nil
		return []message{{h.HallID, realtime.TypeHookahStarted, realtime.HookahStartedData{Hookah: bare, Events: h.Events, Status: h.Status}}}, nil
	})
	if err != nil {
		return domain.Hookah{}, false, err
	}
	return h, created, nil
}

// Transfer is POST /hookahs/{id}/transfer: the hookah moves with its times untouched, to any hall of the
// venue. The event reaches the room it left and, across halls, the room it entered.
func (s *Service) Transfer(ctx context.Context, a Actor, hookahID string, in domain.TransferInput) (domain.Hookah, error) {
	toID, err := in.Check()
	if err != nil {
		return domain.Hookah{}, fmt.Errorf("transfer hookah: %w", err)
	}
	var h domain.Hookah
	err = s.write(ctx, "transfer hookah", a.VenueID, func(tx pgx.Tx, now time.Time) ([]message, error) {
		live, err := s.cfg.Hookahs.Lock(ctx, tx, a.VenueID, hookahID)
		if err != nil {
			return nil, err
		}
		from := live.Hookah
		if err := domain.CheckNotFinished(from.ID, from.State); err != nil {
			return nil, err
		}
		target, err := s.cfg.Hookahs.ShareTarget(ctx, tx, a.VenueID, toID)
		if err != nil {
			return nil, err
		}
		stay, err := domain.DecideTransfer(from.ObjectID, target)
		if err != nil {
			return nil, err
		}
		if stay {
			h, err = s.current(ctx, tx, from.ID, now)
			return nil, err
		}
		if err := s.cfg.Hookahs.Move(ctx, tx, from.ID, target, now); err != nil {
			return nil, err
		}
		if err := s.cfg.Hookahs.InsertTransfer(ctx, tx, from.ID, from.ObjectID, target.ID, a.StaffID, now); err != nil {
			return nil, err
		}
		if h, err = s.current(ctx, tx, from.ID, now); err != nil {
			return nil, err
		}
		data := realtime.HookahTransferredData{
			HookahID: h.ID, FromObjectID: from.ObjectID, ToObjectID: target.ID, MovedBy: a.StaffID, Status: h.Status,
		}
		msgs := []message{{from.HallID, realtime.TypeHookahTransferred, data}}
		if target.HallID != from.HallID {
			msgs = append(msgs, message{target.HallID, realtime.TypeHookahTransferred, data})
		}
		return msgs, nil
	})
	if err != nil {
		return domain.Hookah{}, err
	}
	return h, nil
}

// Finish is POST /hookahs/{id}/finish: the future is cancelled, due events stay for history.
func (s *Service) Finish(ctx context.Context, a Actor, hookahID string, in domain.FinishInput) (domain.Hookah, error) {
	reason, err := in.Check()
	if err != nil {
		return domain.Hookah{}, fmt.Errorf("finish hookah: %w", err)
	}
	var h domain.Hookah
	err = s.write(ctx, "finish hookah", a.VenueID, func(tx pgx.Tx, now time.Time) ([]message, error) {
		live, err := s.cfg.Hookahs.Lock(ctx, tx, a.VenueID, hookahID)
		if err != nil {
			return nil, err
		}
		if err := domain.CheckNotFinished(hookahID, live.Hookah.State); err != nil {
			return nil, err
		}
		finished, err := s.cfg.Hookahs.Finish(ctx, tx, hookahID, reason, a.StaffID, now)
		if err != nil {
			return nil, err
		}
		if !finished {
			return nil, fmt.Errorf("hookah %s finished meanwhile: %w", hookahID, domain.ErrHookahFinished)
		}
		if err := s.cfg.Hookahs.CancelPending(ctx, tx, hookahID); err != nil {
			return nil, err
		}
		if h, err = s.current(ctx, tx, hookahID, now); err != nil {
			return nil, err
		}
		return []message{{live.Hookah.HallID, realtime.TypeHookahFinished, realtime.HookahFinishedData{
			HookahID: hookahID, ObjectID: live.Hookah.ObjectID, Reason: reason, FinishedBy: a.StaffID,
		}}}, nil
	})
	if err != nil {
		return domain.Hookah{}, err
	}
	return h, nil
}

// State is GET /halls/{id}/state: the snapshot of HallState with the members the hub sees in the room.
func (s *Service) State(ctx context.Context, venueID, hallID string) (domain.HallState, error) {
	state, err := s.HallState(ctx, venueID, hallID, s.cfg.Clock())
	if err != nil {
		return domain.HallState{}, err
	}
	state.StaffOnline = s.cfg.Presence.StaffOnline(hallID)
	return state, nil
}

// HallState is the state.snapshot of tech.md §9 and v3 §11, read in one transaction so the hall, its
// objects and its hookahs agree. Statuses are computed at now with each hookah's own thresholds.
// staff_online stays empty here: the hub knows who is connected and fills it in.
func (s *Service) HallState(ctx context.Context, venueID, hallID string, now time.Time) (domain.HallState, error) {
	var state domain.HallState
	err := store.WithTx(ctx, s.cfg.Pool, func(tx pgx.Tx) error {
		hall, err := s.cfg.Layout.GetHall(ctx, tx, venueID, hallID)
		if err != nil {
			return err
		}
		plan, err := s.cfg.Venues.GetPlan(ctx, tx, venueID)
		if err != nil {
			return err
		}
		objects, err := s.cfg.Layout.ListObjects(ctx, tx, hallID)
		if err != nil {
			return err
		}
		live, err := s.cfg.Hookahs.ListLive(ctx, tx, hallID)
		if err != nil {
			return err
		}
		hookahs := make([]domain.Hookah, 0, len(live))
		for _, l := range live {
			h := l.Hookah
			h.Status = domain.HookahStatus(h, now)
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
