// Package hookah owns hookahs and their service events: start, transfer, finish and the hall snapshot.
package hookah

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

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
	       h.started_by, s.display_name, h.started_offset_sec, h.plan_snapshot, h.venue_id, t.label, t.kind
	from hookahs h
	join staff s on s.id = h.started_by
	join tables t on t.id = h.table_id`

func scanLive(row interface{ Scan(dest ...any) error }) (Live, error) {
	var l Live
	var plan []byte
	h := &l.Hookah
	if err := row.Scan(&h.ID, &h.ObjectID, &h.HallID, &h.State, &h.StartedAt, &h.ExpiresAt, &h.FinishedAt,
		&h.StartedBy, &h.StartedByName, &h.StartedOffsetSec, &plan, &l.VenueID, &l.ObjectLabel, &l.ObjectKind); err != nil {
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

// Lock returns a hookah of the venue with its events and locks its row until the transaction ends, so
// a transfer and a finish of one hookah run one after the other.
func (r *Repository) Lock(ctx context.Context, q store.Querier, venueID, hookahID string) (Live, error) {
	l, err := scanLive(q.QueryRow(ctx, liveSelect+` where h.id = $1 and h.venue_id = $2 for update of h`, hookahID, venueID))
	if err != nil {
		return Live{}, fmt.Errorf("lock hookah %s: %w", hookahID, store.NotFound(err))
	}
	list := []Live{l}
	if err := r.attachEvents(ctx, q, list); err != nil {
		return Live{}, err
	}
	return list[0], nil
}

// Share returns a hookah of the venue with its events and holds a share lock on its row until the
// transaction ends: a transfer or a finish, which lock it for update, waits for a claim or a confirmation
// of its tasks, and those wait for them (tech.md §7 v7).
func (r *Repository) Share(ctx context.Context, q store.Querier, venueID, hookahID string) (Live, error) {
	l, err := scanLive(q.QueryRow(ctx, liveSelect+` where h.id = $1 and h.venue_id = $2 for share of h`, hookahID, venueID))
	if err != nil {
		return Live{}, fmt.Errorf("share hookah %s: %w", hookahID, store.NotFound(err))
	}
	list := []Live{l}
	if err := r.attachEvents(ctx, q, list); err != nil {
		return Live{}, err
	}
	return list[0], nil
}

// HookahOfEvent returns the hookah of a service event of the venue. An event of another venue, an unknown
// id and a malformed one are not found.
func (r *Repository) HookahOfEvent(ctx context.Context, q store.Querier, venueID, eventID string) (string, error) {
	var id string
	err := q.QueryRow(ctx, `
		select e.hookah_id from service_events e join hookahs h on h.id = e.hookah_id
		where e.id = $1 and h.venue_id = $2`, eventID, venueID).Scan(&id)
	if err != nil {
		return "", fmt.Errorf("event %s: %w", eventID, store.NotFound(err))
	}
	return id, nil
}

// Claim gives a pending or due event to its first taker. The condition settles a race: taken is false when
// somebody took the event or it left pending and due meanwhile.
func (r *Repository) Claim(ctx context.Context, q store.Querier, eventID, staffID string, now time.Time) (taken bool, err error) {
	tag, err := q.Exec(ctx, `
		update service_events set claimed_by = $2, claimed_at = $3
		where id = $1 and claimed_by is null and state in ('pending', 'due')`, eventID, staffID, now)
	if err != nil {
		return false, fmt.Errorf("claim event %s: %w", eventID, err)
	}
	return tag.RowsAffected() == 1, nil
}

// Confirm marks an event done. An on-time confirmation needs the event due and unconfirmed, an early one
// needs it pending (tech.md §7 v7): confirmed is false for the loser of a race, which never overwrites the
// winner's confirmed_by.
func (r *Repository) Confirm(ctx context.Context, q store.Querier, eventID, staffID string, early bool, now time.Time) (confirmed bool, err error) {
	sql := `
		update service_events set state = 'confirmed', confirmed_by = $2, confirmed_at = $3, confirmed_early = false
		where id = $1 and state = 'due' and confirmed_at is null`
	if early {
		sql = `
		update service_events set state = 'confirmed', confirmed_by = $2, confirmed_at = $3, confirmed_early = true
		where id = $1 and state = 'pending'`
	}
	tag, err := q.Exec(ctx, sql, eventID, staffID, now)
	if err != nil {
		return false, fmt.Errorf("confirm event %s: %w", eventID, err)
	}
	return tag.RowsAffected() == 1, nil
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
		update service_events set state = 'due', fired_at = $1, push_attempts = 1, last_push_at = $1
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

// Repeat is one push round of a due event: Attempt numbers the deliveries it queues. ClaimedBy routes
// it exactly as push.Repository.EnqueueForEvent does (tech.md §7 v13): nil reaches on-shift masters,
// set reaches only that staff member.
type Repeat struct {
	EventID   string
	HookahID  string
	VenueID   string
	Attempt   int
	ClaimedBy *string
}

// RepeatPushes is scheduler query 4 of tech.md §7 v7: a due event whose last push round is
// push_repeat_sec old gets the next one, up to push_max_attempts, both from the hookah's own snapshot.
// An expired hookah repeats only its expire event. last_push_at moves with the round, so a second run of
// the same tick finds nothing.
//
// The CTE is materialized so the plan always starts from live hookahs, however many finished ones
// have piled up: a finished hookah's events stay due forever for history (tech.md §7), and walking
// every one of them to filter them back out is what tech.md §7 v11 (T24 of docs/audit-v1.md) fixes.
func (r *Repository) RepeatPushes(ctx context.Context, q store.Querier, now time.Time) ([]Repeat, error) {
	rows, err := q.Query(ctx, `
		with live as materialized (
		  select id, venue_id, state, plan_snapshot from hookahs where state in ('active', 'expired')
		)
		update service_events e set push_attempts = e.push_attempts + 1, last_push_at = $1
		from live h
		where h.id = e.hookah_id
		  and e.state = 'due'
		  and (h.state = 'active' or (h.state = 'expired' and e.kind = 'expire'))
		  and e.push_attempts < (h.plan_snapshot->>'push_max_attempts')::int
		  and e.last_push_at + make_interval(secs => (h.plan_snapshot->>'push_repeat_sec')::int) <= $1
		returning e.id, e.hookah_id, h.venue_id, e.push_attempts, e.claimed_by`, now)
	if err != nil {
		return nil, fmt.Errorf("repeat pushes: %w", err)
	}
	defer rows.Close()
	var out []Repeat
	for rows.Next() {
		var rep Repeat
		if err := rows.Scan(&rep.EventID, &rep.HookahID, &rep.VenueID, &rep.Attempt, &rep.ClaimedBy); err != nil {
			return nil, fmt.Errorf("repeat pushes: scan: %w", err)
		}
		out = append(out, rep)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repeat pushes: %w", err)
	}
	return out, nil
}

// MarkMissed is scheduler query 2: due events left unconfirmed past missed_after_sec of the hookah's
// own plan_snapshot become missed. Events of a finished hookah stay due for history (tech.md §7 v3),
// and the materialized CTE keeps that history from growing the scan (tech.md §7 v11, same reason as
// RepeatPushes above).
func (r *Repository) MarkMissed(ctx context.Context, q store.Querier, now time.Time) ([]EventRef, error) {
	return refs(ctx, q, "mark missed events", `
		with live as materialized (
		  select id, plan_snapshot from hookahs where state in ('active', 'expired')
		)
		update service_events e set state = 'missed'
		from live h
		where h.id = e.hookah_id
		  and e.state = 'due'
		  and e.due_at + make_interval(secs => (h.plan_snapshot->>'missed_after_sec')::int) <= $1
		returning e.id, e.hookah_id`, now)
}

// Escalate and UnclaimStale both count escalate_after_sec from redAt, the moment a task turns red
// (tech.md §7 v13, P3/P4).
const (
	redAt         = `e.due_at + make_interval(secs => (h.plan_snapshot->>'grace_sec')::int)`
	escalateAfter = `make_interval(secs => (h.plan_snapshot->>'escalate_after_sec')::int)`
)

// EscalationRef is one event the fifth tick step paged an on-shift admin about.
type EscalationRef struct {
	EventID  string
	HookahID string
	VenueID  string
}

// Escalate is scheduler query 5 of tech.md §7 v13 (P3): an unclaimed due event red longer than
// escalate_after_sec gets escalated_at once, which the scheduler uses to page the venue's on-shift
// admins. escalated_at is null makes the step idempotent, like every other scheduler query.
func (r *Repository) Escalate(ctx context.Context, q store.Querier, now time.Time) ([]EscalationRef, error) {
	rows, err := q.Query(ctx, `
		with live as materialized (
		  select id, venue_id, plan_snapshot from hookahs where state in ('active', 'expired')
		)
		update service_events e set escalated_at = $1
		from live h
		where h.id = e.hookah_id
		  and e.state = 'due'
		  and e.claimed_by is null
		  and e.escalated_at is null
		  and `+redAt+` + `+escalateAfter+` <= $1
		returning e.id, e.hookah_id, h.venue_id`, now)
	if err != nil {
		return nil, fmt.Errorf("escalate events: %w", err)
	}
	defer rows.Close()
	var out []EscalationRef
	for rows.Next() {
		var ref EscalationRef
		if err := rows.Scan(&ref.EventID, &ref.HookahID, &ref.VenueID); err != nil {
			return nil, fmt.Errorf("escalate events: scan: %w", err)
		}
		out = append(out, ref)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("escalate events: %w", err)
	}
	return out, nil
}

// UnclaimStale is scheduler query 6 of tech.md §7 v14 (P4): a claimed due event left unconfirmed for
// escalate_after_sec since it turned red loses its claim, so the task returns to every on-shift master
// instead of waiting on whoever took it. A claim made later than that counts from the claim itself, or
// the answer to an escalation would be dropped by the very next tick. The condition on claimed_by is not null makes a repeat tick
// a no-op once the claim is already gone.
func (r *Repository) UnclaimStale(ctx context.Context, q store.Querier, now time.Time) ([]EventRef, error) {
	return refs(ctx, q, "unclaim stale events", `
		with live as materialized (
		  select id, plan_snapshot from hookahs where state in ('active', 'expired')
		)
		update service_events e set claimed_by = null, claimed_at = null
		from live h
		where h.id = e.hookah_id
		  and e.state = 'due'
		  and e.claimed_by is not null
		  and greatest(`+redAt+`, e.claimed_at) + `+escalateAfter+` <= $1
		returning e.id, e.hookah_id`, now)
}

// UnclaimAllOf drops staffID's claim on every open task (tech.md §7 v13, P2): a shift ending, their
// own or an administrator's force-close, returns those tasks to everyone else on shift the same way
// UnclaimStale does. pending is included, not just due: an early claim before due_at should not
// outlive the shift that claimed it either.
func (r *Repository) UnclaimAllOf(ctx context.Context, q store.Querier, staffID string) ([]EventRef, error) {
	return refs(ctx, q, "unclaim all of "+staffID, `
		update service_events set claimed_by = null, claimed_at = null
		where claimed_by = $1 and state in ('pending', 'due')
		returning id, hookah_id`, staffID)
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

// activeTableKey is the partial unique index that keeps one live hookah per object (tech.md §6).
const activeTableKey = "hookahs_active_table_key"

// FindByKey returns the venue's hookah started with this Idempotency-Key, if there is one.
func (r *Repository) FindByKey(ctx context.Context, q store.Querier, venueID, key string) (id string, found bool, err error) {
	err = q.QueryRow(ctx, `select id from hookahs where venue_id = $1 and idempotency_key = $2`, venueID, key).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("find hookah by key: %w", err)
	}
	return id, true, nil
}

// ShareTarget reads an object of the venue, archived ones included, and holds a share lock on it until
// the transaction ends: an archive, which locks the row for update first, waits and then sees the hookah
// (tech.md §8 v5). An object of another venue is not found.
func (r *Repository) ShareTarget(ctx context.Context, q store.Querier, venueID, objectID string) (domain.Target, error) {
	var t domain.Target
	err := q.QueryRow(ctx, `
		select t.id, t.hall_id, t.kind, t.archived_at is not null
		from tables t join halls h on h.id = t.hall_id
		where t.id = $1 and h.venue_id = $2
		for share of t`, objectID, venueID).Scan(&t.ID, &t.HallID, &t.Kind, &t.Archived)
	if err != nil {
		return domain.Target{}, fmt.Errorf("object %s: %w", objectID, store.NotFound(err))
	}
	return t, nil
}

// NewHookah is the row a start inserts.
type NewHookah struct {
	VenueID   string
	HallID    string
	ObjectID  string
	StartedBy string
	Key       string
	Plan      domain.Plan
	Schedule  domain.HookahSchedule
}

// Insert adds an active hookah. inserted is false when another transaction already holds the key: the
// insert waits for it and leaves its row alone. A live hookah on the object gives an OccupiedError.
func (r *Repository) Insert(ctx context.Context, q store.Querier, h NewHookah) (id string, inserted bool, err error) {
	plan, err := json.Marshal(h.Plan)
	if err != nil {
		return "", false, fmt.Errorf("encode plan snapshot: %w", err)
	}
	err = q.QueryRow(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, plan_snapshot,
		                     started_by, idempotency_key, started_offset_sec, created_at, updated_at)
		values ($1, $2, $3, 'active', $4, $5, $6, $7, $8, $9, $4, $4)
		on conflict (venue_id, idempotency_key) where idempotency_key is not null do nothing
		returning id`,
		h.VenueID, h.HallID, h.ObjectID, h.Schedule.StartedAt, h.Schedule.ExpiresAt, plan, h.StartedBy, h.Key,
		h.Schedule.StartedOffsetSec).Scan(&id)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return "", false, nil
	case store.IsUniqueViolation(err, activeTableKey):
		return "", false, fmt.Errorf("insert hookah: %w", &domain.OccupiedError{TableID: h.ObjectID})
	case err != nil:
		return "", false, fmt.Errorf("insert hookah: %w", err)
	}
	return id, true, nil
}

// InsertEvents writes the materialized plan of a new hookah, every event pending.
func (r *Repository) InsertEvents(ctx context.Context, q store.Querier, hookahID string, events []domain.PlannedEvent) error {
	seqs := make([]int, len(events))
	kinds := make([]string, len(events))
	titles := make([]string, len(events))
	dues := make([]time.Time, len(events))
	for i, e := range events {
		seqs[i], kinds[i], titles[i], dues[i] = e.Seq, string(e.Kind), e.Title, e.DueAt
	}
	_, err := q.Exec(ctx, `
		insert into service_events (hookah_id, seq, kind, title, due_at, state)
		select $1, v.seq, v.kind, v.title, v.due_at, 'pending'
		from unnest($2::int[], $3::text[], $4::text[], $5::timestamptz[]) as v(seq, kind, title, due_at)`,
		hookahID, seqs, kinds, titles, dues)
	if err != nil {
		return fmt.Errorf("insert events of %s: %w", hookahID, err)
	}
	return nil
}

// Move puts a hookah on another object, possibly in another hall. Times and events stay as they are.
// A live hookah on the target gives an OccupiedError.
func (r *Repository) Move(ctx context.Context, q store.Querier, hookahID string, to domain.Target, now time.Time) error {
	_, err := q.Exec(ctx, `update hookahs set table_id = $2, hall_id = $3, updated_at = $4 where id = $1`,
		hookahID, to.ID, to.HallID, now)
	if store.IsUniqueViolation(err, activeTableKey) {
		return fmt.Errorf("move hookah %s: %w", hookahID, &domain.OccupiedError{TableID: to.ID})
	}
	if err != nil {
		return fmt.Errorf("move hookah %s: %w", hookahID, err)
	}
	return nil
}

// InsertTransfer records who moved a hookah from where to where.
func (r *Repository) InsertTransfer(ctx context.Context, q store.Querier, hookahID, fromObject, toObject, movedBy string, now time.Time) error {
	_, err := q.Exec(ctx, `
		insert into hookah_transfers (hookah_id, from_table_id, to_table_id, moved_by, moved_at)
		values ($1, $2, $3, $4, $5)`, hookahID, fromObject, toObject, movedBy, now)
	if err != nil {
		return fmt.Errorf("record transfer of %s: %w", hookahID, err)
	}
	return nil
}

// Finish ends a live hookah. finished is false when it was already finished: the state in the WHERE
// clause settles two parallel finishes.
func (r *Repository) Finish(ctx context.Context, q store.Querier, hookahID string, reason domain.FinishReason, by string, now time.Time) (finished bool, err error) {
	tag, err := q.Exec(ctx, `
		update hookahs set state = 'finished', finished_at = $3, finish_reason = $2, finished_by = $4, updated_at = $3
		where id = $1 and state in ('active', 'expired')`, hookahID, reason, now, by)
	if err != nil {
		return false, fmt.Errorf("finish hookah %s: %w", hookahID, err)
	}
	return tag.RowsAffected() == 1, nil
}

// CancelPending cancels the future of a finished hookah. Due events stay for history (tech.md §7).
func (r *Repository) CancelPending(ctx context.Context, q store.Querier, hookahID string) error {
	if _, err := q.Exec(ctx, `update service_events set state = 'cancelled' where hookah_id = $1 and state = 'pending'`, hookahID); err != nil {
		return fmt.Errorf("cancel events of %s: %w", hookahID, err)
	}
	return nil
}
