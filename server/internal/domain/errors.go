package domain

import (
	"errors"
	"fmt"
	"sort"
	"strings"
)

// Sentinel errors mirror the closed error-code list of tech.md §8.
// The HTTP layer maps them with errors.Is; nothing else decides status codes.
var (
	ErrValidation              = errors.New("validation failed")
	ErrUnauthorized            = errors.New("unauthorized")
	ErrForbidden               = errors.New("forbidden")
	ErrNotFound                = errors.New("not found")
	ErrInvalidJoinCode         = errors.New("invalid join code")
	ErrRateLimited             = errors.New("rate limited")
	ErrTableOccupied           = errors.New("table occupied")
	ErrTableBusy               = errors.New("table busy")
	ErrPartitionNotServiceable = errors.New("partition not serviceable")
	ErrHookahFinished          = errors.New("hookah finished")
	ErrEventNotActionable      = errors.New("event not actionable")
	ErrPlanInvalid             = errors.New("plan invalid")
	ErrPushSubscriptionInvalid = errors.New("push subscription invalid")
	ErrStaffPending            = errors.New("staff pending confirmation")
)

// ValidationError carries per-field reasons for details.fields.
type ValidationError struct {
	Fields map[string]string
}

func (e *ValidationError) Error() string {
	keys := make([]string, 0, len(e.Fields))
	for k := range e.Fields {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, k+": "+e.Fields[k])
	}
	return fmt.Sprintf("%s: %s", ErrValidation, strings.Join(parts, ", "))
}

func (e *ValidationError) Unwrap() error { return ErrValidation }

// RateLimitError carries details.retry_after_sec.
type RateLimitError struct {
	RetryAfterSec int
}

func (e *RateLimitError) Error() string {
	return fmt.Sprintf("%s: retry after %ds", ErrRateLimited, e.RetryAfterSec)
}

func (e *RateLimitError) Unwrap() error { return ErrRateLimited }

// PlanError carries details.reason and details.field for plan_invalid (tech.md §8 v8).
type PlanError struct {
	Reason string
	Field  string
}

func (e *PlanError) Error() string {
	return fmt.Sprintf("%s: %s at %s", ErrPlanInvalid, e.Reason, e.Field)
}

func (e *PlanError) Unwrap() error { return ErrPlanInvalid }
