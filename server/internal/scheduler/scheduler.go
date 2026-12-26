// Package scheduler runs the tick of tech.md §7: due events fire, unconfirmed ones turn missed,
// hookahs past their lifetime expire, unconfirmed tasks get their next push round (v7). Every step is
// idempotent through the state it changes.
package scheduler

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/hookah"
	"shisha/server/internal/realtime"
	"shisha/server/internal/store"
)

// dueBatch is the limit of query 1 in tech.md §7.
const dueBatch = 200

// stepDeadline and stepWarnThreshold are tech.md §7 v12 (T13): a step past the deadline aborts
// instead of holding the one shared mutex forever, and a step past the warn threshold logs before
// deadlines actually start slipping. Package-level vars, not consts, so step_test.go can shrink them
// to make an ordinary fast step exceed the budget deterministically, instead of waiting out a real 5s.
var (
	stepDeadline      = 5 * time.Second
	stepWarnThreshold = 500 * time.Millisecond
)

// Enqueuer queues push deliveries; push.Repository implements it.
type Enqueuer interface {
	EnqueueForEvent(ctx context.Context, q store.Querier, eventID, venueID string, attempt int, claimedBy *string) (int, error)
	EnqueueEscalation(ctx context.Context, q store.Querier, eventID, venueID string) (int, error)
}

type Config struct {
	Pool    *pgxpool.Pool
	Hookahs *hookah.Repository
	Push    Enqueuer
	Bus     realtime.Broadcaster
	Clock   func() time.Time
	Tick    time.Duration
	Logger  *slog.Logger
	// Writes is the lock the hookah service holds for its writes: each step keeps it from the transaction
	// to the publish, so the room gets events in commit order (tech.md §7 v6).
	Writes *sync.Mutex
	// WakePush asks the push worker to run now instead of waiting out PUSH_TICK (tech.md §7 v12, T12),
	// called after a tick that actually queued something. Optional: nil skips the wake.
	WakePush func()
}

type Scheduler struct {
	cfg Config
	// lastTick is the unix nano of the last tick that completed without error, empty ticks
	// included. It starts at construction time so /healthz (tech.md §8 v11) does not see a false
	// "never ticked" in the moment before the first real one.
	lastTick atomic.Int64
}

func New(cfg Config) *Scheduler {
	s := &Scheduler{cfg: cfg}
	s.lastTick.Store(cfg.Clock().UnixNano())
	return s
}

// Age implements httpx.Heartbeat: how long it has been since the last tick completed.
func (s *Scheduler) Age(now time.Time) time.Duration {
	return now.Sub(time.Unix(0, s.lastTick.Load()))
}

// TickResult counts what one tick changed. Repeated counts push rounds after the first.
type TickResult struct {
	Due, Missed, Expired, Repeated, Queued, Escalated, Unclaimed int
}

// event is one WS message to publish once the transaction that produced it has committed.
type event struct {
	venueID, hallID, eventType string
	data                       any
}

// step is one of the tick's four queries, named for the slow-step warning of tech.md §7 v12.
type step struct {
	name string
	run  func(context.Context, pgx.Tx, time.Time, *TickResult) ([]event, error)
}

func (s *Scheduler) Run(ctx context.Context) error {
	t := time.NewTicker(s.cfg.Tick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
			now := s.cfg.Clock()
			res, err := s.Tick(ctx, now)
			if err != nil {
				s.cfg.Logger.Error("scheduler tick failed", "err", err)
				continue
			}
			s.lastTick.Store(now.UnixNano())
			// Logged on every tick, empty ones included (slice 0 checklist): the log shows the loop is alive.
			s.cfg.Logger.Debug("scheduler tick", "due", res.Due, "missed", res.Missed, "expired", res.Expired, "repeated", res.Repeated, "queued_pushes", res.Queued)
			if res.Queued > 0 && s.cfg.WakePush != nil {
				s.cfg.WakePush()
			}
		}
	}
}

// Tick runs the four queries at now. Each runs in its own transaction and publishes only after commit,
// so a client never sees a change that a rollback undid.
func (s *Scheduler) Tick(ctx context.Context, now time.Time) (TickResult, error) {
	var res TickResult
	steps := []step{
		{"fire_due", s.fireDue},
		{"mark_missed", s.markMissed},
		{"expire", s.expire},
		{"repeat", s.repeat},
		{"escalate", s.escalate},
		{"unclaim_stale", s.unclaimStale},
	}
	for _, st := range steps {
		if err := s.run(ctx, st, now, &res); err != nil {
			return res, fmt.Errorf("scheduler tick: %w", err)
		}
	}
	return res, nil
}

func (s *Scheduler) run(ctx context.Context, st step, now time.Time, res *TickResult) error {
	s.cfg.Writes.Lock()
	defer s.cfg.Writes.Unlock()
	started := time.Now()
	ctx, cancel := context.WithTimeout(ctx, stepDeadline)
	defer cancel()
	var events []event
	err := store.WithTx(ctx, s.cfg.Pool, func(tx pgx.Tx) error {
		var err error
		events, err = st.run(ctx, tx, now, res)
		return err
	})
	if d := time.Since(started); d > stepWarnThreshold {
		s.cfg.Logger.Warn("scheduler step slow", "step", st.name, "duration", d)
	}
	if err != nil {
		return err
	}
	for _, e := range events {
		s.cfg.Bus.Publish(e.venueID, e.hallID, e.eventType, e.data)
	}
	return nil
}

func (s *Scheduler) fireDue(ctx context.Context, tx pgx.Tx, now time.Time, res *TickResult) ([]event, error) {
	fired, err := s.cfg.Hookahs.FireDue(ctx, tx, now, dueBatch)
	if err != nil {
		return nil, err
	}
	var events []event
	for _, ref := range fired {
		live, err := s.cfg.Hookahs.Get(ctx, tx, ref.HookahID)
		if err != nil {
			return nil, err
		}
		ev, ok := findEvent(live.Hookah, ref.EventID)
		if !ok {
			return nil, fmt.Errorf("fired event %s missing from hookah %s", ref.EventID, ref.HookahID)
		}
		queued, err := s.cfg.Push.EnqueueForEvent(ctx, tx, ref.EventID, live.VenueID, 1, ev.ClaimedBy)
		if err != nil {
			return nil, err
		}
		res.Queued += queued
		events = append(events, event{live.VenueID, live.Hookah.HallID, realtime.TypeServiceDue, realtime.ServiceDueData{
			Event:       ev,
			HookahID:    live.Hookah.ID,
			ObjectID:    live.Hookah.ObjectID,
			ObjectLabel: live.ObjectLabel,
			Status:      domain.HookahStatus(live.Hookah, now),
		}})
	}
	res.Due += len(fired)
	return events, nil
}

func (s *Scheduler) markMissed(ctx context.Context, tx pgx.Tx, now time.Time, res *TickResult) ([]event, error) {
	missed, err := s.cfg.Hookahs.MarkMissed(ctx, tx, now)
	if err != nil {
		return nil, err
	}
	var events []event
	for _, ref := range missed {
		live, err := s.cfg.Hookahs.Get(ctx, tx, ref.HookahID)
		if err != nil {
			return nil, err
		}
		events = append(events, event{live.VenueID, live.Hookah.HallID, realtime.TypeServiceMissed, realtime.ServiceMissedData{
			EventID:  ref.EventID,
			HookahID: live.Hookah.ID,
			ObjectID: live.Hookah.ObjectID,
			Status:   domain.HookahStatus(live.Hookah, now),
		}})
	}
	res.Missed += len(missed)
	return events, nil
}

func (s *Scheduler) expire(ctx context.Context, tx pgx.Tx, now time.Time, res *TickResult) ([]event, error) {
	ids, err := s.cfg.Hookahs.ExpireHookahs(ctx, tx, now)
	if err != nil {
		return nil, err
	}
	var events []event
	for _, id := range ids {
		live, err := s.cfg.Hookahs.Get(ctx, tx, id)
		if err != nil {
			return nil, err
		}
		events = append(events, event{live.VenueID, live.Hookah.HallID, realtime.TypeHookahExpired, realtime.HookahExpiredData{
			HookahID: live.Hookah.ID,
			ObjectID: live.Hookah.ObjectID,
			Status:   domain.HookahStatus(live.Hookah, now),
		}})
	}
	res.Expired += len(ids)
	return events, nil
}

// repeat queues the next push round of every due task left unconfirmed for push_repeat_sec. The rounds
// change nothing a client shows, so nothing is published.
func (s *Scheduler) repeat(ctx context.Context, tx pgx.Tx, now time.Time, res *TickResult) ([]event, error) {
	repeats, err := s.cfg.Hookahs.RepeatPushes(ctx, tx, now)
	if err != nil {
		return nil, err
	}
	for _, rep := range repeats {
		queued, err := s.cfg.Push.EnqueueForEvent(ctx, tx, rep.EventID, rep.VenueID, rep.Attempt, rep.ClaimedBy)
		if err != nil {
			return nil, err
		}
		res.Queued += queued
	}
	res.Repeated += len(repeats)
	return nil, nil
}

// escalate is scheduler query 5 of tech.md §7 v13 (P3): an unclaimed task red longer than
// escalate_after_sec pages every on-shift admin once. Nothing is published over WS: escalated_at is
// bookkeeping the client never sees.
func (s *Scheduler) escalate(ctx context.Context, tx pgx.Tx, now time.Time, res *TickResult) ([]event, error) {
	escalated, err := s.cfg.Hookahs.Escalate(ctx, tx, now)
	if err != nil {
		return nil, err
	}
	for _, ref := range escalated {
		if _, err := s.cfg.Push.EnqueueEscalation(ctx, tx, ref.EventID, ref.VenueID); err != nil {
			return nil, err
		}
	}
	res.Escalated += len(escalated)
	return nil, nil
}

// unclaimStale is scheduler query 6 of tech.md §7 v14 (P4): a claimed task left unconfirmed for
// escalate_after_sec since it turned red, or since a later claim, returns to everyone on shift. service.unclaimed undoes the
// service.claimed the client applied earlier, by event id (tech.md §9 v13).
func (s *Scheduler) unclaimStale(ctx context.Context, tx pgx.Tx, now time.Time, res *TickResult) ([]event, error) {
	unclaimed, err := s.cfg.Hookahs.UnclaimStale(ctx, tx, now)
	if err != nil {
		return nil, err
	}
	var events []event
	for _, ref := range unclaimed {
		live, err := s.cfg.Hookahs.Get(ctx, tx, ref.HookahID)
		if err != nil {
			return nil, err
		}
		events = append(events, event{live.VenueID, live.Hookah.HallID, realtime.TypeServiceUnclaimed, realtime.ServiceUnclaimedData{
			EventID: ref.EventID, HookahID: ref.HookahID,
		}})
	}
	res.Unclaimed += len(unclaimed)
	return events, nil
}

func findEvent(h domain.Hookah, id string) (domain.ServiceEvent, bool) {
	for _, e := range h.Events {
		if e.ID == id {
			return e, true
		}
	}
	return domain.ServiceEvent{}, false
}
