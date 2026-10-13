package realtime_test

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
	"shisha/server/internal/realtime"
)

const (
	venue = "venue-1"
	hallA = "hall-a"
	hallB = "hall-b"
)

var fixedNow = time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)

func newHub() *realtime.Hub {
	return realtime.NewHub(func() time.Time { return fixedNow }, slog.New(slog.DiscardHandler))
}

// fakeSnap answers with a minimal hall state; block makes it wait until released.
type fakeSnap struct {
	block   chan struct{}
	started chan struct{}
	err     error
}

func (f *fakeSnap) HallState(_ context.Context, _, hallID string, now time.Time) (domain.HallState, error) {
	if f.started != nil {
		close(f.started)
	}
	if f.block != nil {
		<-f.block
	}
	if f.err != nil {
		return domain.HallState{}, f.err
	}
	return domain.HallState{ServerTime: now, Hall: domain.Hall{ID: hallID}}, nil
}

func decode(t *testing.T, raw []byte) realtime.Envelope {
	t.Helper()
	var env realtime.Envelope
	require.NoError(t, json.Unmarshal(raw, &env))
	return env
}

// drain reads everything queued so far without waiting for more.
func drain(t *testing.T, c *realtime.Client) []realtime.Envelope {
	t.Helper()
	var out []realtime.Envelope
	for {
		select {
		case raw, ok := <-c.Outbound():
			if !ok {
				return out
			}
			out = append(out, decode(t, raw))
		default:
			return out
		}
	}
}

func subscribed(t *testing.T, h *realtime.Hub, staff, hall string) *realtime.Client {
	t.Helper()
	c := realtime.NewClient(staff, venue, "name-"+staff, realtime.BufferSize, nil)
	require.NoError(t, h.Subscribe(t.Context(), c, hall, &fakeSnap{}))
	snap := drain(t, c)
	require.Len(t, snap, 1)
	require.Equal(t, realtime.TypeStateSnapshot, snap[0].Type)
	return c
}

func TestEachHallRoomCountsItsOwnSeq(t *testing.T) {
	h := newHub()
	a := subscribed(t, h, "s1", hallA)
	b := subscribed(t, h, "s2", hallB)

	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 1})
	h.Publish(venue, hallB, realtime.TypeEcho, map[string]int{"n": 1})
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 2})

	gotA := drain(t, a)
	gotB := drain(t, b)
	require.Len(t, gotA, 2)
	require.Equal(t, []int64{1, 2}, []int64{gotA[0].Seq, gotA[1].Seq}, "hall B traffic must not create gaps in hall A")
	require.Len(t, gotB, 1)
	require.Equal(t, int64(1), gotB[0].Seq)
	require.Equal(t, hallA, *gotA[0].HallID)
}

func TestRepliesCarryTheCurrentSeqWithoutAdvancingIt(t *testing.T) {
	h := newHub()
	c := subscribed(t, h, "s1", hallA)
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 1})
	h.Reply(c, realtime.TypePong, realtime.PongData{ServerTime: fixedNow})
	h.Reply(c, realtime.TypeError, realtime.ErrorData{Code: "validation_failed", Message: "x"})
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 2})

	got := drain(t, c)
	require.Len(t, got, 4)
	require.Equal(t, []int64{1, 1, 1, 2}, []int64{got[0].Seq, got[1].Seq, got[2].Seq, got[3].Seq})
}

func TestReplyBeforeSubscribeHasNoHallAndSeqZero(t *testing.T) {
	h := newHub()
	c := realtime.NewClient("s1", venue, "n", realtime.BufferSize, nil)
	h.Reply(c, realtime.TypePong, realtime.PongData{ServerTime: fixedNow})
	got := drain(t, c)
	require.Len(t, got, 1)
	require.Nil(t, got[0].HallID)
	require.Equal(t, int64(0), got[0].Seq)
	require.Equal(t, venue, got[0].VenueID)
}

func TestSnapshotComesFirstAndEventsDuringItFollowInOrder(t *testing.T) {
	h := newHub()
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 1}) // seq 1, before the subscriber exists

	snap := &fakeSnap{block: make(chan struct{}), started: make(chan struct{})}
	c := realtime.NewClient("s1", venue, "n", realtime.BufferSize, nil)
	done := make(chan error, 1)
	go func() { done <- h.Subscribe(context.Background(), c, hallA, snap) }()

	<-snap.started
	// Published while the snapshot is being read from the database.
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 2})
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 3})
	require.Empty(t, drain(t, c), "nothing may reach the client before its snapshot")
	close(snap.block)
	require.NoError(t, <-done)

	got := drain(t, c)
	require.Len(t, got, 3)
	require.Equal(t, realtime.TypeStateSnapshot, got[0].Type)
	require.Equal(t, int64(1), got[0].Seq, "the snapshot carries the seq it was taken at")
	require.Equal(t, []int64{2, 3}, []int64{got[1].Seq, got[2].Seq})
}

func TestFailedSnapshotLeavesTheRoom(t *testing.T) {
	h := newHub()
	c := realtime.NewClient("s1", venue, "n", realtime.BufferSize, nil)
	err := h.Subscribe(t.Context(), c, hallA, &fakeSnap{err: domain.ErrNotFound})
	require.ErrorIs(t, err, domain.ErrNotFound)
	require.Empty(t, c.HallID())
	require.Equal(t, 0, h.RoomCount(), "a room nobody confirmed does not outlive the failed subscribe")
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 1})
	require.Empty(t, drain(t, c))
}

// tech.md §9 v11, T4 of docs/audit-v1.md: a flood of subscribe on hall_id values that belong to no
// venue must not grow the hub's room map.
func TestFloodOfInvalidHallIDsDoesNotGrowTheRoomCount(t *testing.T) {
	h := newHub()
	for i := 0; i < 1000; i++ {
		c := realtime.NewClient("s1", venue, "n", realtime.BufferSize, nil)
		garbage := fmt.Sprintf("garbage-%d", i)
		err := h.Subscribe(t.Context(), c, garbage, &fakeSnap{err: domain.ErrNotFound})
		require.ErrorIs(t, err, domain.ErrNotFound)
		require.Zero(t, h.RoomCount(), "garbage hall_id %d left a room behind", i)
	}

	// A real hall still gets its room, and keeps it once the sole subscriber leaves the attempt.
	c := subscribed(t, h, "s1", hallA)
	require.Equal(t, 1, h.RoomCount())
	h.Leave(c)
	require.Equal(t, 1, h.RoomCount(), "a real hall's room survives its last member leaving")
}

func TestResubscribeMovesTheClientToTheNewRoom(t *testing.T) {
	h := newHub()
	c := subscribed(t, h, "s1", hallA)
	require.NoError(t, h.Subscribe(t.Context(), c, hallB, &fakeSnap{}))
	drain(t, c)
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": 1})
	require.Empty(t, drain(t, c))
	h.Publish(venue, hallB, realtime.TypeEcho, map[string]int{"n": 1})
	require.Len(t, drain(t, c), 1)
}

func TestStaffOnlineListsEachStaffMemberOnce(t *testing.T) {
	h := newHub()
	for _, id := range []string{"s1", "s1", "s2"} {
		c := realtime.NewClient(id, venue, "name-"+id, realtime.BufferSize, nil)
		require.NoError(t, h.Subscribe(t.Context(), c, hallA, &fakeSnap{}))
	}
	c := realtime.NewClient("s3", venue, "name-s3", realtime.BufferSize, nil)
	require.NoError(t, h.Subscribe(t.Context(), c, hallA, &fakeSnap{}))
	got := drain(t, c)
	var state domain.HallState
	require.NoError(t, json.Unmarshal(got[0].Data, &state))
	require.Equal(t, []domain.StaffOnline{
		{ID: "s1", DisplayName: "name-s1"},
		{ID: "s2", DisplayName: "name-s2"},
		{ID: "s3", DisplayName: "name-s3"},
	}, state.StaffOnline)
}

func TestAClientThatFallsBehindIsCutOff(t *testing.T) {
	h := newHub()
	var once sync.Once
	overflowed := make(chan struct{})
	c := realtime.NewClient("s1", venue, "n", realtime.BufferSize, func() { once.Do(func() { close(overflowed) }) })
	require.NoError(t, h.Subscribe(t.Context(), c, hallA, &fakeSnap{}))

	// The snapshot takes one slot; nobody drains the queue.
	for i := 0; i < realtime.BufferSize; i++ {
		h.Publish(venue, hallA, realtime.TypeEcho, map[string]int{"n": i})
	}
	select {
	case <-overflowed:
	case <-time.After(time.Second):
		t.Fatal("overflow callback did not run")
	}
	// The queue is closed after the last message that fit.
	n := 0
	for range c.Outbound() {
		n++
	}
	require.Equal(t, realtime.BufferSize, n)
}

func TestPublishWithUnmarshalableDataKeepsTheSeq(t *testing.T) {
	h := newHub()
	c := subscribed(t, h, "s1", hallA)
	h.Publish(venue, hallA, realtime.TypeEcho, map[string]any{"bad": make(chan int)})
	require.Empty(t, drain(t, c))
	require.Equal(t, int64(0), h.Seq(hallA))
}
