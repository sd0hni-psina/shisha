package realtime_test

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
	"shisha/server/internal/realtime"
)

var testSecret = []byte("test-secret-test-secret-test-sec")

// hallsSnap knows two halls of the venue; any other hall is not found.
type hallsSnap struct{}

func (hallsSnap) HallState(_ context.Context, venueID, hallID string, now time.Time) (domain.HallState, error) {
	if venueID != venue || (hallID != hallA && hallID != hallB) {
		return domain.HallState{}, domain.ErrNotFound
	}
	return domain.HallState{ServerTime: now, Hall: domain.Hall{ID: hallID, VenueID: venueID}}, nil
}

// namesDir admits every member under the name "name-<id>", except the ids listed with an error.
type namesDir map[string]error

func (d namesDir) Authorize(_ context.Context, c auth.Claims) (domain.Staff, error) {
	if err := d[c.StaffID]; err != nil {
		return domain.Staff{}, err
	}
	return domain.Staff{ID: c.StaffID, VenueID: c.VenueID, DisplayName: "name-" + c.StaffID, Role: c.Role}, nil
}

type wsServer struct {
	url    string
	issuer *auth.Issuer
	hub    *realtime.Hub
}

func startServer(t *testing.T, pingTimeout time.Duration) wsServer {
	t.Helper()
	return startServerWith(t, pingTimeout, namesDir{"blocked": domain.ErrForbidden, "revoked": domain.ErrUnauthorized})
}

func startServerWith(t *testing.T, pingTimeout time.Duration, staff auth.Members) wsServer {
	t.Helper()
	return startServerConfigured(t, pingTimeout, staff, nil)
}

// startServerConfigured is startServerWith plus a hook to override HandlerConfig fields that most
// tests leave at their default, such as EchoDisabled.
func startServerConfigured(t *testing.T, pingTimeout time.Duration, staff auth.Members, configure func(*realtime.HandlerConfig)) wsServer {
	t.Helper()
	clock := func() time.Time { return time.Now().UTC() }
	logger := slog.New(slog.DiscardHandler)
	issuer := auth.NewIssuer(testSecret, time.Hour)
	hub := realtime.NewHub(clock, logger)
	cfg := realtime.HandlerConfig{
		Hub:         hub,
		Issuer:      issuer,
		Snapshotter: hallsSnap{},
		Staff:       staff,
		Clock:       clock,
		Logger:      logger,
		AnyOrigin:   true,
		PingTimeout: pingTimeout,
	}
	if configure != nil {
		configure(&cfg)
	}
	h := realtime.NewHandler(cfg)
	srv := httptest.NewServer(httpx.NewRouter(httpx.RouterConfig{Logger: logger, Pinger: okPinger{}, Registrars: []httpx.Registrar{h}}))
	t.Cleanup(srv.Close)
	return wsServer{url: "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/v1/ws", issuer: issuer, hub: hub}
}

type okPinger struct{}

func (okPinger) Ping(context.Context) error { return nil }

func (s wsServer) dial(t *testing.T, staffID string) *websocket.Conn {
	t.Helper()
	token, err := s.issuer.Issue(auth.Claims{StaffID: staffID, VenueID: venue, Role: domain.RoleMaster, SessionID: "sess-" + staffID}, time.Now())
	require.NoError(t, err)
	conn, resp, err := websocket.Dial(t.Context(), s.url+"?access_token="+token, nil)
	require.NoError(t, err)
	if resp != nil && resp.Body != nil {
		require.NoError(t, resp.Body.Close())
	}
	t.Cleanup(func() {
		if err := conn.CloseNow(); err != nil {
			t.Logf("close: %v", err)
		}
	})
	return conn
}

func send(t *testing.T, conn *websocket.Conn, msgType string, data any) {
	t.Helper()
	raw, err := json.Marshal(data)
	require.NoError(t, err)
	b, err := json.Marshal(realtime.ClientMessage{V: 1, Type: msgType, Data: raw})
	require.NoError(t, err)
	require.NoError(t, conn.Write(t.Context(), websocket.MessageText, b))
}

func read(t *testing.T, conn *websocket.Conn) realtime.Envelope {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	_, raw, err := conn.Read(ctx)
	require.NoError(t, err)
	return decode(t, raw)
}

func errorCode(t *testing.T, env realtime.Envelope) string {
	t.Helper()
	require.Equal(t, realtime.TypeError, env.Type)
	var data realtime.ErrorData
	require.NoError(t, json.Unmarshal(env.Data, &data))
	require.NotEmpty(t, data.Message)
	return data.Code
}

func TestUpgradeWithoutAValidTokenIsUnauthorized(t *testing.T) {
	s := startServer(t, time.Minute)
	for _, query := range []string{"", "?access_token=nope"} {
		conn, resp, err := websocket.Dial(t.Context(), s.url+query, nil)
		require.Error(t, err)
		require.Nil(t, conn)
		require.NotNil(t, resp)
		require.Equal(t, http.StatusUnauthorized, resp.StatusCode)
		var body struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
		require.NoError(t, resp.Body.Close())
		require.Equal(t, "unauthorized", body.Error.Code)
	}
}

// tech.md §8 v4: the handshake runs the same member and session check as the HTTP guard.
func TestUpgradeChecksTheMemberAndTheSession(t *testing.T) {
	s := startServer(t, time.Minute)
	cases := []struct {
		staffID    string
		wantStatus int
		wantCode   string
	}{
		{"blocked", http.StatusForbidden, "forbidden"},
		{"revoked", http.StatusUnauthorized, "unauthorized"},
	}
	for _, tc := range cases {
		t.Run("a "+tc.staffID+" member is refused", func(t *testing.T) {
			token, err := s.issuer.Issue(auth.Claims{StaffID: tc.staffID, VenueID: venue, Role: domain.RoleMaster, SessionID: "sess"}, time.Now())
			require.NoError(t, err)
			conn, resp, err := websocket.Dial(t.Context(), s.url+"?access_token="+token, nil)
			require.Error(t, err)
			require.Nil(t, conn)
			require.NotNil(t, resp)
			require.Equal(t, tc.wantStatus, resp.StatusCode)
			var body httpx.ErrorBody
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
			require.NoError(t, resp.Body.Close())
			require.Equal(t, tc.wantCode, body.Error.Code)
		})
	}
}

func TestSubscribeAnswersWithTheHallSnapshot(t *testing.T) {
	s := startServer(t, time.Minute)
	conn := s.dial(t, "s1")
	send(t, conn, realtime.TypeSubscribe, realtime.SubscribeData{HallID: hallA})
	env := read(t, conn)
	require.Equal(t, realtime.TypeStateSnapshot, env.Type)
	require.Equal(t, hallA, *env.HallID)
	require.Equal(t, venue, env.VenueID)
	var state domain.HallState
	require.NoError(t, json.Unmarshal(env.Data, &state))
	require.Equal(t, hallA, state.Hall.ID)
	require.Equal(t, []domain.StaffOnline{{ID: "s1", DisplayName: "name-s1"}}, state.StaffOnline)
}

func TestPingAnswersWithServerTime(t *testing.T) {
	s := startServer(t, time.Minute)
	conn := s.dial(t, "s1")
	before := time.Now().Add(-time.Second)
	send(t, conn, realtime.TypePing, realtime.PingData{})
	env := read(t, conn)
	require.Equal(t, realtime.TypePong, env.Type)
	require.Nil(t, env.HallID)
	var pong realtime.PongData
	require.NoError(t, json.Unmarshal(env.Data, &pong))
	require.True(t, pong.ServerTime.After(before))
}

func TestEchoReachesTheHallRoomOnly(t *testing.T) {
	s := startServer(t, time.Minute)
	a1, a2, b := s.dial(t, "s1"), s.dial(t, "s2"), s.dial(t, "s3")
	for conn, hall := range map[*websocket.Conn]string{a1: hallA, a2: hallA, b: hallB} {
		send(t, conn, realtime.TypeSubscribe, realtime.SubscribeData{HallID: hall})
		require.Equal(t, realtime.TypeStateSnapshot, read(t, conn).Type)
	}

	send(t, a1, realtime.TypeEcho, map[string]any{"payload": map[string]string{"text": "hi"}})
	send(t, a1, realtime.TypeEcho, map[string]any{"payload": "again"})
	for _, conn := range []*websocket.Conn{a1, a2} {
		first, second := read(t, conn), read(t, conn)
		require.Equal(t, realtime.TypeEcho, first.Type)
		require.Equal(t, first.Seq+1, second.Seq, "consecutive broadcasts have consecutive seq")
		var echo realtime.EchoData
		require.NoError(t, json.Unmarshal(first.Data, &echo))
		require.JSONEq(t, `{"text":"hi"}`, string(echo.Payload))
		require.Equal(t, "s1", echo.FromStaffID)
	}

	// The other hall hears nothing; its next message is the pong it asked for.
	send(t, b, realtime.TypePing, realtime.PingData{})
	require.Equal(t, realtime.TypePong, read(t, b).Type)
}

func TestClientMistakesGetAnErrorEvent(t *testing.T) {
	s := startServer(t, time.Minute)
	conn := s.dial(t, "s1")

	send(t, conn, realtime.TypeEcho, map[string]any{"payload": "hi"})
	require.Equal(t, "validation_failed", errorCode(t, read(t, conn)), "echo before subscribe")

	send(t, conn, realtime.TypeSubscribe, realtime.SubscribeData{HallID: "hall-of-another-venue"})
	require.Equal(t, "not_found", errorCode(t, read(t, conn)))

	send(t, conn, "teleport", map[string]any{})
	require.Equal(t, "validation_failed", errorCode(t, read(t, conn)))

	require.NoError(t, conn.Write(t.Context(), websocket.MessageText, []byte(`{"v":2,"type":"ping","data":{}}`)))
	require.Equal(t, "validation_failed", errorCode(t, read(t, conn)))

	require.NoError(t, conn.Write(t.Context(), websocket.MessageText, []byte(`not json`)))
	require.Equal(t, "validation_failed", errorCode(t, read(t, conn)))

	send(t, conn, realtime.TypeSubscribe, realtime.SubscribeData{HallID: hallA})
	require.Equal(t, realtime.TypeStateSnapshot, read(t, conn).Type)
	send(t, conn, realtime.TypeEcho, map[string]any{"payload": strings.Repeat("x", realtime.MaxEchoPayload+1)})
	require.Equal(t, "validation_failed", errorCode(t, read(t, conn)), "oversized echo")
}

func TestSilentConnectionIsClosed(t *testing.T) {
	s := startServer(t, 200*time.Millisecond)
	conn := s.dial(t, "s1")
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	_, _, err := conn.Read(ctx)
	require.Error(t, err)
	require.Equal(t, websocket.StatusPolicyViolation, websocket.CloseStatus(err))
}

// tech.md §9 v11, T4 of docs/audit-v1.md: a connection that floods the server gets cut off instead
// of filling its own outbound buffer or spamming the room it lands in.
func TestFloodOfMessagesClosesTheConnection(t *testing.T) {
	s := startServer(t, time.Minute)
	conn := s.dial(t, "s1")
	for i := 0; i < realtime.FloodLimit; i++ {
		send(t, conn, realtime.TypePing, realtime.PingData{})
		require.Equal(t, realtime.TypePong, read(t, conn).Type)
	}
	// One more within the window trips the limit; the server closes instead of answering.
	send(t, conn, realtime.TypePing, realtime.PingData{})
	require.Equal(t, websocket.StatusPolicyViolation, closedWith(t, conn))
}

func TestEchoIsUnknownWhenDisabled(t *testing.T) {
	s := startServerConfigured(t, time.Minute, namesDir{}, func(cfg *realtime.HandlerConfig) { cfg.EchoDisabled = true })
	conn := s.dial(t, "s1")
	send(t, conn, realtime.TypeSubscribe, realtime.SubscribeData{HallID: hallA})
	require.Equal(t, realtime.TypeStateSnapshot, read(t, conn).Type)
	send(t, conn, realtime.TypeEcho, map[string]any{"payload": "hi"})
	require.Equal(t, "validation_failed", errorCode(t, read(t, conn)))
}

func TestPingsKeepTheConnectionOpen(t *testing.T) {
	s := startServer(t, 300*time.Millisecond)
	conn := s.dial(t, "s1")
	for i := 0; i < 4; i++ {
		send(t, conn, realtime.TypePing, realtime.PingData{})
		require.Equal(t, realtime.TypePong, read(t, conn).Type)
		time.Sleep(150 * time.Millisecond)
	}
}
