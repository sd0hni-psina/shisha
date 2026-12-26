package push

import (
	"context"
	"fmt"
	"time"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Delivery statuses of tech.md §6 push_deliveries.status.
const (
	StatusQueued  = string(domain.DeliveryQueued)
	StatusSent    = string(domain.DeliverySent)
	StatusFailed  = string(domain.DeliveryFailed)
	StatusExpired = string(domain.DeliveryExpired)
)

// Repository is SQL and mapping only.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

// EnqueueForEvent queues one delivery per subscription the event's routing reaches (tech.md §7 v13,
// replacing v3's unconditional venue broadcast for this step): claimedBy nil reaches every on-shift
// master of the venue, claimedBy set reaches only that staff member, any role, shift or not — taking
// the task is itself the signal. Every branch still requires a live subscription, an unrevoked
// session and an unblocked member. The unique (event, subscription, attempt) makes a second run a
// no-op, so a repeated tick never sends twice.
func (r *Repository) EnqueueForEvent(ctx context.Context, q store.Querier, eventID, venueID string, attempt int, claimedBy *string) (int, error) {
	tag, err := q.Exec(ctx, `
		insert into push_deliveries (service_event_id, subscription_id, attempt, status)
		select $1, ps.id, $3, 'queued'
		from push_subscriptions ps
		join staff_sessions ss on ss.id = ps.session_id
		join staff st on st.id = ss.staff_id
		where st.venue_id = $2
		  and st.blocked_at is null
		  and ss.revoked_at is null
		  and ps.expired_at is null
		  and (
		    ($4::uuid is not null and st.id = $4)
		    or ($4::uuid is null and st.role = 'master' and exists (
		          select 1 from shifts sh where sh.staff_id = st.id and sh.ended_at is null))
		  )
		on conflict (service_event_id, subscription_id, attempt) do nothing`, eventID, venueID, attempt, claimedBy)
	if err != nil {
		return 0, fmt.Errorf("enqueue pushes for %s: %w", eventID, err)
	}
	return int(tag.RowsAffected()), nil
}

// EnqueueEscalation queues the one-time push of tech.md §7 v13 (P3) to every on-shift admin of the
// venue, with the same liveness conditions as EnqueueForEvent. Always attempt 1: an event escalates
// at most once (service_events.escalated_at), so there is never a second round to number.
func (r *Repository) EnqueueEscalation(ctx context.Context, q store.Querier, eventID, venueID string) (int, error) {
	tag, err := q.Exec(ctx, `
		insert into push_deliveries (service_event_id, subscription_id, attempt, status)
		select $1, ps.id, 1, 'queued'
		from push_subscriptions ps
		join staff_sessions ss on ss.id = ps.session_id
		join staff st on st.id = ss.staff_id
		where st.venue_id = $2
		  and st.role = 'admin'
		  and st.blocked_at is null
		  and ss.revoked_at is null
		  and ps.expired_at is null
		  and exists (select 1 from shifts sh where sh.staff_id = st.id and sh.ended_at is null)
		on conflict (service_event_id, subscription_id, attempt) do nothing`, eventID, venueID)
	if err != nil {
		return 0, fmt.Errorf("enqueue escalation for %s: %w", eventID, err)
	}
	return int(tag.RowsAffected()), nil
}

// Delivery is a queued delivery with everything the payload needs.
type Delivery struct {
	ID          string
	Attempt     int
	Retries     int
	Sub         Subscription
	SubID       string
	EventID     string
	EventState  domain.EventState
	EventKind   domain.EventKind
	EventTitle  string
	DueAt       time.Time
	HookahID    string
	HookahState domain.HookahState
	HallID      string
	ObjectID    string
	ObjectLabel string
	ObjectKind  domain.ObjectKind
}

// ClaimQueued leases up to limit queued deliveries whose retry time has come, oldest first, by
// moving their retry_at to now+lease and committing at once (tech.md §7 v12, T12): the row lock
// from `for update skip locked` lasts only this short transaction, not the network call that sends
// the push. A parallel worker, or this same worker's next claim, skips a leased row until it expires
// or Mark/Retry overwrites retry_at with the real outcome.
func (r *Repository) ClaimQueued(ctx context.Context, q store.Querier, now time.Time, limit int, lease time.Duration) ([]Delivery, error) {
	leaseRows, err := q.Query(ctx, `
		with candidates as (
			select id from push_deliveries
			where status = 'queued' and (retry_at is null or retry_at <= $2)
			order by created_at, id
			for update skip locked
			limit $1
		)
		update push_deliveries d set retry_at = $3
		from candidates c
		where d.id = c.id
		returning d.id`, limit, now, now.Add(lease))
	if err != nil {
		return nil, fmt.Errorf("lease queued pushes: %w", err)
	}
	var ids []string
	for leaseRows.Next() {
		var id string
		if err := leaseRows.Scan(&id); err != nil {
			leaseRows.Close()
			return nil, fmt.Errorf("scan leased delivery id: %w", err)
		}
		ids = append(ids, id)
	}
	leaseErr := leaseRows.Err()
	leaseRows.Close()
	if leaseErr != nil {
		return nil, fmt.Errorf("lease queued pushes: %w", leaseErr)
	}
	if len(ids) == 0 {
		return nil, nil
	}

	rows, err := q.Query(ctx, `
		select d.id, d.attempt, d.retries, ps.id, ps.endpoint, ps.p256dh, ps.auth,
		       e.id, e.state, e.kind, e.title, e.due_at,
		       h.id, h.state, h.hall_id, t.id, t.label, t.kind
		from push_deliveries d
		join push_subscriptions ps on ps.id = d.subscription_id
		join service_events e on e.id = d.service_event_id
		join hookahs h on h.id = e.hookah_id
		join tables t on t.id = h.table_id
		where d.id = any($1)`, ids)
	if err != nil {
		return nil, fmt.Errorf("read leased pushes: %w", err)
	}
	defer rows.Close()
	var out []Delivery
	for rows.Next() {
		var d Delivery
		if err := rows.Scan(&d.ID, &d.Attempt, &d.Retries, &d.SubID, &d.Sub.Endpoint, &d.Sub.P256dh, &d.Sub.Auth,
			&d.EventID, &d.EventState, &d.EventKind, &d.EventTitle, &d.DueAt,
			&d.HookahID, &d.HookahState, &d.HallID, &d.ObjectID, &d.ObjectLabel, &d.ObjectKind); err != nil {
			return nil, fmt.Errorf("scan delivery: %w", err)
		}
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read leased pushes: %w", err)
	}
	return out, nil
}

// Mark records the final outcome of one delivery. httpStatus 0 and errText "" store NULL; a sent delivery
// gets sent_at.
func (r *Repository) Mark(ctx context.Context, q store.Querier, deliveryID, status string, httpStatus int, errText string, now time.Time) error {
	_, err := q.Exec(ctx, `
		update push_deliveries
		   set status = $2, http_status = nullif($3, 0), error = nullif($4, ''),
		       sent_at = case when $2 = 'sent' then $5::timestamptz else sent_at end
		where id = $1`, deliveryID, status, httpStatus, errText, now)
	if err != nil {
		return fmt.Errorf("mark delivery %s %s: %w", deliveryID, status, err)
	}
	return nil
}

// Retry keeps a delivery queued until retryAt and counts the retry, with the answer that caused it.
func (r *Repository) Retry(ctx context.Context, q store.Querier, deliveryID string, retryAt time.Time, httpStatus int, errText string) error {
	_, err := q.Exec(ctx, `
		update push_deliveries
		   set retries = retries + 1, retry_at = $2, http_status = nullif($3, 0), error = nullif($4, '')
		where id = $1 and status = 'queued'`, deliveryID, retryAt, httpStatus, errText)
	if err != nil {
		return fmt.Errorf("retry delivery %s: %w", deliveryID, err)
	}
	return nil
}

// ExpireSubscription stops using a subscription the push service no longer knows (404 or 410).
func (r *Repository) ExpireSubscription(ctx context.Context, q store.Querier, subID string, now time.Time) error {
	_, err := q.Exec(ctx, `update push_subscriptions set expired_at = $2 where id = $1 and expired_at is null`, subID, now)
	if err != nil {
		return fmt.Errorf("expire subscription %s: %w", subID, err)
	}
	return nil
}

// UpsertSubscription binds the subscription with this endpoint to sessionID and refreshes its keys
// (tech.md §8 v4). A browser keeps one endpoint per app, so a new login on the same device moves the
// subscription instead of duplicating it, and a subscription expired by a 404 or 410 comes back to life.
func (r *Repository) UpsertSubscription(ctx context.Context, q store.Querier, sessionID string, in domain.PushSubscriptionInput, now time.Time) (string, error) {
	var id string
	err := q.QueryRow(ctx, `
		insert into push_subscriptions (session_id, endpoint, p256dh, auth, standalone, created_at)
		values ($1, $2, $3, $4, $5, $6)
		on conflict (endpoint) do update
		   set session_id = excluded.session_id,
		       p256dh = excluded.p256dh,
		       auth = excluded.auth,
		       standalone = excluded.standalone,
		       expired_at = null
		returning id`, sessionID, in.Endpoint, in.Keys.P256dh, in.Keys.Auth, in.Standalone != nil && *in.Standalone, now).Scan(&id)
	if err != nil {
		return "", fmt.Errorf("upsert subscription of session %s: %w", sessionID, err)
	}
	return id, nil
}

// ExpireOtherSubscriptions keeps one live subscription per session (tech.md §6).
func (r *Repository) ExpireOtherSubscriptions(ctx context.Context, q store.Querier, sessionID, keepID string, now time.Time) error {
	_, err := q.Exec(ctx, `
		update push_subscriptions set expired_at = $3
		where session_id = $1 and id <> $2 and expired_at is null`, sessionID, keepID, now)
	if err != nil {
		return fmt.Errorf("expire other subscriptions of session %s: %w", sessionID, err)
	}
	return nil
}

// ExpireSessionSubscription stops the subscription with this endpoint if sessionID owns it.
func (r *Repository) ExpireSessionSubscription(ctx context.Context, q store.Querier, sessionID, endpoint string, now time.Time) error {
	_, err := q.Exec(ctx, `
		update push_subscriptions set expired_at = $3
		where session_id = $1 and endpoint = $2 and expired_at is null`, sessionID, endpoint, now)
	if err != nil {
		return fmt.Errorf("expire subscription of session %s: %w", sessionID, err)
	}
	return nil
}

// SessionState answers GET /push/subscriptions/current (tech.md §8 v7): whether the session has a live
// subscription, and when the push service last took a push for any subscription of the session.
func (r *Repository) SessionState(ctx context.Context, q store.Querier, sessionID string) (domain.PushState, error) {
	var st domain.PushState
	err := q.QueryRow(ctx, `
		select exists (select 1 from push_subscriptions where session_id = $1 and expired_at is null),
		       (select max(d.sent_at) from push_deliveries d
		          join push_subscriptions ps on ps.id = d.subscription_id
		         where ps.session_id = $1 and d.status = 'sent')`, sessionID).Scan(&st.Subscribed, &st.LastSentAt)
	if err != nil {
		return domain.PushState{}, fmt.Errorf("push state of session %s: %w", sessionID, err)
	}
	return st, nil
}
