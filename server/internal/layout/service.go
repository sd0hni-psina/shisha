package layout

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/realtime"
	"shisha/server/internal/store"
)

// Service holds the layout scenarios of tech.md §8 v5: halls, objects, the batch after a drag.
type Service struct {
	pool  *pgxpool.Pool
	repo  *Repository
	bus   realtime.Broadcaster
	clock func() time.Time
	// mu runs layout writes one at a time from transaction to publish. Each layout.updated carries the
	// whole list as its transaction saw it, so an event published out of commit order would hand the
	// room a stale map. Layout edits are rare; one lock costs nothing.
	mu sync.Mutex
}

func NewService(pool *pgxpool.Pool, repo *Repository, bus realtime.Broadcaster, clock func() time.Time) *Service {
	return &Service{pool: pool, repo: repo, bus: bus, clock: clock}
}

// Editor is who asks: the venue and role from the guard.
type Editor struct {
	VenueID string
	Role    domain.Role
}

func (e Editor) check(action string) error {
	if !e.Role.EditsLayout() {
		return fmt.Errorf("%s as %s: %w", action, e.Role, domain.ErrForbidden)
	}
	return nil
}

// write runs fn in one transaction. When fn names a hall, the hall and its live objects are read in the
// same transaction and published as layout.updated after the commit.
func (s *Service) write(ctx context.Context, action, venueID string, fn func(tx pgx.Tx) (publishHall string, err error)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var event *realtime.LayoutUpdatedData
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		hallID, err := fn(tx)
		if err != nil || hallID == "" {
			return err
		}
		hall, err := s.repo.GetHall(ctx, tx, venueID, hallID)
		if err != nil {
			return err
		}
		objects, err := s.repo.ListObjects(ctx, tx, hallID)
		if err != nil {
			return err
		}
		event = &realtime.LayoutUpdatedData{HallID: hallID, Hall: hall, Objects: objects}
		return nil
	})
	if err != nil {
		return fmt.Errorf("%s: %w", action, mapTaken(err))
	}
	if event != nil {
		s.bus.Publish(venueID, event.HallID, realtime.TypeLayoutUpdated, *event)
	}
	return nil
}

// mapTaken turns a unique index hit into validation_failed with "taken" on the field the client sent.
func mapTaken(err error) error {
	switch {
	case errors.Is(err, errHallNameTaken):
		return fmt.Errorf("%w: %w", domain.HallNameTaken(), err)
	case errors.Is(err, errLabelTaken):
		return fmt.Errorf("%w: %w", domain.LabelTaken(), err)
	}
	return err
}

// CreateHall is POST /halls. A new hall has no subscribers yet, so nothing is published.
func (s *Service) CreateHall(ctx context.Context, e Editor, in domain.HallInput) (domain.Hall, error) {
	if err := e.check("create hall"); err != nil {
		return domain.Hall{}, err
	}
	h, err := domain.NewHall(e.VenueID, in)
	if err != nil {
		return domain.Hall{}, fmt.Errorf("create hall: %w", err)
	}
	var out domain.Hall
	err = s.write(ctx, "create hall", e.VenueID, func(tx pgx.Tx) (string, error) {
		var err error
		out, err = s.repo.InsertHall(ctx, tx, h)
		return "", err
	})
	return out, err
}

// UpdateHall is PATCH /halls/{id}. The hall row is locked first, so no object can be placed past the
// new edge while the objects are checked.
func (s *Service) UpdateHall(ctx context.Context, e Editor, hallID string, in domain.HallInput) (domain.Hall, error) {
	if err := e.check("update hall"); err != nil {
		return domain.Hall{}, err
	}
	if in.Empty() {
		h, err := s.repo.GetHall(ctx, s.pool, e.VenueID, hallID)
		if err != nil {
			return domain.Hall{}, fmt.Errorf("update hall: %w", err)
		}
		return h, nil
	}
	var out domain.Hall
	err := s.write(ctx, "update hall", e.VenueID, func(tx pgx.Tx) (string, error) {
		current, err := s.repo.LockHall(ctx, tx, e.VenueID, hallID)
		if err != nil {
			return "", err
		}
		next, err := domain.PatchHall(current, in)
		if err != nil {
			return "", err
		}
		objects, err := s.repo.ListObjects(ctx, tx, hallID)
		if err != nil {
			return "", err
		}
		if err := domain.CheckFieldHolds(next, objects); err != nil {
			return "", err
		}
		out, err = s.repo.UpdateHall(ctx, tx, next)
		return hallID, err
	})
	return out, err
}

// DeleteHall is DELETE /halls/{id}: refused while a hookah lives in the hall, otherwise the hall goes
// with its objects and their history. Subscribers learn it from not_found on their next subscribe.
func (s *Service) DeleteHall(ctx context.Context, e Editor, hallID string) error {
	if err := e.check("delete hall"); err != nil {
		return err
	}
	return s.write(ctx, "delete hall", e.VenueID, func(tx pgx.Tx) (string, error) {
		// The lock comes before the check: a hookah insert holds a key share lock on the hall through
		// its foreign key, so after this line every started hookah is visible.
		if _, err := s.repo.LockHall(ctx, tx, e.VenueID, hallID); err != nil {
			return "", err
		}
		live, err := s.repo.HallHasLiveHookah(ctx, tx, hallID)
		if err != nil {
			return "", err
		}
		if live {
			return "", fmt.Errorf("hall %s has a live hookah: %w", hallID, domain.ErrTableBusy)
		}
		return "", s.repo.DeleteHall(ctx, tx, e.VenueID, hallID)
	})
}

// CreateObject is POST /halls/{id}/objects.
func (s *Service) CreateObject(ctx context.Context, e Editor, hallID string, in domain.ObjectInput) (domain.HallObject, error) {
	if err := e.check("create object"); err != nil {
		return domain.HallObject{}, err
	}
	var out domain.HallObject
	err := s.write(ctx, "create object", e.VenueID, func(tx pgx.Tx) (string, error) {
		hall, err := s.repo.ShareHall(ctx, tx, e.VenueID, hallID)
		if err != nil {
			return "", err
		}
		o, err := domain.NewObject(hall, in)
		if err != nil {
			return "", err
		}
		out, err = s.repo.InsertObject(ctx, tx, o)
		return hallID, err
	})
	return out, err
}

// UpdateObject is PATCH /objects/{id}. An empty patch answers the object as it is, with no event.
func (s *Service) UpdateObject(ctx context.Context, e Editor, objectID string, p domain.ObjectPatch) (domain.HallObject, error) {
	if err := e.check("update object"); err != nil {
		return domain.HallObject{}, err
	}
	var out domain.HallObject
	err := s.write(ctx, "update object", e.VenueID, func(tx pgx.Tx) (string, error) {
		hallID, err := s.repo.ObjectHall(ctx, tx, e.VenueID, objectID)
		if err != nil {
			return "", err
		}
		hall, err := s.repo.ShareHall(ctx, tx, e.VenueID, hallID)
		if err != nil {
			return "", err
		}
		current, archived, err := s.repo.LockObject(ctx, tx, hallID, objectID)
		if err != nil {
			return "", err
		}
		if archived {
			return "", fmt.Errorf("object %s is archived: %w", objectID, domain.ErrNotFound)
		}
		if p.Empty() {
			out = current
			return "", nil
		}
		next, err := domain.PatchObject(current, hall, p)
		if err != nil {
			return "", err
		}
		out, err = s.repo.UpdateObject(ctx, tx, next)
		return hallID, err
	})
	return out, err
}

// ArchiveObject is DELETE /objects/{id}. Repeating it on an archived object succeeds quietly, so a client
// may retry a request whose answer it lost.
func (s *Service) ArchiveObject(ctx context.Context, e Editor, objectID string) error {
	if err := e.check("archive object"); err != nil {
		return err
	}
	return s.write(ctx, "archive object", e.VenueID, func(tx pgx.Tx) (string, error) {
		hallID, err := s.repo.ObjectHall(ctx, tx, e.VenueID, objectID)
		if err != nil {
			return "", err
		}
		_, archived, err := s.repo.LockObject(ctx, tx, hallID, objectID)
		if err != nil || archived {
			return "", err
		}
		live, err := s.repo.ObjectHasLiveHookah(ctx, tx, objectID)
		if err != nil {
			return "", err
		}
		if live {
			return "", fmt.Errorf("object %s has a live hookah: %w", objectID, domain.ErrTableBusy)
		}
		return hallID, s.repo.ArchiveObject(ctx, tx, objectID, s.clock())
	})
}

// PlaceObjects is PUT /halls/{id}/layout: the whole batch commits or none of it, with one event.
func (s *Service) PlaceObjects(ctx context.Context, e Editor, hallID string, in domain.LayoutInput) ([]domain.HallObject, error) {
	if err := e.check("place objects"); err != nil {
		return nil, err
	}
	if err := domain.CheckLayout(in); err != nil {
		return nil, fmt.Errorf("place objects: %w", err)
	}
	out := []domain.HallObject{}
	err := s.write(ctx, "place objects", e.VenueID, func(tx pgx.Tx) (string, error) {
		hall, err := s.repo.ShareHall(ctx, tx, e.VenueID, hallID)
		if err != nil {
			return "", err
		}
		if len(in.Objects) == 0 {
			return "", nil
		}
		ids := make([]string, len(in.Objects))
		for i, g := range in.Objects {
			ids[i] = g.ID
		}
		locked, err := s.repo.LockLiveObjects(ctx, tx, hallID, ids)
		if err != nil {
			return "", err
		}
		byID := make(map[string]domain.HallObject, len(locked))
		for _, o := range locked {
			byID[o.ID] = o
		}
		current := make([]domain.HallObject, len(ids))
		for i, id := range ids {
			o, ok := byID[id]
			if !ok {
				return "", fmt.Errorf("object %s is not a live object of hall %s: %w", id, hallID, domain.ErrNotFound)
			}
			current[i] = o
		}
		placed, err := domain.ApplyLayout(hall, current, in)
		if err != nil {
			return "", err
		}
		if err := s.repo.UpdateGeometry(ctx, tx, placed); err != nil {
			return "", err
		}
		out = placed
		return hallID, nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}
