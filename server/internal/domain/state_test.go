package domain_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
)

func TestHookahTransitions(t *testing.T) {
	allowed := map[[2]domain.HookahState]bool{
		{domain.HookahActive, domain.HookahExpired}:   true,
		{domain.HookahActive, domain.HookahFinished}:  true,
		{domain.HookahExpired, domain.HookahFinished}: true,
	}
	states := []domain.HookahState{domain.HookahActive, domain.HookahExpired, domain.HookahFinished}
	for _, from := range states {
		for _, to := range states {
			t.Run(string(from)+" to "+string(to), func(t *testing.T) {
				require.Equal(t, allowed[[2]domain.HookahState{from, to}], domain.CanHookahTransition(from, to))
			})
		}
	}
}

func TestEventTransitions(t *testing.T) {
	allowed := map[[2]domain.EventState]bool{
		{domain.EventPending, domain.EventDue}:       true,
		{domain.EventPending, domain.EventConfirmed}: true,
		{domain.EventPending, domain.EventCancelled}: true,
		{domain.EventDue, domain.EventConfirmed}:     true,
		{domain.EventDue, domain.EventMissed}:        true,
	}
	for _, from := range eventStates {
		for _, to := range eventStates {
			t.Run(string(from)+" to "+string(to), func(t *testing.T) {
				require.Equal(t, allowed[[2]domain.EventState{from, to}], domain.CanEventTransition(from, to))
			})
		}
	}
}

func TestDecideConfirm(t *testing.T) {
	t0 := time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)
	ev := func(id string, seq int, kind domain.EventKind, state domain.EventState, minute int) domain.EventRef {
		return domain.EventRef{ID: id, Seq: seq, Kind: kind, State: state, DueAt: t0.Add(time.Duration(minute) * time.Minute)}
	}
	events := []domain.EventRef{
		ev("check", 1, domain.KindCheck, domain.EventConfirmed, 5),
		ev("shake15", 2, domain.KindShake, domain.EventDue, 15),
		ev("replace30", 3, domain.KindReplace, domain.EventPending, 30),
		ev("shake45", 4, domain.KindShake, domain.EventPending, 45),
		ev("bowl60", 5, domain.KindBowl, domain.EventPending, 60),
		ev("shake75", 6, domain.KindShake, domain.EventPending, 75),
		ev("expire80", 7, domain.KindExpire, domain.EventPending, 80),
	}
	byID := map[string]domain.EventRef{}
	for _, e := range events {
		byID[e.ID] = e
	}

	cases := []struct {
		name      string
		hookah    domain.HookahState
		target    string
		wantEarly bool
		wantErr   error
	}{
		{"a due event confirms and is not early", domain.HookahActive, "shake15", false, nil},
		{"the nearest pending event of its kind confirms early", domain.HookahActive, "shake45", true, nil},
		{"a later pending event of the same kind is not actionable", domain.HookahActive, "shake75", false, domain.ErrEventNotActionable},
		{"the only pending replace confirms early", domain.HookahActive, "replace30", true, nil},
		{"an already confirmed event is not actionable", domain.HookahActive, "check", false, domain.ErrEventNotActionable},
		{"an expired hookah still accepts a due confirmation", domain.HookahExpired, "shake15", false, nil},
		{"a finished hookah refuses any confirmation", domain.HookahFinished, "shake15", false, domain.ErrHookahFinished},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d, err := domain.DecideConfirm(tc.hookah, byID[tc.target], events)
			if tc.wantErr != nil {
				require.ErrorIs(t, err, tc.wantErr)
				return
			}
			require.NoError(t, err)
			require.Equal(t, tc.wantEarly, d.Early)
		})
	}
}

func TestEarlyConfirmableBreaksTiesBySeq(t *testing.T) {
	due := time.Date(2026, 9, 23, 18, 30, 0, 0, time.UTC)
	a := domain.EventRef{ID: "a", Seq: 3, Kind: domain.KindCustom, State: domain.EventPending, DueAt: due}
	b := domain.EventRef{ID: "b", Seq: 4, Kind: domain.KindCustom, State: domain.EventPending, DueAt: due}
	all := []domain.EventRef{a, b}
	require.True(t, domain.EarlyConfirmable(a, all))
	require.False(t, domain.EarlyConfirmable(b, all))
}
