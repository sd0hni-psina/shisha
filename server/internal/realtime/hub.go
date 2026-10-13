package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"sort"
	"sync"
	"time"

	"shisha/server/internal/domain"
)

// Broadcaster is the seam services publish through. The in-process Hub implements it now;
// horizontal scaling later puts Postgres LISTEN/NOTIFY behind the same interface (tech.md §4).
type Broadcaster interface {
	Publish(venueID, hallID, eventType string, data any)
}

// Snapshotter builds the hall state a subscriber starts from. It returns domain.ErrNotFound for a
// hall outside the venue.
type Snapshotter interface {
	HallState(ctx context.Context, venueID, hallID string, now time.Time) (domain.HallState, error)
}

type room struct {
	venueID string
	seq     int64
	members map[*Client]struct{}
}

// Hub keeps rooms per hall. Each room has its own seq (tech.md §9 v3): an event of hall B never
// looks like a gap to a client of hall A.
type Hub struct {
	mu    sync.Mutex
	rooms map[string]*room
	// clients holds every open connection, subscribed or not, with the function that cuts it off for a
	// block (tech.md §9 v8).
	clients map[*Client]func()
	clock   func() time.Time
	logger  *slog.Logger
}

var _ Broadcaster = (*Hub)(nil)

func NewHub(clock func() time.Time, logger *slog.Logger) *Hub {
	return &Hub{rooms: map[string]*room{}, clients: map[*Client]func(){}, clock: clock, logger: logger}
}

// Attach registers an open connection before it subscribes; kick closes it with 4403. Leave forgets it.
func (h *Hub) Attach(c *Client, kick func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clients[c] = kick
}

// DisconnectStaff cuts off every connection of a member of the venue, the blocked one of PATCH /staff
// (tech.md §9 v8). The close handshake waits for the peer, so each kick runs on its own goroutine.
func (h *Hub) DisconnectStaff(venueID, staffID string) {
	h.mu.Lock()
	var kicks []func()
	for c, kick := range h.clients {
		if c.VenueID == venueID && c.StaffID == staffID {
			kicks = append(kicks, kick)
		}
	}
	h.mu.Unlock()
	for _, kick := range kicks {
		go kick()
	}
}

func (h *Hub) roomLocked(venueID, hallID string) *room {
	r, ok := h.rooms[hallID]
	if !ok {
		r = &room{venueID: venueID, members: map[*Client]struct{}{}}
		h.rooms[hallID] = r
	}
	return r
}

func (h *Hub) envelope(eventType string, seq int64, venueID, hallID string, data any) ([]byte, error) {
	raw, err := json.Marshal(data)
	if err != nil {
		return nil, fmt.Errorf("marshal %s data: %w", eventType, err)
	}
	env := Envelope{V: Version, Type: eventType, Seq: seq, TS: h.clock().UTC(), VenueID: venueID, Data: raw}
	if hallID != "" {
		env.HallID = &hallID
	}
	b, err := json.Marshal(env)
	if err != nil {
		return nil, fmt.Errorf("marshal %s envelope: %w", eventType, err)
	}
	return b, nil
}

// Publish broadcasts to one hall room and advances that room's seq by one.
func (h *Hub) Publish(venueID, hallID, eventType string, data any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.roomLocked(venueID, hallID)
	msg, err := h.envelope(eventType, r.seq+1, venueID, hallID, data)
	if err != nil {
		// A payload that does not marshal is a programming error; the seq stays put so clients see no gap.
		h.logger.Error("publish dropped", "type", eventType, "hall_id", hallID, "err", err)
		return
	}
	r.seq++
	for c := range r.members {
		c.deliver(msg)
	}
}

// Seq is the current seq of a hall room, 0 for a room nobody touched yet.
func (h *Hub) Seq(hallID string) int64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	if r, ok := h.rooms[hallID]; ok {
		return r.seq
	}
	return 0
}

// RoomCount is the number of rooms the hub currently holds, real halls and anything a failed
// subscribe left behind. Tests use it to prove a flood of invalid hall_id values does not grow
// without bound (tech.md §9 v11, T4 of docs/audit-v1.md).
func (h *Hub) RoomCount() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.rooms)
}

// Subscribe moves c into the hall room and sends it state.snapshot followed by every broadcast
// published while the snapshot was being built. The snapshot carries the seq it was taken at;
// whatever comes after it has a larger seq (tech.md §9 v3).
func (h *Hub) Subscribe(ctx context.Context, c *Client, hallID string, snap Snapshotter) error {
	h.mu.Lock()
	h.leaveLocked(c)
	r := h.roomLocked(c.VenueID, hallID)
	r.members[c] = struct{}{}
	c.startSnapshot(hallID)
	seq := r.seq
	h.mu.Unlock()

	state, err := snap.HallState(ctx, c.VenueID, hallID, h.clock())
	if err != nil {
		h.mu.Lock()
		h.leaveLocked(c)
		h.deleteIfEmptyLocked(hallID)
		h.mu.Unlock()
		c.abortSnapshot()
		return fmt.Errorf("subscribe %s: %w", hallID, err)
	}

	h.mu.Lock()
	state.StaffOnline = r.staffOnline()
	h.mu.Unlock()

	msg, err := h.envelope(TypeStateSnapshot, seq, c.VenueID, hallID, state)
	if err != nil {
		h.mu.Lock()
		h.leaveLocked(c)
		h.mu.Unlock()
		c.abortSnapshot()
		return fmt.Errorf("subscribe %s: %w", hallID, err)
	}
	c.finishSnapshot(msg)
	return nil
}

// Reply sends one message to one connection with its room's current seq; it never advances the seq.
func (h *Hub) Reply(c *Client, eventType string, data any) {
	hallID := c.HallID()
	seq := h.Seq(hallID)
	msg, err := h.envelope(eventType, seq, c.VenueID, hallID, data)
	if err != nil {
		h.logger.Error("reply dropped", "type", eventType, "err", err)
		return
	}
	c.deliver(msg)
}

// Leave removes c from its room and from the hub, on disconnect.
func (h *Hub) Leave(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.leaveLocked(c)
	delete(h.clients, c)
}

func (h *Hub) leaveLocked(c *Client) {
	for _, r := range h.rooms {
		delete(r.members, c)
	}
}

// deleteIfEmptyLocked drops a room nobody is in. Subscribe calls it only after a failed snapshot:
// a room for a hall_id that never belonged to the venue should not outlive the connection that
// guessed it, or a flood of garbage hall_id values would grow the room map without bound (tech.md
// §9 v11, T4 of docs/audit-v1.md). A room of a real hall keeps its seq for the rest of the process
// even with zero members, so this is never called on the success path.
func (h *Hub) deleteIfEmptyLocked(hallID string) {
	if r, ok := h.rooms[hallID]; ok && len(r.members) == 0 {
		delete(h.rooms, hallID)
	}
}

// StaffOnline lists the members connected to a hall room, as state.snapshot shows them.
func (h *Hub) StaffOnline(hallID string) []domain.StaffOnline {
	h.mu.Lock()
	defer h.mu.Unlock()
	if r, ok := h.rooms[hallID]; ok {
		return r.staffOnline()
	}
	return []domain.StaffOnline{}
}

// staffOnline lists each staff member once, however many devices they have in the room.
func (r *room) staffOnline() []domain.StaffOnline {
	seen := map[string]domain.StaffOnline{}
	for c := range r.members {
		seen[c.StaffID] = domain.StaffOnline{ID: c.StaffID, DisplayName: c.DisplayName}
	}
	out := make([]domain.StaffOnline, 0, len(seen))
	for _, s := range seen {
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].DisplayName != out[j].DisplayName {
			return out[i].DisplayName < out[j].DisplayName
		}
		return out[i].ID < out[j].ID
	})
	return out
}
