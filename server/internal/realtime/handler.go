package realtime

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/coder/websocket"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

// Limits of one connection.
const (
	// PingTimeout: the client pings every 20 s; a socket silent for 60 s is dead (tech.md §9).
	PingTimeout = 60 * time.Second
	// MaxEchoPayload bounds the debug echo so it cannot flood a room.
	MaxEchoPayload = 4 << 10
	writeTimeout   = 10 * time.Second
	readLimit      = 16 << 10
)

// StatusForbidden closes the connections of a blocked member (tech.md §9 v8). The client checks its
// session on it instead of reconnecting blindly.
const StatusForbidden websocket.StatusCode = 4403

type HandlerConfig struct {
	Hub         *Hub
	Issuer      *auth.Issuer
	Snapshotter Snapshotter
	// Staff checks the member and the session behind the token, as the HTTP guard does, and gives
	// the name shown in staff_online.
	Staff  auth.Members
	Clock  func() time.Time
	Logger *slog.Logger
	// AllowedOrigins are host patterns besides the page's own host, e.g. the PUBLIC_ORIGIN host.
	AllowedOrigins []string
	// AnyOrigin skips the origin check. Dev only: the Vite proxy and LAN phones send foreign origins,
	// and the token rides in the query, not in an ambient cookie, so a cross-site page gains nothing.
	AnyOrigin bool
	// EchoDisabled turns the debug echo message type into an unknown one (tech.md §9 v11, T32 of
	// docs/audit-v1.md): a prod build has no use for it, and it is one more way to flood a room.
	EchoDisabled bool
	// PingTimeout overrides PingTimeout in tests.
	PingTimeout time.Duration
}

// Handler serves GET /api/v1/ws.
type Handler struct {
	cfg HandlerConfig
}

func NewHandler(cfg HandlerConfig) *Handler {
	if cfg.PingTimeout == 0 {
		cfg.PingTimeout = PingTimeout
	}
	return &Handler{cfg: cfg}
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/ws", h.serve)
}

func (h *Handler) serve(w http.ResponseWriter, r *http.Request) {
	// Browsers cannot set headers on a WebSocket, so the token comes in the query (tech.md §9).
	claims, err := h.cfg.Issuer.Parse(r.URL.Query().Get("access_token"), h.cfg.Clock())
	if err != nil {
		httpx.WriteError(w, r, fmt.Errorf("ws auth: %w", err))
		return
	}
	member, err := h.cfg.Staff.Authorize(r.Context(), claims)
	if err != nil {
		httpx.WriteError(w, r, fmt.Errorf("ws staff: %w", err))
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns:     h.cfg.AllowedOrigins,
		InsecureSkipVerify: h.cfg.AnyOrigin,
	})
	if err != nil {
		// Accept has already answered the client (bad origin or handshake).
		h.cfg.Logger.Debug("ws accept failed", "err", err, "request_id", httpx.RequestIDFrom(r.Context()))
		return
	}
	conn.SetReadLimit(readLimit)

	// The request context ends when the handler returns; the connection lives on its own.
	ctx, cancel := context.WithCancel(context.WithoutCancel(r.Context()))
	defer cancel()

	client := NewClient(claims.StaffID, claims.VenueID, member.DisplayName, BufferSize, func() {
		h.closeConn(conn, websocket.StatusInternalError, "send buffer overflow")
		cancel()
	})
	defer h.cfg.Hub.Leave(client)
	defer client.Close()
	h.cfg.Hub.Attach(client, func() {
		h.closeConn(conn, StatusForbidden, "forbidden")
		cancel()
	})
	// A block that commits between the first check and Attach finds no connection to cut off, so the
	// member is checked once more now that the hub knows the connection.
	if _, err := h.cfg.Staff.Authorize(ctx, claims); err != nil {
		code := websocket.StatusPolicyViolation
		if errors.Is(err, domain.ErrForbidden) {
			code = StatusForbidden
		}
		h.closeConn(conn, code, "authorize")
		return
	}

	go h.writeLoop(ctx, cancel, conn, client)
	h.readLoop(ctx, conn, client)
}

func (h *Handler) writeLoop(ctx context.Context, cancel context.CancelFunc, conn *websocket.Conn, c *Client) {
	defer cancel()
	for {
		select {
		case <-ctx.Done():
			return
		case msg, ok := <-c.Outbound():
			if !ok {
				return
			}
			wctx, wcancel := context.WithTimeout(ctx, writeTimeout)
			err := conn.Write(wctx, websocket.MessageText, msg)
			wcancel()
			if err != nil {
				return
			}
		}
	}
}

func (h *Handler) readLoop(ctx context.Context, conn *websocket.Conn, c *Client) {
	pings := make(chan struct{}, 1)
	go h.pingWatchdog(ctx, conn, pings)

	var flood floodGuard
	for {
		typ, raw, err := conn.Read(ctx)
		if err != nil {
			status := websocket.CloseStatus(err)
			if status == -1 && !errors.Is(err, context.Canceled) {
				h.cfg.Logger.Debug("ws read ended", "err", err, "staff_id", c.StaffID)
			}
			return
		}
		if !flood.allow(h.cfg.Clock()) {
			// A shower of subscribe or echo from one connection must not fill its outbound buffer
			// or spam the room it lands in (tech.md §9 v11, T4 of docs/audit-v1.md).
			h.closeConn(conn, websocket.StatusPolicyViolation, "message rate exceeded")
			return
		}
		if typ != websocket.MessageText {
			h.replyError(c, httpx.CodeValidationFailed)
			continue
		}
		h.handle(ctx, c, raw, pings)
	}
}

// FloodLimit and FloodWindow bound inbound messages of one connection (tech.md §9 v11).
const (
	FloodLimit  = 30
	FloodWindow = 10 * time.Second
)

// floodGuard is a sliding window of at most FloodLimit timestamps over FloodWindow. Zero value is
// ready to use.
type floodGuard struct {
	times []time.Time
}

// allow records now and reports whether the window still has room for it.
func (g *floodGuard) allow(now time.Time) bool {
	cutoff := now.Add(-FloodWindow)
	kept := g.times[:0]
	for _, t := range g.times {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	g.times = kept
	if len(g.times) >= FloodLimit {
		return false
	}
	g.times = append(g.times, now)
	return true
}

// pingWatchdog closes a connection that has not pinged within the timeout.
func (h *Handler) pingWatchdog(ctx context.Context, conn *websocket.Conn, pings <-chan struct{}) {
	timer := time.NewTimer(h.cfg.PingTimeout)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-pings:
			if !timer.Stop() {
				<-timer.C
			}
			timer.Reset(h.cfg.PingTimeout)
		case <-timer.C:
			h.closeConn(conn, websocket.StatusPolicyViolation, "no ping")
			return
		}
	}
}

// closeConn drops a connection the server gave up on. The peer may already be gone, so a failed
// close handshake is expected and only logged.
func (h *Handler) closeConn(conn *websocket.Conn, code websocket.StatusCode, reason string) {
	if err := conn.Close(code, reason); err != nil {
		h.cfg.Logger.Debug("ws close", "code", int(code), "reason", reason, "err", err)
	}
}

func (h *Handler) handle(ctx context.Context, c *Client, raw []byte, pings chan<- struct{}) {
	var msg ClientMessage
	if err := json.Unmarshal(raw, &msg); err != nil || msg.V != Version {
		h.replyError(c, httpx.CodeValidationFailed)
		return
	}
	switch msg.Type {
	case TypePing:
		select {
		case pings <- struct{}{}:
		default:
		}
		h.cfg.Hub.Reply(c, TypePong, PongData{ServerTime: h.cfg.Clock().UTC()})
	case TypeSubscribe:
		var data SubscribeData
		if err := strictDecode(msg.Data, &data); err != nil || data.HallID == "" {
			h.replyError(c, httpx.CodeValidationFailed)
			return
		}
		if err := h.cfg.Hub.Subscribe(ctx, c, data.HallID, h.cfg.Snapshotter); err != nil {
			status, body := httpx.Classify(err)
			if status == http.StatusInternalServerError {
				h.cfg.Logger.Error("ws subscribe failed", "err", err, "hall_id", data.HallID)
			}
			h.replyError(c, body.Error.Code)
		}
	case TypeEcho:
		if h.cfg.EchoDisabled {
			h.replyError(c, httpx.CodeValidationFailed)
			return
		}
		var data EchoRequest
		if err := strictDecode(msg.Data, &data); err != nil || len(data.Payload) == 0 || len(data.Payload) > MaxEchoPayload {
			h.replyError(c, httpx.CodeValidationFailed)
			return
		}
		hallID := c.HallID()
		if hallID == "" {
			h.replyError(c, httpx.CodeValidationFailed)
			return
		}
		h.cfg.Hub.Publish(c.VenueID, hallID, TypeEcho, EchoData{Payload: data.Payload, FromStaffID: c.StaffID})
	default:
		h.replyError(c, httpx.CodeValidationFailed)
	}
}

func (h *Handler) replyError(c *Client, code string) {
	h.cfg.Hub.Reply(c, TypeError, ErrorData{Code: code, Message: httpx.Message(code)})
}

func strictDecode(raw json.RawMessage, dst any) error {
	if len(raw) == 0 {
		raw = json.RawMessage(`{}`)
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("decode ws data: %w", err)
	}
	return nil
}
