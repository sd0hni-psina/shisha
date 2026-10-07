package realtime_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/realtime"
)

// closedWith reads until the server closes the connection and returns the close code.
func closedWith(t *testing.T, conn *websocket.Conn) websocket.StatusCode {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	for {
		_, _, err := conn.Read(ctx)
		if err != nil {
			require.False(t, errors.Is(err, context.DeadlineExceeded), "the server did not close the connection")
			return websocket.CloseStatus(err)
		}
	}
}

// tech.md §9 v8: a block closes every connection of that member with 4403 and leaves the others open.
func TestDisconnectStaffClosesEveryConnectionOfTheMemberWith4403(t *testing.T) {
	s := startServer(t, time.Minute)
	phone := s.dial(t, "erlan")
	tablet := s.dial(t, "erlan")
	other := s.dial(t, "timur")
	send(t, phone, realtime.TypeSubscribe, realtime.SubscribeData{HallID: hallA})
	require.Equal(t, realtime.TypeStateSnapshot, read(t, phone).Type)
	send(t, other, realtime.TypeSubscribe, realtime.SubscribeData{HallID: hallA})
	require.Equal(t, realtime.TypeStateSnapshot, read(t, other).Type)
	// The tablet never subscribed: the hub still knows it.
	send(t, tablet, realtime.TypePing, realtime.PingData{})
	require.Equal(t, realtime.TypePong, read(t, tablet).Type)

	s.hub.DisconnectStaff("another-venue", "erlan")
	s.hub.DisconnectStaff(venue, "erlan")

	require.Equal(t, realtime.StatusForbidden, closedWith(t, phone))
	require.Equal(t, realtime.StatusForbidden, closedWith(t, tablet))
	send(t, other, realtime.TypePing, realtime.PingData{})
	require.Equal(t, realtime.TypePong, read(t, other).Type, "another member keeps the connection")
	require.Eventually(t, func() bool {
		for _, o := range s.hub.StaffOnline(hallA) {
			if o.ID == "erlan" {
				return false
			}
		}
		return true
	}, 3*time.Second, 10*time.Millisecond, "the kicked member leaves the room")
}

// blockedAfter admits a member on the first check and refuses them from the second on, as a block that
// commits in the middle of the handshake does.
type blockedAfter struct {
	mu    sync.Mutex
	calls int
}

func (b *blockedAfter) Authorize(_ context.Context, c auth.Claims) (domain.Staff, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.calls++
	if b.calls > 1 {
		return domain.Staff{}, domain.ErrForbidden
	}
	return domain.Staff{ID: c.StaffID, VenueID: c.VenueID, DisplayName: "name-" + c.StaffID, Role: c.Role}, nil
}

// tech.md §9 v8: the member is checked again once the hub knows the connection, so a block that missed it
// still closes it.
func TestABlockDuringTheHandshakeClosesTheNewConnection(t *testing.T) {
	s := startServerWith(t, time.Minute, &blockedAfter{})
	conn := s.dial(t, "erlan")
	require.Equal(t, realtime.StatusForbidden, closedWith(t, conn))
}
