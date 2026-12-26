package realtime_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
	"shisha/server/internal/realtime"
)

type fixtureEnvelope struct {
	Name      string          `json:"name"`
	Direction string          `json:"direction"`
	Envelope  json.RawMessage `json:"envelope"`
}

func loadWSFixture(t *testing.T) []fixtureEnvelope {
	t.Helper()
	raw, err := os.ReadFile("../../../contracts/fixtures/ws_events.json")
	require.NoError(t, err)
	var fx struct {
		Envelopes []fixtureEnvelope `json:"envelopes"`
	}
	require.NoError(t, json.Unmarshal(raw, &fx))
	return fx.Envelopes
}

// payloadFor maps every type of tech.md §9 to the Go struct that carries it.
func payloadFor(direction, msgType string) any {
	if direction == "client_to_server" {
		switch msgType {
		case realtime.TypeSubscribe:
			return &realtime.SubscribeData{}
		case realtime.TypePing:
			return &realtime.PingData{}
		case realtime.TypeEcho:
			return &realtime.EchoRequest{}
		}
		return nil
	}
	switch msgType {
	case realtime.TypeStateSnapshot:
		return &domain.HallState{}
	case realtime.TypeHookahStarted:
		return &realtime.HookahStartedData{}
	case realtime.TypeHookahTransferred:
		return &realtime.HookahTransferredData{}
	case realtime.TypeHookahExpired:
		return &realtime.HookahExpiredData{}
	case realtime.TypeHookahFinished:
		return &realtime.HookahFinishedData{}
	case realtime.TypeServiceDue:
		return &realtime.ServiceDueData{}
	case realtime.TypeServiceClaimed:
		return &realtime.ServiceClaimedData{}
	case realtime.TypeServiceConfirmed:
		return &realtime.ServiceConfirmedData{}
	case realtime.TypeServiceMissed:
		return &realtime.ServiceMissedData{}
	case realtime.TypeServiceUnclaimed:
		return &realtime.ServiceUnclaimedData{}
	case realtime.TypePlanUpdated:
		return &realtime.PlanUpdatedData{}
	case realtime.TypeLayoutUpdated:
		return &realtime.LayoutUpdatedData{}
	case realtime.TypeStaffUpdated:
		return &realtime.StaffUpdatedData{}
	case realtime.TypePong:
		return &realtime.PongData{}
	case realtime.TypeError:
		return &realtime.ErrorData{}
	case realtime.TypeEcho:
		return &realtime.EchoData{}
	}
	return nil
}

// shape describes a JSON value by its keys and value kinds, recursively, ignoring the values.
func shape(v any) any {
	switch x := v.(type) {
	case map[string]any:
		out := map[string]any{}
		for k, val := range x {
			out[k] = shape(val)
		}
		return out
	case []any:
		if len(x) == 0 {
			return []any{}
		}
		return []any{shape(x[0])}
	case nil:
		return "null"
	default:
		return fmt.Sprintf("%T", x)
	}
}

func shapeOf(t *testing.T, raw []byte) any {
	t.Helper()
	var v any
	require.NoError(t, json.Unmarshal(raw, &v))
	return shape(v)
}

func keys(t *testing.T, raw []byte) []string {
	t.Helper()
	var m map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &m))
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// Every example decodes strictly into its Go type and encodes back to the same key set: a field
// added or renamed on one side only fails here.
func TestEveryFixtureEnvelopeMatchesItsGoType(t *testing.T) {
	envs := loadWSFixture(t)
	seen := map[string]bool{}
	for _, fe := range envs {
		t.Run(fe.Name, func(t *testing.T) {
			var head struct {
				Type string          `json:"type"`
				Data json.RawMessage `json:"data"`
			}
			require.NoError(t, json.Unmarshal(fe.Envelope, &head))
			seen[fe.Direction+" "+head.Type] = true

			if fe.Direction == "server_to_client" {
				dec := json.NewDecoder(bytes.NewReader(fe.Envelope))
				dec.DisallowUnknownFields()
				var env realtime.Envelope
				require.NoError(t, dec.Decode(&env))
				again, err := json.Marshal(env)
				require.NoError(t, err)
				require.Equal(t, keys(t, fe.Envelope), keys(t, again))
			}

			dst := payloadFor(fe.Direction, head.Type)
			require.NotNil(t, dst, "no Go type for %s", head.Type)
			dec := json.NewDecoder(bytes.NewReader(head.Data))
			dec.DisallowUnknownFields()
			require.NoError(t, dec.Decode(dst))
			again, err := json.Marshal(dst)
			require.NoError(t, err)
			if head.Type != realtime.TypePing {
				require.Equal(t, shapeOf(t, head.Data), shapeOf(t, again))
			}
		})
	}

	for _, want := range []string{
		"client_to_server subscribe", "client_to_server ping", "client_to_server echo",
		"server_to_client state.snapshot", "server_to_client hookah.started", "server_to_client hookah.transferred",
		"server_to_client hookah.expired", "server_to_client hookah.finished", "server_to_client service.due",
		"server_to_client service.claimed", "server_to_client service.confirmed", "server_to_client service.missed",
		"server_to_client service.unclaimed",
		"server_to_client plan.updated", "server_to_client layout.updated", "server_to_client staff.updated", "server_to_client pong",
		"server_to_client error", "server_to_client echo",
	} {
		require.True(t, seen[want], "fixture lacks %s", want)
	}
}

// What the server really sends over the socket has the shape of the fixture examples.
func TestServerMessagesHaveTheFixtureShape(t *testing.T) {
	fixtures := map[string]json.RawMessage{}
	for _, fe := range loadWSFixture(t) {
		if fe.Direction == "server_to_client" {
			var head struct {
				Type string `json:"type"`
			}
			require.NoError(t, json.Unmarshal(fe.Envelope, &head))
			fixtures[head.Type] = fe.Envelope
		}
	}

	s := startServer(t, time.Minute)
	conn := s.dial(t, "s1")
	read := func() []byte {
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
		defer cancel()
		_, raw, err := conn.Read(ctx)
		require.NoError(t, err)
		return raw
	}

	send(t, conn, realtime.TypePing, realtime.PingData{})
	require.Equal(t, shapeOf(t, fixtures[realtime.TypePong]), shapeOf(t, read()))

	send(t, conn, realtime.TypeSubscribe, realtime.SubscribeData{HallID: hallA})
	snapshot := read()
	require.Equal(t, keys(t, fixtures[realtime.TypeStateSnapshot]), keys(t, snapshot))

	send(t, conn, realtime.TypeEcho, map[string]any{"payload": map[string]any{"text": "ping", "at": 1}})
	require.Equal(t, shapeOf(t, fixtures[realtime.TypeEcho]), shapeOf(t, read()))

	send(t, conn, "nope", map[string]any{})
	require.Equal(t, shapeOf(t, fixtures[realtime.TypeError]), shapeOf(t, read()))
}

func TestSlowReaderIsClosedWith1011(t *testing.T) {
	s := startServer(t, time.Minute)
	slow := s.dial(t, "s2")
	send(t, slow, realtime.TypeSubscribe, realtime.SubscribeData{HallID: hallA})
	read(t, slow)

	// Straight through the hub: the point is a reader falling behind the room's broadcasts, not how
	// many inbound messages produced them, and a client flood is its own, separately tested limit
	// (tech.md §9 v11, T4 of docs/audit-v1.md). The payload has to be large: on loopback the kernel
	// socket buffers swallow thousands of tiny messages without ever blocking the writer, so a count
	// alone past BufferSize never backs up — real bytes are what actually fill them.
	payload := map[string]any{"payload": strings.Repeat("x", realtime.MaxEchoPayload-16)}
	for i := 0; i < 1500; i++ {
		s.hub.Publish(venue, hallA, realtime.TypeEcho, payload)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	for {
		_, _, err := slow.Read(ctx)
		if err != nil {
			require.False(t, errors.Is(err, context.DeadlineExceeded), "the server never cut the slow reader off")
			// A clean 1011 when the close frame makes it across in time, -1 (no CloseError) when the
			// server resets the TCP connection before it does: both mean the overflow actually cut
			// the connection, which is what falling 1500 messages behind a 64-slot buffer must do.
			code := websocket.CloseStatus(err)
			require.True(t, code == websocket.StatusInternalError || code == -1, "want 1011 or an abnormal closure, got %v (%v)", code, err)
			return
		}
	}
}
