// Package domain holds the pure rules of the hookah timer and the wire types of tech.md §11.
// It never touches the database, HTTP or the wall clock: time always arrives as an argument.
package domain

import (
	"encoding/json"
	"fmt"
	"time"
)

// Role is a staff role (tech.md §11 Role).
type Role string

// Roles of the closed list in tech.md §6 staff.role.
const (
	RoleOwner  Role = "owner"
	RoleAdmin  Role = "admin"
	RoleMaster Role = "master"
)

// Valid reports whether r is one of the listed roles.
func (r Role) Valid() bool {
	switch r {
	case RoleOwner, RoleAdmin, RoleMaster:
		return true
	}
	return false
}

// Theme is the interface theme a staff member picked (tech.md §11 Theme).
type Theme string

// Themes of tech.md §6 staff.theme.
const (
	ThemeDark  Theme = "dark"
	ThemeLight Theme = "light"
)

// Valid reports whether t is one of the listed themes.
func (t Theme) Valid() bool {
	switch t {
	case ThemeDark, ThemeLight:
		return true
	}
	return false
}

// ObjectKind separates the three objects on a hall map (tech.md §6 tables.kind).
type ObjectKind string

// Object kinds. Only tables and bar seats hold a hookah.
const (
	ObjectTable     ObjectKind = "table"
	ObjectBarSeat   ObjectKind = "bar_seat"
	ObjectPartition ObjectKind = "partition"
)

// Valid reports whether k is one of the listed kinds.
func (k ObjectKind) Valid() bool {
	switch k {
	case ObjectTable, ObjectBarSeat, ObjectPartition:
		return true
	}
	return false
}

// Serviceable reports whether a hookah may run on an object of this kind.
// A partition never holds one (tech.md §7 "Перегородка не обслуживается").
func (k ObjectKind) Serviceable() bool {
	return k == ObjectTable || k == ObjectBarSeat
}

// Shape is the outline of a hall object.
type Shape string

// Shapes of tech.md §6 tables.shape.
const (
	ShapeRect   Shape = "rect"
	ShapeCircle Shape = "circle"
)

// Valid reports whether s is one of the listed shapes.
func (s Shape) Valid() bool {
	switch s {
	case ShapeRect, ShapeCircle:
		return true
	}
	return false
}

// Status is the color of an object on the map, TableStatus in tech.md §11.
// The Go name differs because tech.md §7 reserves domain.TableStatus for the function
// that computes it, and Go does not allow a type and a function with one name.
type Status string

// Statuses of tech.md §7 "Статус стола".
const (
	StatusFree   Status = "free"
	StatusGreen  Status = "green"
	StatusYellow Status = "yellow"
	StatusRed    Status = "red"
)

// Valid reports whether s is one of the listed statuses.
func (s Status) Valid() bool {
	switch s {
	case StatusFree, StatusGreen, StatusYellow, StatusRed:
		return true
	}
	return false
}

// HookahState is the lifecycle state of a hookah (tech.md §6 hookahs.state).
type HookahState string

// Hookah states.
const (
	HookahActive   HookahState = "active"
	HookahExpired  HookahState = "expired"
	HookahFinished HookahState = "finished"
)

// Valid reports whether s is one of the listed states.
func (s HookahState) Valid() bool {
	switch s {
	case HookahActive, HookahExpired, HookahFinished:
		return true
	}
	return false
}

// Live reports whether the hookah still occupies its object: active and expired do,
// finished does not (tech.md §6 hookahs_active_table_key).
func (s HookahState) Live() bool {
	return s == HookahActive || s == HookahExpired
}

// EventKind is the kind of a service event and of a plan step (tech.md §6 service_events.kind).
type EventKind string

// Event kinds.
const (
	KindCheck   EventKind = "check"
	KindShake   EventKind = "shake"
	KindReplace EventKind = "replace"
	KindBowl    EventKind = "bowl"
	KindExpire  EventKind = "expire"
	KindCustom  EventKind = "custom"
)

// Valid reports whether k is one of the listed kinds.
func (k EventKind) Valid() bool {
	switch k {
	case KindCheck, KindShake, KindReplace, KindBowl, KindExpire, KindCustom:
		return true
	}
	return false
}

// EventState is the state of a service event (tech.md §6 service_events.state).
type EventState string

// Event states.
const (
	EventPending   EventState = "pending"
	EventDue       EventState = "due"
	EventConfirmed EventState = "confirmed"
	EventMissed    EventState = "missed"
	EventCancelled EventState = "cancelled"
)

// Valid reports whether s is one of the listed states.
func (s EventState) Valid() bool {
	switch s {
	case EventPending, EventDue, EventConfirmed, EventMissed, EventCancelled:
		return true
	}
	return false
}

// FinishReason says why a master finished a hookah (tech.md §6 hookahs.finish_reason).
type FinishReason string

// Finish reasons.
const (
	FinishGuestLeft FinishReason = "guest_left"
	FinishReplaced  FinishReason = "replaced"
	FinishMistake   FinishReason = "mistake"
	FinishShiftEnd  FinishReason = "shift_end"
)

// Valid reports whether r is one of the listed reasons.
func (r FinishReason) Valid() bool {
	switch r {
	case FinishGuestLeft, FinishReplaced, FinishMistake, FinishShiftEnd:
		return true
	}
	return false
}

// Staff is a member of a venue as the API shows it (tech.md §11 Staff).
type Staff struct {
	ID          string `json:"id"`
	VenueID     string `json:"venue_id"`
	DisplayName string `json:"display_name"`
	Role        Role   `json:"role"`
	Theme       Theme  `json:"theme"`
	// Blocked mirrors blocked_at is not null.
	Blocked bool `json:"blocked"`
	// Confirmed mirrors confirmed_at is not null (tech.md §7 v13, P10): a new master from POST /join
	// that did not match an existing one waits here before they may mutate the hall.
	Confirmed bool `json:"confirmed"`
	// MergedInto is the staff id this record was folded into (tech.md §7 v13, P10), null until then.
	MergedInto *string `json:"merged_into"`
	// MergedIntoName is MergedInto's display_name, for the staff screen's badge; null alongside it.
	MergedIntoName *string `json:"merged_into_name"`
	// OnShift and ShiftStartedAt answer GET /me's "is my shift open" question (tech.md §7 v13, P2): a
	// cold start otherwise has no way to know before the member taps a button themselves.
	OnShift        bool       `json:"on_shift"`
	ShiftStartedAt *time.Time `json:"shift_started_at"`
}

// Venue is the public part of a venue (tech.md §11 Venue).
type Venue struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	JoinCode string `json:"join_code"`
	Timezone string `json:"timezone"`
}

// Hall is one room of a venue (tech.md §11 Hall).
type Hall struct {
	ID        string `json:"id"`
	VenueID   string `json:"venue_id"`
	Name      string `json:"name"`
	FieldW    int    `json:"field_w"`
	FieldH    int    `json:"field_h"`
	SortOrder int    `json:"sort_order"`
}

// Me is the GET /me response (tech.md §11 Me).
type Me struct {
	Staff Staff  `json:"staff"`
	Venue Venue  `json:"venue"`
	Halls []Hall `json:"halls"`
}

// MarshalJSON encodes a nil Halls as [] so clients never branch on null lists.
func (m Me) MarshalJSON() ([]byte, error) {
	type wire Me
	w := wire(m)
	w.Halls = nonNil(w.Halls)
	return marshalWire("me", w)
}

// AccountSession answers POST /auth/register and POST /auth/login (tech.md §11 v4).
type AccountSession struct {
	AccessToken string `json:"access_token"`
	Venue       Venue  `json:"venue"`
}

// JoinSession answers POST /join (tech.md §11 v4).
type JoinSession struct {
	AccessToken string `json:"access_token"`
	Venue       Venue  `json:"venue"`
	Halls       []Hall `json:"halls"`
}

// MarshalJSON encodes a nil Halls as [].
func (j JoinSession) MarshalJSON() ([]byte, error) {
	type wire JoinSession
	w := wire(j)
	w.Halls = nonNil(w.Halls)
	return marshalWire("join session", w)
}

// AccessToken answers POST /auth/refresh (tech.md §11 v4).
type AccessToken struct {
	AccessToken string `json:"access_token"`
}

// JoinCode answers POST /venues/current/rotate-code (tech.md §11 v4).
type JoinCode struct {
	JoinCode string `json:"join_code"`
}

// PushKeys are the encryption keys of a Web Push subscription.
type PushKeys struct {
	P256dh string `json:"p256dh"`
	Auth   string `json:"auth"`
}

// PushSubscriptionInput is the body of POST /push/subscriptions (tech.md §11 v4). Standalone is a
// pointer so a missing field is told apart from false.
type PushSubscriptionInput struct {
	Endpoint   string   `json:"endpoint"`
	Keys       PushKeys `json:"keys"`
	Standalone *bool    `json:"standalone"`
}

// PushState answers GET /push/subscriptions/current (tech.md §11 v7). LastSentAt is null until the push
// service took a push for this session.
type PushState struct {
	Subscribed bool       `json:"subscribed"`
	LastSentAt *time.Time `json:"last_sent_at"`
}

// StaffSession is one entry of GET /staff/{staff_id}/sessions (tech.md §11 v13, T6): a device, without
// its refresh token hash.
type StaffSession struct {
	ID         string    `json:"id"`
	UserAgent  *string   `json:"user_agent"`
	CreatedAt  time.Time `json:"created_at"`
	LastSeenAt time.Time `json:"last_seen_at"`
}

// HallObject is a table, bar seat or partition on a hall map (tech.md §11 HallObject).
type HallObject struct {
	ID       string     `json:"id"`
	HallID   string     `json:"hall_id"`
	Kind     ObjectKind `json:"kind"`
	Label    string     `json:"label"`
	Shape    Shape      `json:"shape"`
	X        int        `json:"x"`
	Y        int        `json:"y"`
	W        int        `json:"w"`
	H        int        `json:"h"`
	Rotation int        `json:"rotation"`
	Seats    int        `json:"seats"`
}

// ServiceEvent is one materialized task of a hookah (tech.md §11 ServiceEvent).
// Nullable columns are pointers and encode as JSON null, never as a missing key.
type ServiceEvent struct {
	ID              string     `json:"id"`
	HookahID        string     `json:"hookah_id"`
	Seq             int        `json:"seq"`
	Kind            EventKind  `json:"kind"`
	Title           string     `json:"title"`
	DueAt           time.Time  `json:"due_at"`
	State           EventState `json:"state"`
	ClaimedBy       *string    `json:"claimed_by"`
	ClaimedByName   *string    `json:"claimed_by_name"`
	ClaimedAt       *time.Time `json:"claimed_at"`
	ConfirmedBy     *string    `json:"confirmed_by"`
	ConfirmedByName *string    `json:"confirmed_by_name"`
	ConfirmedAt     *time.Time `json:"confirmed_at"`
	ConfirmedEarly  bool       `json:"confirmed_early"`
}

// Hookah is a hookah with its full event list (tech.md §11 Hookah).
type Hookah struct {
	ID            string      `json:"id"`
	ObjectID      string      `json:"object_id"`
	HallID        string      `json:"hall_id"`
	State         HookahState `json:"state"`
	StartedAt     time.Time   `json:"started_at"`
	ExpiresAt     time.Time   `json:"expires_at"`
	FinishedAt    *time.Time  `json:"finished_at"`
	StartedBy     string      `json:"started_by"`
	StartedByName string      `json:"started_by_name"`
	// StartedOffsetSec is how far started_at was backdated by "2 мин назад" / "5 мин назад" (tech.md
	// §7 v13, P8); 0 for "Сейчас".
	StartedOffsetSec int    `json:"started_offset_sec"`
	Status           Status `json:"status"`
	// WarnBeforeSec and GraceSec repeat the hookah's plan_snapshot (tech.md §11 v6): the client
	// recomputes the status between messages with the plan the hookah runs on.
	WarnBeforeSec int            `json:"warn_before_sec"`
	GraceSec      int            `json:"grace_sec"`
	Events        []ServiceEvent `json:"events"`
}

// MarshalJSON encodes a nil Events as [].
func (h Hookah) MarshalJSON() ([]byte, error) {
	type wire Hookah
	w := wire(h)
	w.Events = nonNil(w.Events)
	return marshalWire("hookah", w)
}

// StaffOnline is one entry of HallState.staff_online.
type StaffOnline struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name"`
}

// HallState is the GET /halls/{hall_id}/state response and the data of state.snapshot
// (tech.md §11 HallState).
type HallState struct {
	ServerTime time.Time `json:"server_time"`
	Hall       Hall      `json:"hall"`
	Plan       Plan      `json:"plan"`
	// Objects excludes archived objects and includes partitions.
	Objects []HallObject `json:"objects"`
	// Hookahs holds only active and expired hookahs, each with all its events.
	Hookahs     []Hookah      `json:"hookahs"`
	StaffOnline []StaffOnline `json:"staff_online"`
}

// MarshalJSON encodes nil lists as [].
func (s HallState) MarshalJSON() ([]byte, error) {
	type wire HallState
	w := wire(s)
	w.Objects = nonNil(w.Objects)
	w.Hookahs = nonNil(w.Hookahs)
	w.StaffOnline = nonNil(w.StaffOnline)
	return marshalWire("hall state", w)
}

// nonNil turns a nil slice into an empty one. The wire contract has no nullable lists,
// and a zero-value struct or an empty query result must not leak null to the client.
func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

func marshalWire(name string, v any) ([]byte, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, fmt.Errorf("marshal %s: %w", name, err)
	}
	return b, nil
}
