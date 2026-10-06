// Package staff owns venue staff: the GET /me vertical is the template every later slice copies
// (CLAUDE.md §4): repository (SQL only) → service (scenario, transaction) → handler (HTTP only).
package staff

import (
	"context"
	"fmt"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Repository is SQL and mapping only: no rules, no branching on roles.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

const staffColumns = `id, venue_id, display_name, role, theme, blocked_at is not null`

func scanStaff(row interface{ Scan(dest ...any) error }) (domain.Staff, error) {
	var s domain.Staff
	err := row.Scan(&s.ID, &s.VenueID, &s.DisplayName, &s.Role, &s.Theme, &s.Blocked)
	return s, err
}

// GetByID returns a staff member of the venue; a member of another venue is not found.
func (r *Repository) GetByID(ctx context.Context, q store.Querier, venueID, staffID string) (domain.Staff, error) {
	s, err := scanStaff(q.QueryRow(ctx,
		`select `+staffColumns+` from staff where id = $1 and venue_id = $2`, staffID, venueID))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("get staff %s: %w", staffID, store.NotFound(err))
	}
	return s, nil
}

// FindByDisplayName lists staff with the given name across venues, for the dev token command.
func (r *Repository) FindByDisplayName(ctx context.Context, q store.Querier, name string) ([]domain.Staff, error) {
	rows, err := q.Query(ctx, `select `+staffColumns+` from staff where display_name = $1 order by created_at, id`, name)
	if err != nil {
		return nil, fmt.Errorf("find staff %q: %w", name, err)
	}
	defer rows.Close()
	var out []domain.Staff
	for rows.Next() {
		s, err := scanStaff(rows)
		if err != nil {
			return nil, fmt.Errorf("scan staff: %w", err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("find staff %q: %w", name, err)
	}
	return out, nil
}

// UpsertSession creates or refreshes the session of one device (unique per staff and device).
func (r *Repository) UpsertSession(ctx context.Context, q store.Querier, staffID, deviceID, userAgent, refreshTokenHash string) (string, error) {
	var id string
	err := q.QueryRow(ctx, `
		insert into staff_sessions (staff_id, device_id, user_agent, refresh_token_hash)
		values ($1, $2, nullif($3, ''), $4)
		on conflict (staff_id, device_id) do update
		   set user_agent = excluded.user_agent,
		       refresh_token_hash = excluded.refresh_token_hash,
		       revoked_at = null,
		       last_seen_at = now()
		returning id`, staffID, deviceID, userAgent, refreshTokenHash).Scan(&id)
	if err != nil {
		return "", fmt.Errorf("upsert session of %s: %w", staffID, store.NotFound(err))
	}
	return id, nil
}
