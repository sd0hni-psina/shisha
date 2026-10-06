// Package layout owns halls and the objects on their maps.
package layout

import (
	"context"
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

// Unique indexes a write can hit; the service turns them into validation_failed with "taken".
var (
	errHallNameTaken = errors.New("hall name taken")
	errLabelTaken    = errors.New("object label taken")
)

const (
	hallNameKey   = "halls_venue_id_name_key"
	tableLabelKey = "tables_hall_label_key"
)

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
	return r.hall(ctx, q, venueID, hallID, "")
}

// ShareHall reads the hall and keeps its field size from changing until the transaction ends.
func (r *Repository) ShareHall(ctx context.Context, q store.Querier, venueID, hallID string) (domain.Hall, error) {
	return r.hall(ctx, q, venueID, hallID, " for share")
}

// LockHall reads the hall and locks it against object writes, field changes and new hookahs.
func (r *Repository) LockHall(ctx context.Context, q store.Querier, venueID, hallID string) (domain.Hall, error) {
	return r.hall(ctx, q, venueID, hallID, " for update")
}

func (r *Repository) hall(ctx context.Context, q store.Querier, venueID, hallID, lock string) (domain.Hall, error) {
	h, err := scanHall(q.QueryRow(ctx, `select `+hallColumns+` from halls where id = $1 and venue_id = $2`+lock, hallID, venueID))
	if err != nil {
		return domain.Hall{}, fmt.Errorf("get hall %s: %w", hallID, store.NotFound(err))
	}
	return h, nil
}

// InsertHall creates a hall; a name the venue already uses gives errHallNameTaken.
func (r *Repository) InsertHall(ctx context.Context, q store.Querier, h domain.Hall) (domain.Hall, error) {
	out, err := scanHall(q.QueryRow(ctx, `
		insert into halls (venue_id, name, field_w, field_h, sort_order)
		values ($1, $2, $3, $4, $5)
		returning `+hallColumns, h.VenueID, h.Name, h.FieldW, h.FieldH, h.SortOrder))
	if store.IsUniqueViolation(err, hallNameKey) {
		return domain.Hall{}, fmt.Errorf("insert hall %q: %w", h.Name, errHallNameTaken)
	}
	if err != nil {
		return domain.Hall{}, fmt.Errorf("insert hall %q: %w", h.Name, err)
	}
	return out, nil
}

// UpdateHall writes every editable field of h.
func (r *Repository) UpdateHall(ctx context.Context, q store.Querier, h domain.Hall) (domain.Hall, error) {
	out, err := scanHall(q.QueryRow(ctx, `
		update halls set name = $3, field_w = $4, field_h = $5, sort_order = $6
		where id = $1 and venue_id = $2
		returning `+hallColumns, h.ID, h.VenueID, h.Name, h.FieldW, h.FieldH, h.SortOrder))
	if store.IsUniqueViolation(err, hallNameKey) {
		return domain.Hall{}, fmt.Errorf("update hall %s: %w", h.ID, errHallNameTaken)
	}
	if err != nil {
		return domain.Hall{}, fmt.Errorf("update hall %s: %w", h.ID, store.NotFound(err))
	}
	return out, nil
}

// DeleteHall removes the hall with everything that references its objects. The cascade from halls
// takes objects, hookahs and their events, but not the transfer records of a hookah that left for
// another hall: hookah_transfers restricts deleting its tables, so those records go first.
func (r *Repository) DeleteHall(ctx context.Context, q store.Querier, venueID, hallID string) error {
	if _, err := q.Exec(ctx, `
		delete from hookah_transfers
		where from_table_id in (select id from tables where hall_id = $1)
		   or to_table_id in (select id from tables where hall_id = $1)`, hallID); err != nil {
		return fmt.Errorf("delete transfers of hall %s: %w", hallID, store.NotFound(err))
	}
	tag, err := q.Exec(ctx, `delete from halls where id = $1 and venue_id = $2`, hallID, venueID)
	if err != nil {
		return fmt.Errorf("delete hall %s: %w", hallID, store.NotFound(err))
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("delete hall %s: %w", hallID, domain.ErrNotFound)
	}
	return nil
}

// HallHasLiveHookah reports whether an active or expired hookah stands in the hall.
func (r *Repository) HallHasLiveHookah(ctx context.Context, q store.Querier, hallID string) (bool, error) {
	var live bool
	err := q.QueryRow(ctx, `
		select exists (select 1 from hookahs where hall_id = $1 and state in ('active', 'expired'))`, hallID).Scan(&live)
	if err != nil {
		return false, fmt.Errorf("live hookah in hall %s: %w", hallID, err)
	}
	return live, nil
}

const objectColumns = `t.id, t.hall_id, t.kind, t.label, t.shape, t.x, t.y, t.w, t.h, t.rotation, t.seats`

func scanObject(row interface{ Scan(dest ...any) error }, extra ...any) (domain.HallObject, error) {
	var o domain.HallObject
	dest := append([]any{&o.ID, &o.HallID, &o.Kind, &o.Label, &o.Shape, &o.X, &o.Y, &o.W, &o.H, &o.Rotation, &o.Seats}, extra...)
	err := row.Scan(dest...)
	return o, err
}

// ListObjects returns the live objects of a hall, partitions included, archived ones left out.
func (r *Repository) ListObjects(ctx context.Context, q store.Querier, hallID string) ([]domain.HallObject, error) {
	rows, err := q.Query(ctx, `
		select `+objectColumns+`
		from tables t
		where t.hall_id = $1 and t.archived_at is null
		order by t.kind, t.label, t.x, t.y, t.id`, hallID)
	if err != nil {
		return nil, fmt.Errorf("list objects of %s: %w", hallID, store.NotFound(err))
	}
	return collectObjects(rows, "list objects of "+hallID)
}

func collectObjects(rows pgx.Rows, what string) ([]domain.HallObject, error) {
	defer rows.Close()
	objects := []domain.HallObject{}
	for rows.Next() {
		o, err := scanObject(rows)
		if err != nil {
			return nil, fmt.Errorf("scan object: %w", err)
		}
		objects = append(objects, o)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("%s: %w", what, store.NotFound(err))
	}
	return objects, nil
}

// ObjectHall returns the hall of an object of the venue, archived objects included.
func (r *Repository) ObjectHall(ctx context.Context, q store.Querier, venueID, objectID string) (string, error) {
	var hallID string
	err := q.QueryRow(ctx, `
		select t.hall_id from tables t join halls h on h.id = t.hall_id
		where t.id = $1 and h.venue_id = $2`, objectID, venueID).Scan(&hallID)
	if err != nil {
		return "", fmt.Errorf("hall of object %s: %w", objectID, store.NotFound(err))
	}
	return hallID, nil
}

// LockObject reads an object of the hall and locks its row: a hookah insert, which holds a key share
// lock on the object through the foreign key, waits for the transaction, and so does a parallel edit.
func (r *Repository) LockObject(ctx context.Context, q store.Querier, hallID, objectID string) (o domain.HallObject, archived bool, err error) {
	o, err = scanObject(q.QueryRow(ctx, `
		select `+objectColumns+`, t.archived_at is not null
		from tables t where t.id = $1 and t.hall_id = $2
		for update`, objectID, hallID), &archived)
	if err != nil {
		return domain.HallObject{}, false, fmt.Errorf("lock object %s: %w", objectID, store.NotFound(err))
	}
	return o, archived, nil
}

// LockLiveObjects reads and locks the live objects of the hall with these ids. Missing, archived and
// foreign ids are simply absent from the result.
func (r *Repository) LockLiveObjects(ctx context.Context, q store.Querier, hallID string, ids []string) ([]domain.HallObject, error) {
	rows, err := q.Query(ctx, `
		select `+objectColumns+`
		from tables t
		where t.hall_id = $1 and t.id = any($2::uuid[]) and t.archived_at is null
		order by t.id
		for update`, hallID, ids)
	if err != nil {
		return nil, fmt.Errorf("lock objects of %s: %w", hallID, store.NotFound(err))
	}
	return collectObjects(rows, "lock objects of "+hallID)
}

// InsertObject creates an object; a label another live table or bar seat holds gives errLabelTaken.
func (r *Repository) InsertObject(ctx context.Context, q store.Querier, o domain.HallObject) (domain.HallObject, error) {
	out, err := scanObject(q.QueryRow(ctx, `
		insert into tables as t (hall_id, kind, label, shape, x, y, w, h, rotation, seats)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		returning `+objectColumns, o.HallID, o.Kind, o.Label, o.Shape, o.X, o.Y, o.W, o.H, o.Rotation, o.Seats))
	if store.IsUniqueViolation(err, tableLabelKey) {
		return domain.HallObject{}, fmt.Errorf("insert object %q: %w", o.Label, errLabelTaken)
	}
	if err != nil {
		return domain.HallObject{}, fmt.Errorf("insert object %q: %w", o.Label, err)
	}
	return out, nil
}

// UpdateObject writes every editable field of a live object. The kind never changes.
func (r *Repository) UpdateObject(ctx context.Context, q store.Querier, o domain.HallObject) (domain.HallObject, error) {
	out, err := scanObject(q.QueryRow(ctx, `
		update tables as t set label = $2, shape = $3, x = $4, y = $5, w = $6, h = $7, rotation = $8, seats = $9
		where t.id = $1 and t.archived_at is null
		returning `+objectColumns, o.ID, o.Label, o.Shape, o.X, o.Y, o.W, o.H, o.Rotation, o.Seats))
	if store.IsUniqueViolation(err, tableLabelKey) {
		return domain.HallObject{}, fmt.Errorf("update object %s: %w", o.ID, errLabelTaken)
	}
	if err != nil {
		return domain.HallObject{}, fmt.Errorf("update object %s: %w", o.ID, store.NotFound(err))
	}
	return out, nil
}

// UpdateGeometry moves and turns the objects in one statement.
func (r *Repository) UpdateGeometry(ctx context.Context, q store.Querier, objects []domain.HallObject) error {
	ids := make([]string, len(objects))
	xs, ys, ws, hs, rots := make([]int, len(objects)), make([]int, len(objects)), make([]int, len(objects)), make([]int, len(objects)), make([]int, len(objects))
	for i, o := range objects {
		ids[i], xs[i], ys[i], ws[i], hs[i], rots[i] = o.ID, o.X, o.Y, o.W, o.H, o.Rotation
	}
	tag, err := q.Exec(ctx, `
		update tables t set x = v.x, y = v.y, w = v.w, h = v.h, rotation = v.rotation
		from unnest($1::uuid[], $2::int[], $3::int[], $4::int[], $5::int[], $6::int[]) as v(id, x, y, w, h, rotation)
		where t.id = v.id and t.archived_at is null`, ids, xs, ys, ws, hs, rots)
	if err != nil {
		return fmt.Errorf("update geometry: %w", err)
	}
	if int(tag.RowsAffected()) != len(objects) {
		return fmt.Errorf("update geometry: %d of %d objects: %w", tag.RowsAffected(), len(objects), domain.ErrNotFound)
	}
	return nil
}

// ArchiveObject hides a live object from the map; its label becomes free.
func (r *Repository) ArchiveObject(ctx context.Context, q store.Querier, objectID string, now time.Time) error {
	tag, err := q.Exec(ctx, `update tables set archived_at = $2 where id = $1 and archived_at is null`, objectID, now)
	if err != nil {
		return fmt.Errorf("archive object %s: %w", objectID, store.NotFound(err))
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("archive object %s: %w", objectID, domain.ErrNotFound)
	}
	return nil
}

// ObjectHasLiveHookah reports whether an active or expired hookah stands on the object.
func (r *Repository) ObjectHasLiveHookah(ctx context.Context, q store.Querier, objectID string) (bool, error) {
	var live bool
	err := q.QueryRow(ctx, `
		select exists (select 1 from hookahs where table_id = $1 and state in ('active', 'expired'))`, objectID).Scan(&live)
	if err != nil {
		return false, fmt.Errorf("live hookah on object %s: %w", objectID, err)
	}
	return live, nil
}
