package domain

import (
	"fmt"
	"time"
)

// CanHookahTransition reports whether a hookah may move from one state to another (tech.md §7):
//
//	active ──expire fired──> expired ──finish──> finished
//	   └────────finish──────────────────────────> finished
func CanHookahTransition(from, to HookahState) bool {
	switch from {
	case HookahActive:
		return to == HookahExpired || to == HookahFinished
	case HookahExpired:
		return to == HookahFinished
	}
	return false
}

// CanEventTransition reports whether a service event may move from one state to another (tech.md §7):
//
//	pending ──due_at reached──> due ──confirm──> confirmed
//	   │                          └──missed_after_sec──> missed
//	   ├──confirm before due──> confirmed (confirmed_early = true)
//	   └──hookah finished──> cancelled
func CanEventTransition(from, to EventState) bool {
	switch from {
	case EventPending:
		return to == EventDue || to == EventConfirmed || to == EventCancelled
	case EventDue:
		return to == EventConfirmed || to == EventMissed
	}
	return false
}

// EventRef identifies an event among the events of one hookah.
type EventRef struct {
	ID    string
	Seq   int
	Kind  EventKind
	State EventState
	DueAt time.Time
}

// EarlyConfirmable reports whether target, a pending event, is the nearest pending event of its kind:
// the earliest due_at, ties broken by seq. Only that one may be confirmed early (tech.md §7
// "Раннее подтверждение разрешено только для ближайшего события каждого kind").
func EarlyConfirmable(target EventRef, events []EventRef) bool {
	if target.State != EventPending {
		return false
	}
	for _, e := range events {
		if e.ID == target.ID || e.Kind != target.Kind || e.State != EventPending {
			continue
		}
		if e.DueAt.Before(target.DueAt) || (e.DueAt.Equal(target.DueAt) && e.Seq < target.Seq) {
			return false
		}
	}
	return true
}

// ConfirmDecision says whether a confirmation goes through and whether it counts as early.
type ConfirmDecision struct {
	Early bool
}

// DecideConfirm applies the confirmation rules of tech.md §7 to an event of a hookah:
// a finished hookah refuses with ErrHookahFinished; a due event confirms; a pending event confirms
// early only when it is the nearest pending event of its kind; anything else is ErrEventNotActionable.
// The race of two masters on one due event is settled by the conditional UPDATE, not here.
func DecideConfirm(hookah HookahState, target EventRef, events []EventRef) (ConfirmDecision, error) {
	if hookah == HookahFinished {
		return ConfirmDecision{}, fmt.Errorf("confirm event %s: %w", target.ID, ErrHookahFinished)
	}
	switch target.State {
	case EventDue:
		return ConfirmDecision{Early: false}, nil
	case EventPending:
		if EarlyConfirmable(target, events) {
			return ConfirmDecision{Early: true}, nil
		}
	}
	return ConfirmDecision{}, fmt.Errorf("confirm event %s in state %s: %w", target.ID, target.State, ErrEventNotActionable)
}
