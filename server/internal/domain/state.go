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

// Ref is the part of an event the claim and confirm rules look at.
func (e ServiceEvent) Ref() EventRef {
	return EventRef{ID: e.ID, Seq: e.Seq, Kind: e.Kind, State: e.State, DueAt: e.DueAt}
}

// ConfirmDecision says what a confirmation does. Done means the event is already confirmed: the answer is
// the event as it stands, with no write and no WS event. Otherwise the event confirms, early or on time.
type ConfirmDecision struct {
	Done  bool
	Early bool
}

// DecideConfirm applies the confirmation rules of tech.md §7 v7 to an event of a hookah:
// a finished hookah refuses with ErrHookahFinished; a confirmed event answers as it is, so the loser of a
// race and a retry after a lost answer get the same; an expire event never confirms, since the answer to
// an expired hookah is a finish or a replacement; a due event confirms; a pending event confirms early
// only when it is the nearest pending event of its kind; anything else is ErrEventNotActionable.
// The race of two masters on one event is settled by the conditional UPDATE, not here.
func DecideConfirm(hookah HookahState, target EventRef, events []EventRef) (ConfirmDecision, error) {
	if hookah == HookahFinished {
		return ConfirmDecision{}, fmt.Errorf("confirm event %s: %w", target.ID, ErrHookahFinished)
	}
	if target.State == EventConfirmed {
		return ConfirmDecision{Done: true}, nil
	}
	if target.Kind == KindExpire {
		return ConfirmDecision{}, fmt.Errorf("confirm expire event %s: %w", target.ID, ErrEventNotActionable)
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

// DecideClaim applies the claim rules of tech.md §7 v7. take is true when the event is pending or due and
// nobody took it yet: the first taker stays. A taken or confirmed event answers as it is, with no write
// and no WS event. Missed and cancelled events are ErrEventNotActionable, a finished hookah
// ErrHookahFinished. The expire event of an expired hookah may be taken: its master replaces or finishes it.
func DecideClaim(hookah HookahState, target EventRef, claimed bool) (take bool, err error) {
	if hookah == HookahFinished {
		return false, fmt.Errorf("claim event %s: %w", target.ID, ErrHookahFinished)
	}
	switch target.State {
	case EventPending, EventDue:
		return !claimed, nil
	case EventConfirmed:
		return false, nil
	}
	return false, fmt.Errorf("claim event %s in state %s: %w", target.ID, target.State, ErrEventNotActionable)
}
