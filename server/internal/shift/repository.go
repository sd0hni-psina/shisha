// Package shift owns staff shifts: starting, ending and force-ending a forgotten one (tech.md §7 v13,
// P2). CLAUDE.md §4 layering: repository (SQL only) → service (scenario, transaction) → handler
// (HTTP only).
package shift

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Repository is SQL and mapping only: no rules, no branching on roles.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

const shiftColumns = `id, staff_id, started_at, ended_at, ended_by`

func scanShift(row interface{ Scan(dest ...any) error }) (domain.Shift, error) {
	var s domain.Shift
	err := row.Scan(&s.ID, &s.StaffID, &s.StartedAt, &s.EndedAt, &s.EndedBy)
	return s, err
}

// Open returns staffID's open shift, if they have one (tech.md §7 v13, P2).
func (r *Repository) Open(ctx context.Context, q store.Querier, staffID string) (domain.Shift, bool, error) {
	s, err := scanShift(q.QueryRow(ctx,
		`select `+shiftColumns+` from shifts where staff_id = $1 and ended_at is null`, staffID))
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Shift{}, false, nil
	}
	if err != nil {
		return domain.Shift{}, false, fmt.Errorf("open shift of %s: %w", staffID, err)
	}
	return s, true, nil
}

// Start opens a shift for staffID, or returns the one already open with opened false (tech.md §7 v13,
// P2): shifts_open_staff_key's partial unique index makes a second start idempotent.
func (r *Repository) Start(ctx context.Context, q store.Querier, venueID, staffID string, now time.Time) (s domain.Shift, opened bool, err error) {
	tag, err := q.Exec(ctx, `
		insert into shifts (venue_id, staff_id, started_at) values ($1, $2, $3)
		on conflict (staff_id) where ended_at is null do nothing`, venueID, staffID, now)
	if err != nil {
		return domain.Shift{}, false, fmt.Errorf("start shift of %s: %w", staffID, err)
	}
	s, found, err := r.Open(ctx, q, staffID)
	if err != nil {
		return domain.Shift{}, false, err
	}
	if !found {
		return domain.Shift{}, false, fmt.Errorf("start shift of %s: %w", staffID, domain.ErrNotFound)
	}
	return s, tag.RowsAffected() == 1, nil
}

// End closes staffID's open shift. endedBy is nil for ending one's own shift, set for an
// administrator force-closing a forgotten one (tech.md §7 v13, P2). No open shift answers the most
// recently closed one with closed false, so a retry of a lost response stays idempotent; a member who never
// opened a shift at all gets not_found.
func (r *Repository) End(ctx context.Context, q store.Querier, staffID string, endedBy *string, now time.Time) (s domain.Shift, closed bool, err error) {
	s, err = scanShift(q.QueryRow(ctx, `
		update shifts set ended_at = $3, ended_by = $2
		where staff_id = $1 and ended_at is null
		returning `+shiftColumns, staffID, endedBy, now))
	if err == nil {
		return s, true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return domain.Shift{}, false, fmt.Errorf("end shift of %s: %w", staffID, err)
	}
	s, err = scanShift(q.QueryRow(ctx,
		`select `+shiftColumns+` from shifts where staff_id = $1 order by started_at desc limit 1`, staffID))
	if err != nil {
		return domain.Shift{}, false, fmt.Errorf("end shift of %s: %w", staffID, store.NotFound(err))
	}
	return s, false, nil
}
