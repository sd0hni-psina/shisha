// Package hookah owns hookahs and their service events: the hall snapshot now, the lifecycle in slice 3.
package hookah

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Repository is SQL and mapping only.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

// Live is a live hookah with its events, the plan it runs on and where it stands.
type Live struct {
	Hookah      domain.Hookah
	Plan        domain.Plan
	VenueID     string
	ObjectLabel string
	ObjectKind  domain.ObjectKind
}

// EventRef points at one service event and its hookah.
type EventRef struct {
	EventID  string
	HookahID string
}

const liveSelect = `
	select h.id, h.table_id, h.hall_id, h.state, h.started_at, h.expires_at, h.finished_at,
	       h.started_by, s.display_name, h.plan_snapshot, h.venue_id, t.label, t.kind
	from hookahs h
	join staff s on s.id = h.started_by
	join tables t on t.id = h.table_id`

func scanLive(row interface{ Scan(dest ...any) error }) (Live, error) {
	var l Live
	var plan []byte
	h := &l.Hookah
	if err := row.Scan(&h.ID, &h.ObjectID, &h.HallID, &h.State, &h.StartedAt, &h.ExpiresAt, &h.FinishedAt,
		&h.StartedBy, &h.StartedByName, &plan, &l.VenueID, &l.ObjectLabel, &l.ObjectKind); err != nil {
		return Live{}, err
	}
	if err := json.Unmarshal(plan, &l.Plan); err != nil {
		return Live{}, fmt.Errorf("decode plan snapshot of %s: %w", h.ID, err)
	}
	l.Hookah = l.Hookah.WithPlan(l.Plan)
	return l, nil
}

// ListLive returns the active and expired hookahs of a hall with every event, oldest first.
func (r *Repository) ListLive(ctx context.Context, q store.Querier, hallID string) ([]Live, error) {
	rows, err := q.Query(ctx, liveSelect+` where h.hall_id = $1 and h.state in ('active', 'expired') order by h.started_at, h.id`, hallID)
	if err != nil {
		return nil, fmt.Errorf("list live hookahs of %s: %w", hallID, store.NotFound(err))
	}
	var live []Live
	for rows.Next() {
		l, err := scanLive(rows)
		if err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan hookah: %w", err)
		}
		live = append(live, l)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list live hookahs of %s: %w", hallID, store.NotFound(err))
	}
	if err := r.attachEvents(ctx, q, live); err != nil {
		return nil, err
	}
	return live, nil
}

// Get returns one hookah with its events, whatever its state.
func (r *Repository) Get(ctx context.Context, q store.Querier, hookahID string) (Live, error) {
	l, err := scanLive(q.QueryRow(ctx, liveSelect+` where h.id = $1`, hookahID))
	if err != nil {
		return Live{}, fmt.Errorf("get hookah %s: %w", hookahID, store.NotFound(err))
	}
	list := []Live{l}
	if err := r.attachEvents(ctx, q, list); err != nil {
		return Live{}, err
	}
	return list[0], nil
}

func (r *Repository) attachEvents(ctx context.Context, q store.Querier, live []Live) error {
	if len(live) == 0 {
		return nil
	}
	ids := make([]string, len(live))
	byID := make(map[string]*Live, len(live))
	for i := range live {
		ids[i] = live[i].Hookah.ID
		live[i].Hookah.Events = []domain.ServiceEvent{}
		byID[live[i].Hookah.ID] = &live[i]
	}
	rows, err := q.Query(ctx, `
		select e.id, e.hookah_id, e.seq, e.kind, e.title, e.due_at, e.state,
		       e.claimed_by, cs.display_name, e.claimed_at,
		       e.confirmed_by, fs.display_name, e.confirmed_at, e.confirmed_early
		from service_events e
		left join staff cs on cs.id = e.claimed_by
		left join staff fs on fs.id = e.confirmed_by
		where e.hookah_id = any($1::uuid[])
		order by e.hookah_id, e.seq`, ids)
	if err != nil {
		return fmt.Errorf("list events: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var e domain.ServiceEvent
		if err := rows.Scan(&e.ID, &e.HookahID, &e.Seq, &e.Kind, &e.Title, &e.DueAt, &e.State,
			&e.ClaimedBy, &e.ClaimedByName, &e.ClaimedAt,
			&e.ConfirmedBy, &e.ConfirmedByName, &e.ConfirmedAt, &e.ConfirmedEarly); err != nil {
			return fmt.Errorf("scan event: %w", err)
		}
		if l, ok := byID[e.HookahID]; ok {
			l.Hookah.Events = append(l.Hookah.Events, e)
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("list events: %w", err)
	}
	return nil
}

// FireDue is scheduler query 1 of tech.md §7: pending events whose deadline passed become due.
// The tick time replaces now() so tests control the clock (v3 note). Rows locked by a parallel tick
// are skipped, and the state change itself keeps a second run from firing them again.
func (r *Repository) FireDue(ctx context.Context, q store.Querier, now time.Time, limit int) ([]EventRef, error) {
	return refs(ctx, q, "fire due events", `
		update service_events set state = 'due', fired_at = $1
		where id in (
		  select e.id from service_events e
		  join hookahs h on h.id = e.hookah_id
		  where e.state = 'pending' and e.due_at <= $1 and h.state != 'finished'
		  order by e.due_at
		  for update of e skip locked
		  limit $2
		)
		returning id, hookah_id`, now, limit)
}

// MarkMissed is scheduler query 2: due events left unconfirmed past missed_after_sec of the hookah's
// own plan_snapshot become missed. Events of a finished hookah stay due for history (tech.md §7 v3).
func (r *Repository) MarkMissed(ctx context.Context, q store.Querier, now time.Time) ([]EventRef, error) {
	return refs(ctx, q, "mark missed events", `
		update service_events e set state = 'missed'
		from hookahs h
		where h.id = e.hookah_id
		  and e.state = 'due'
		  and h.state != 'finished'
		  and e.due_at + make_interval(secs => (h.plan_snapshot->>'missed_after_sec')::int) <= $1
		returning e.id, e.hookah_id`, now)
}

// ExpireHookahs is scheduler query 3: active hookahs past expires_at become expired.
func (r *Repository) ExpireHookahs(ctx context.Context, q store.Querier, now time.Time) ([]string, error) {
	rows, err := q.Query(ctx, `
		update hookahs set state = 'expired', updated_at = $1
		where state = 'active' and expires_at <= $1
		returning id`, now)
	if err != nil {
		return nil, fmt.Errorf("expire hookahs: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scan expired hookah: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("expire hookahs: %w", err)
	}
	return ids, nil
}

func refs(ctx context.Context, q store.Querier, op, sql string, args ...any) ([]EventRef, error) {
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", op, err)
	}
	defer rows.Close()
	var out []EventRef
	for rows.Next() {
		var ref EventRef
		if err := rows.Scan(&ref.EventID, &ref.HookahID); err != nil {
			return nil, fmt.Errorf("%s: scan: %w", op, err)
		}
		out = append(out, ref)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("%s: %w", op, err)
	}
	return out, nil
}
