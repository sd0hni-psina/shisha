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
	StatusQueued  = "queued"
	StatusSent    = "sent"
	StatusFailed  = "failed"
	StatusExpired = "expired"
)

// Repository is SQL and mapping only.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

// EnqueueForEvent queues one delivery per live subscription of the venue's staff: not expired,
// session not revoked, staff not blocked (tech.md §7 v3). The unique (event, subscription, attempt)
// makes a second run a no-op, so a repeated tick never sends twice.
func (r *Repository) EnqueueForEvent(ctx context.Context, q store.Querier, eventID, venueID string, attempt int) (int, error) {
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
		on conflict (service_event_id, subscription_id, attempt) do nothing`, eventID, venueID, attempt)
	if err != nil {
		return 0, fmt.Errorf("enqueue pushes for %s: %w", eventID, err)
	}
	return int(tag.RowsAffected()), nil
}

// Delivery is a queued delivery with everything the payload needs.
type Delivery struct {
	ID          string
	Attempt     int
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

// ClaimQueued locks up to limit queued deliveries, oldest first; a parallel worker skips them.
func (r *Repository) ClaimQueued(ctx context.Context, q store.Querier, limit int) ([]Delivery, error) {
	rows, err := q.Query(ctx, `
		select d.id, d.attempt, ps.id, ps.endpoint, ps.p256dh, ps.auth,
		       e.id, e.state, e.kind, e.title, e.due_at,
		       h.id, h.state, h.hall_id, t.id, t.label, t.kind
		from push_deliveries d
		join push_subscriptions ps on ps.id = d.subscription_id
		join service_events e on e.id = d.service_event_id
		join hookahs h on h.id = e.hookah_id
		join tables t on t.id = h.table_id
		where d.status = 'queued'
		order by d.created_at, d.id
		for update of d skip locked
		limit $1`, limit)
	if err != nil {
		return nil, fmt.Errorf("claim queued pushes: %w", err)
	}
	defer rows.Close()
	var out []Delivery
	for rows.Next() {
		var d Delivery
		if err := rows.Scan(&d.ID, &d.Attempt, &d.SubID, &d.Sub.Endpoint, &d.Sub.P256dh, &d.Sub.Auth,
			&d.EventID, &d.EventState, &d.EventKind, &d.EventTitle, &d.DueAt,
			&d.HookahID, &d.HookahState, &d.HallID, &d.ObjectID, &d.ObjectLabel, &d.ObjectKind); err != nil {
			return nil, fmt.Errorf("scan delivery: %w", err)
		}
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("claim queued pushes: %w", err)
	}
	return out, nil
}

// Mark records the outcome of one delivery. httpStatus 0 and errText "" store NULL.
func (r *Repository) Mark(ctx context.Context, q store.Querier, deliveryID, status string, httpStatus int, errText string) error {
	_, err := q.Exec(ctx, `
		update push_deliveries set status = $2, http_status = nullif($3, 0), error = nullif($4, '')
		where id = $1`, deliveryID, status, httpStatus, errText)
	if err != nil {
		return fmt.Errorf("mark delivery %s %s: %w", deliveryID, status, err)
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
