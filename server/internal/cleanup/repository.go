// Package cleanup runs the daily retention job of tech.md §7 v11 (T30 of docs/audit-v1.md):
// join_attempts, push_deliveries and dead sessions do not grow without a bound. It never touches
// hookahs, service_events or hookah_transfers: the owner's report stands on that history.
package cleanup

import (
	"context"
	"fmt"
	"time"

	"shisha/server/internal/store"
)

// Repository is SQL only. Each delete is idempotent through its own condition: a repeated run at
// the same moment finds nothing left to remove.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

// DeleteOldJoinAttempts removes rows older than 24 hours: the rate limit windows of tech.md §7 v10
// never look back further than an hour.
func (r *Repository) DeleteOldJoinAttempts(ctx context.Context, q store.Querier, now time.Time) (int64, error) {
	tag, err := q.Exec(ctx, `delete from join_attempts where created_at < $1`, now.Add(-24*time.Hour))
	if err != nil {
		return 0, fmt.Errorf("delete old join_attempts: %w", err)
	}
	return tag.RowsAffected(), nil
}

// DeleteOldPushDeliveries removes rows older than 30 days: dedup and audit of a delivery are not
// useful longer than a month, and the profile only reads max(sent_at) of live subscriptions.
func (r *Repository) DeleteOldPushDeliveries(ctx context.Context, q store.Querier, now time.Time) (int64, error) {
	tag, err := q.Exec(ctx, `delete from push_deliveries where created_at < $1`, now.Add(-30*24*time.Hour))
	if err != nil {
		return 0, fmt.Errorf("delete old push_deliveries: %w", err)
	}
	return tag.RowsAffected(), nil
}

// DeleteDeadSessions removes sessions that are revoked, or so old that /auth/refresh would refuse
// their cookie anyway (tech.md §8 v4): such a session cannot be extended and gets no pushes. The
// cascade on push_subscriptions.session_id takes its subscriptions with it.
func (r *Repository) DeleteDeadSessions(ctx context.Context, q store.Querier, now time.Time, refreshTTL time.Duration) (int64, error) {
	tag, err := q.Exec(ctx, `delete from staff_sessions where revoked_at is not null or last_seen_at < $1`, now.Add(-refreshTTL))
	if err != nil {
		return 0, fmt.Errorf("delete dead staff_sessions: %w", err)
	}
	return tag.RowsAffected(), nil
}
