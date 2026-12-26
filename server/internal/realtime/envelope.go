// Package realtime is the WebSocket side of tech.md §9: one envelope format, rooms per hall,
// a monotonic seq per room and the state snapshot on subscribe.
package realtime

import (
	"encoding/json"
	"time"

	"shisha/server/internal/domain"
)

// Version is the envelope version; a client message with another v is rejected.
const Version = 1

// Message types of tech.md §9 (v3 adds echo in both directions).
const (
	TypeSubscribe = "subscribe"
	TypePing      = "ping"
	TypeEcho      = "echo"

	TypeStateSnapshot     = "state.snapshot"
	TypeHookahStarted     = "hookah.started"
	TypeHookahTransferred = "hookah.transferred"
	TypeHookahExpired     = "hookah.expired"
	TypeHookahFinished    = "hookah.finished"
	TypeServiceDue        = "service.due"
	TypeServiceClaimed    = "service.claimed"
	TypeServiceConfirmed  = "service.confirmed"
	TypeServiceMissed     = "service.missed"
	TypeServiceUnclaimed  = "service.unclaimed"
	TypePlanUpdated       = "plan.updated"
	TypeLayoutUpdated     = "layout.updated"
	TypeStaffUpdated      = "staff.updated"
	TypePong              = "pong"
	TypeError             = "error"
)

// Envelope is the one format of every server message. HallID is null until the connection subscribes.
type Envelope struct {
	V       int             `json:"v"`
	Type    string          `json:"type"`
	Seq     int64           `json:"seq"`
	TS      time.Time       `json:"ts"`
	VenueID string          `json:"venue_id"`
	HallID  *string         `json:"hall_id"`
	Data    json.RawMessage `json:"data"`
}

// ClientMessage is what a client sends: {v, type, data}. Other envelope fields are ignored (tech.md §9 v3).
type ClientMessage struct {
	V    int             `json:"v"`
	Type string          `json:"type"`
	Data json.RawMessage `json:"data"`
}

// Client → server payloads.
type (
	SubscribeData struct {
		HallID string `json:"hall_id"`
	}
	PingData    struct{}
	EchoRequest struct {
		Payload json.RawMessage `json:"payload"`
	}
)

// Server → client payloads, one per type of tech.md §9.
type (
	HookahStartedData struct {
		Hookah domain.Hookah         `json:"hookah"`
		Events []domain.ServiceEvent `json:"events"`
		Status domain.Status         `json:"status"`
	}
	HookahTransferredData struct {
		HookahID     string        `json:"hookah_id"`
		FromObjectID string        `json:"from_object_id"`
		ToObjectID   string        `json:"to_object_id"`
		MovedBy      string        `json:"moved_by"`
		Status       domain.Status `json:"status"`
	}
	HookahExpiredData struct {
		HookahID string        `json:"hookah_id"`
		ObjectID string        `json:"object_id"`
		Status   domain.Status `json:"status"`
	}
	HookahFinishedData struct {
		HookahID   string              `json:"hookah_id"`
		ObjectID   string              `json:"object_id"`
		Reason     domain.FinishReason `json:"reason"`
		FinishedBy string              `json:"finished_by"`
	}
	ServiceDueData struct {
		Event       domain.ServiceEvent `json:"event"`
		HookahID    string              `json:"hookah_id"`
		ObjectID    string              `json:"object_id"`
		ObjectLabel string              `json:"object_label"`
		Status      domain.Status       `json:"status"`
	}
	ServiceClaimedData struct {
		EventID       string    `json:"event_id"`
		HookahID      string    `json:"hookah_id"`
		ClaimedBy     string    `json:"claimed_by"`
		ClaimedByName string    `json:"claimed_by_name"`
		ClaimedAt     time.Time `json:"claimed_at"`
	}
	ServiceConfirmedData struct {
		EventID         string        `json:"event_id"`
		HookahID        string        `json:"hookah_id"`
		ConfirmedBy     string        `json:"confirmed_by"`
		ConfirmedByName string        `json:"confirmed_by_name"`
		ConfirmedAt     time.Time     `json:"confirmed_at"`
		ConfirmedEarly  bool          `json:"confirmed_early"`
		Status          domain.Status `json:"status"`
	}
	ServiceMissedData struct {
		EventID  string        `json:"event_id"`
		HookahID string        `json:"hookah_id"`
		ObjectID string        `json:"object_id"`
		Status   domain.Status `json:"status"`
	}
	// ServiceUnclaimedData undoes a service.claimed (tech.md §9 v13, P3/P4): a shift ending or a stale
	// claim expiring both clear claimed_by without changing the event's state or the object's status.
	ServiceUnclaimedData struct {
		EventID  string `json:"event_id"`
		HookahID string `json:"hookah_id"`
	}
	PlanUpdatedData struct {
		Plan domain.Plan `json:"plan"`
	}
	// LayoutUpdatedData carries every live object of the hall after the change and the hall itself
	// (tech.md §9 v5): the client replaces its list, so removals and a new field size arrive too.
	LayoutUpdatedData struct {
		HallID  string              `json:"hall_id"`
		Hall    domain.Hall         `json:"hall"`
		Objects []domain.HallObject `json:"objects"`
	}
	// StaffUpdatedData tells the member's own devices to read GET /me again (tech.md §9 v14). It names
	// the member and nothing else: the whole hall hears it, and a role or a block is not its business.
	StaffUpdatedData struct {
		StaffID string `json:"staff_id"`
	}
	PongData struct {
		ServerTime time.Time `json:"server_time"`
	}
	ErrorData struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	EchoData struct {
		Payload     json.RawMessage `json:"payload"`
		FromStaffID string          `json:"from_staff_id"`
	}
)
