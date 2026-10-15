package domain

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
)

// Field names of the hookah requests in details.fields (tech.md §8 v6, v13).
const (
	FieldIdempotencyKey   = "idempotency_key"
	FieldToObjectID       = "to_object_id"
	FieldReason           = "reason"
	FieldStartedOffsetSec = "started_offset_sec"
)

// MaxStartedOffsetSec is the backdate limit of tech.md §7 v13 (P8): ten minutes, so a shift cannot
// be hidden behind it.
const MaxStartedOffsetSec = 600

// errPlanBroken marks a stored venue plan that fails the checks of tech.md §7. It is deliberately not
// ErrPlanInvalid: a master who starts a hookah cannot fix the plan, so the request answers internal.
var errPlanBroken = errors.New("venue plan breaks the plan rules")

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// IdempotencyKey checks the Idempotency-Key header of a start and returns it in the canonical lowercase
// form stored in hookahs.idempotency_key (tech.md §6 v6), so a retry in another case finds the same row.
func IdempotencyKey(raw string) (string, error) {
	f := Fields{}
	key := f.pattern(FieldIdempotencyKey, strings.TrimSpace(raw), uuidPattern)
	if err := f.Err(); err != nil {
		return "", err
	}
	return strings.ToLower(key), nil
}

// HookahSchedule is what a start writes: the moment, the lifetime and every event of the plan.
type HookahSchedule struct {
	StartedAt        time.Time
	StartedOffsetSec int
	ExpiresAt        time.Time
	Events           []PlannedEvent
}

// ScheduleHookah plans a hookah started at now under plan, backdated by offsetSec (tech.md §7 v6, v13
// P8). now is cut to microseconds, the precision of timestamptz, so the answer to the start equals
// every later read of the same row. offsetSec must already be within [0, MaxStartedOffsetSec]; the
// handler validates it with StartHookahInput.Check before this runs.
func ScheduleHookah(plan Plan, now time.Time, offsetSec int) (HookahSchedule, error) {
	if err := ValidatePlan(plan); err != nil {
		return HookahSchedule{}, fmt.Errorf("%w: %s", errPlanBroken, err.Error())
	}
	started := now.Add(-time.Duration(offsetSec) * time.Second).UTC().Truncate(time.Microsecond)
	return HookahSchedule{
		StartedAt:        started,
		StartedOffsetSec: offsetSec,
		ExpiresAt:        started.Add(ExpireOffset(plan)),
		Events:           MaterializePlan(plan, started),
	}, nil
}

// StartHookahInput is the body of POST /objects/{object_id}/hookah (tech.md §11 v13). A client that
// sends nothing starts "Сейчас": the zero value already means no backdate.
type StartHookahInput struct {
	StartedOffsetSec *int `json:"started_offset_sec"`
}

// Check returns the offset in seconds, 0 when absent, or validation_failed outside the range of
// tech.md §7 v13.
func (in StartHookahInput) Check() (int, error) {
	if in.StartedOffsetSec == nil {
		return 0, nil
	}
	v := *in.StartedOffsetSec
	if v < 0 || v > MaxStartedOffsetSec {
		return 0, &ValidationError{Fields: map[string]string{FieldStartedOffsetSec: ReasonRange}}
	}
	return v, nil
}

// WithPlan copies the status thresholds of the plan a hookah runs on into it (tech.md §11 v6).
func (h Hookah) WithPlan(p Plan) Hookah {
	h.WarnBeforeSec = p.WarnBeforeSec
	h.GraceSec = p.GraceSec
	return h
}

// Target is an object a hookah starts on or moves to, as the service read it.
type Target struct {
	ID       string
	HallID   string
	Kind     ObjectKind
	Archived bool
}

// CheckTarget lets a hookah onto a live table or bar seat. An archived object is gone for the API
// (tech.md §8 v5), a partition never holds a hookah (§7). A live hookah already standing there is left
// to the unique index, which also holds under concurrent starts.
func CheckTarget(t Target) error {
	if t.Archived {
		return fmt.Errorf("object %s is archived: %w", t.ID, ErrNotFound)
	}
	if !t.Kind.Serviceable() {
		return fmt.Errorf("object %s is a %s: %w", t.ID, t.Kind, ErrPartitionNotServiceable)
	}
	return nil
}

// CheckNotFinished refuses any action on a finished hookah (tech.md §8 hookah_finished).
func CheckNotFinished(id string, state HookahState) error {
	if state == HookahFinished {
		return fmt.Errorf("hookah %s: %w", id, ErrHookahFinished)
	}
	return nil
}

// DecideTransfer applies the transfer rules of tech.md §8 v6 to a live hookah standing on fromObject.
// stay is true when the target is where the hookah already stands: the answer is the hookah as it is,
// so a retry after a lost answer changes nothing.
func DecideTransfer(fromObject string, to Target) (stay bool, err error) {
	if to.ID == fromObject {
		return true, nil
	}
	return false, CheckTarget(to)
}

// OccupiedError is table_occupied with the id of the busy object in details.table_id (tech.md §8 v6).
type OccupiedError struct {
	TableID string
}

func (e *OccupiedError) Error() string { return fmt.Sprintf("%s: %s", ErrTableOccupied, e.TableID) }

func (e *OccupiedError) Unwrap() error { return ErrTableOccupied }

// TransferInput is the body of POST /hookahs/{id}/transfer (tech.md §11 v6).
type TransferInput struct {
	ToObjectID *string `json:"to_object_id"`
}

// Check returns the target id or validation_failed with to_object_id required.
func (in TransferInput) Check() (string, error) {
	if in.ToObjectID == nil || strings.TrimSpace(*in.ToObjectID) == "" {
		return "", &ValidationError{Fields: map[string]string{FieldToObjectID: ReasonRequired}}
	}
	return strings.TrimSpace(*in.ToObjectID), nil
}

// FinishInput is the body of POST /hookahs/{id}/finish (tech.md §11 v6).
type FinishInput struct {
	Reason *FinishReason `json:"reason"`
}

// Check returns the reason or validation_failed: required when missing, format outside the list.
func (in FinishInput) Check() (FinishReason, error) {
	switch {
	case in.Reason == nil:
		return "", &ValidationError{Fields: map[string]string{FieldReason: ReasonRequired}}
	case !in.Reason.Valid():
		return "", &ValidationError{Fields: map[string]string{FieldReason: ReasonFormat}}
	}
	return *in.Reason, nil
}
