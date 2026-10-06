package domain

import "time"

// StatusEvent is the part of a service event that the table status depends on.
type StatusEvent struct {
	State EventState
	DueAt time.Time
}

// StatusHookah is the part of a hookah that the table status depends on.
type StatusHookah struct {
	State  HookahState
	Events []StatusEvent
}

// StatusInput is everything TableStatus reads. Hookah is nil when the object has no hookah.
// WarnBefore and Grace come from the hookah's plan_snapshot, never from the venue's current plan.
type StatusInput struct {
	Hookah     *StatusHookah
	Now        time.Time
	WarnBefore time.Duration
	Grace      time.Duration
}

// HookahStatus is TableStatus of a live hookah under the plan it runs on: its own plan_snapshot,
// never the venue's current plan (tech.md §7 "План фиксируется снапшотом").
func HookahStatus(h Hookah, plan Plan, now time.Time) Status {
	events := make([]StatusEvent, 0, len(h.Events))
	for _, e := range h.Events {
		events = append(events, StatusEvent{State: e.State, DueAt: e.DueAt})
	}
	return TableStatus(StatusInput{
		Hookah:     &StatusHookah{State: h.State, Events: events},
		Now:        now,
		WarnBefore: time.Duration(plan.WarnBeforeSec) * time.Second,
		Grace:      time.Duration(plan.GraceSec) * time.Second,
	})
}

// TableStatus computes the color of an object (tech.md §7 "Статус стола"). The first matching
// rule wins:
//
//  1. no hookah or a finished one → free;
//  2. an event in due with now >= due_at + grace → red;
//  3. the hookah is expired → red;
//  4. an event in due → yellow;
//  5. an event in pending with due_at - now <= warn_before → yellow;
//  6. otherwise → green.
//
// The client mirrors this in src/domain/status.ts; contracts/fixtures/status_cases.json keeps both in step.
func TableStatus(in StatusInput) Status {
	h := in.Hookah
	if h == nil || h.State == HookahFinished {
		return StatusFree
	}
	for _, e := range h.Events {
		if e.State == EventDue && !in.Now.Before(e.DueAt.Add(in.Grace)) {
			return StatusRed
		}
	}
	if h.State == HookahExpired {
		return StatusRed
	}
	for _, e := range h.Events {
		if e.State == EventDue {
			return StatusYellow
		}
	}
	for _, e := range h.Events {
		if e.State == EventPending && e.DueAt.Sub(in.Now) <= in.WarnBefore {
			return StatusYellow
		}
	}
	return StatusGreen
}
