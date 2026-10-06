package domain_test

import (
	"testing"
	"time"

	"pgregory.net/rapid"

	"shisha/server/internal/domain"
)

var eventStates = []domain.EventState{
	domain.EventPending, domain.EventDue, domain.EventConfirmed, domain.EventMissed, domain.EventCancelled,
}

func drawStatusInput(t *rapid.T, state domain.HookahState) domain.StatusInput {
	now := time.Unix(rapid.Int64Range(1_700_000_000, 1_900_000_000).Draw(t, "now"), 0).UTC()
	n := rapid.IntRange(0, 12).Draw(t, "events")
	h := &domain.StatusHookah{State: state}
	for i := 0; i < n; i++ {
		h.Events = append(h.Events, domain.StatusEvent{
			State: rapid.SampledFrom(eventStates).Draw(t, "state"),
			DueAt: now.Add(time.Duration(rapid.IntRange(-7200, 7200).Draw(t, "due_offset")) * time.Second),
		})
	}
	return domain.StatusInput{
		Hookah:     h,
		Now:        now,
		WarnBefore: time.Duration(rapid.IntRange(0, 300).Draw(t, "warn")) * time.Second,
		Grace:      time.Duration(rapid.IntRange(30, 900).Draw(t, "grace")) * time.Second,
	}
}

// tech.md §13 item 4: TableStatus never says free while a hookah is live.
func TestTableStatusIsNeverFreeForALiveHookah(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		state := rapid.SampledFrom([]domain.HookahState{domain.HookahActive, domain.HookahExpired}).Draw(t, "hookah_state")
		if got := domain.TableStatus(drawStatusInput(t, state)); got == domain.StatusFree {
			t.Fatalf("live %s hookah reported free", state)
		}
	})
}

func TestTableStatusOfAnExpiredHookahIsAlwaysRed(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		if got := domain.TableStatus(drawStatusInput(t, domain.HookahExpired)); got != domain.StatusRed {
			t.Fatalf("expired hookah reported %s", got)
		}
	})
}

func TestTableStatusOfAFinishedHookahIsAlwaysFree(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		if got := domain.TableStatus(drawStatusInput(t, domain.HookahFinished)); got != domain.StatusFree {
			t.Fatalf("finished hookah reported %s", got)
		}
	})
}

// The thresholds come from the hookah's own plan: the same due event is yellow under a long grace
// and red under a short one.
func TestHookahStatusUsesThePlanItRunsOn(t *testing.T) {
	now := time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)
	h := domain.Hookah{State: domain.HookahActive, Events: []domain.ServiceEvent{
		{State: domain.EventDue, DueAt: now.Add(-90 * time.Second)},
	}}
	long := domain.DefaultPlan()
	long.GraceSec = 120
	short := domain.DefaultPlan()
	short.GraceSec = 60
	if got := domain.HookahStatus(h.WithPlan(long), now); got != domain.StatusYellow {
		t.Fatalf("grace 120: got %s, want yellow", got)
	}
	if got := domain.HookahStatus(h.WithPlan(short), now); got != domain.StatusRed {
		t.Fatalf("grace 60: got %s, want red", got)
	}
}

func TestTableStatusWithoutAHookahIsFree(t *testing.T) {
	if got := domain.TableStatus(domain.StatusInput{Now: time.Now()}); got != domain.StatusFree {
		t.Fatalf("empty object reported %s", got)
	}
}
