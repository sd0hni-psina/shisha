// Package layout owns halls and the objects on their maps.
package layout

import (
	"context"
	"fmt"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Repository is SQL and mapping only.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

const hallColumns = `id, venue_id, name, field_w, field_h, sort_order`

func scanHall(row interface{ Scan(dest ...any) error }) (domain.Hall, error) {
	var h domain.Hall
	err := row.Scan(&h.ID, &h.VenueID, &h.Name, &h.FieldW, &h.FieldH, &h.SortOrder)
	return h, err
}

// ListHalls returns the venue's halls in display order.
func (r *Repository) ListHalls(ctx context.Context, q store.Querier, venueID string) ([]domain.Hall, error) {
	rows, err := q.Query(ctx, `select `+hallColumns+` from halls where venue_id = $1 order by sort_order, name`, venueID)
	if err != nil {
		return nil, fmt.Errorf("list halls of %s: %w", venueID, store.NotFound(err))
	}
	defer rows.Close()
	halls := []domain.Hall{}
	for rows.Next() {
		h, err := scanHall(rows)
		if err != nil {
			return nil, fmt.Errorf("scan hall: %w", err)
		}
		halls = append(halls, h)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list halls of %s: %w", venueID, store.NotFound(err))
	}
	return halls, nil
}

// GetHall returns one hall of the venue; a hall of another venue is not found.
func (r *Repository) GetHall(ctx context.Context, q store.Querier, venueID, hallID string) (domain.Hall, error) {
	h, err := scanHall(q.QueryRow(ctx, `select `+hallColumns+` from halls where id = $1 and venue_id = $2`, hallID, venueID))
	if err != nil {
		return domain.Hall{}, fmt.Errorf("get hall %s: %w", hallID, store.NotFound(err))
	}
	return h, nil
}

// ListObjects returns the live objects of a hall, partitions included, archived ones left out.
func (r *Repository) ListObjects(ctx context.Context, q store.Querier, hallID string) ([]domain.HallObject, error) {
	rows, err := q.Query(ctx, `
		select id, hall_id, kind, label, shape, x, y, w, h, rotation, seats
		from tables
		where hall_id = $1 and archived_at is null
		order by kind, label, x, y, id`, hallID)
	if err != nil {
		return nil, fmt.Errorf("list objects of %s: %w", hallID, store.NotFound(err))
	}
	defer rows.Close()
	objects := []domain.HallObject{}
	for rows.Next() {
		var o domain.HallObject
		if err := rows.Scan(&o.ID, &o.HallID, &o.Kind, &o.Label, &o.Shape, &o.X, &o.Y, &o.W, &o.H, &o.Rotation, &o.Seats); err != nil {
			return nil, fmt.Errorf("scan object: %w", err)
		}
		objects = append(objects, o)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list objects of %s: %w", hallID, store.NotFound(err))
	}
	return objects, nil
}
