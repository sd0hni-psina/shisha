package domain_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"pgregory.net/rapid"

	"shisha/server/internal/domain"
)

func fields(t *testing.T, err error) map[string]string {
	t.Helper()
	var ve *domain.ValidationError
	require.ErrorAs(t, err, &ve)
	return ve.Fields
}

// tech.md §8 v6: the key is a UUID in any case, stored lowercase so a retry finds its row.
func TestIdempotencyKey(t *testing.T) {
	cases := []struct {
		name   string
		raw    string
		want   string
		reason string
	}{
		{"a lowercase uuid passes as is", "2f1c7a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b", "2f1c7a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b", ""},
		{"an uppercase uuid becomes lowercase", "2F1C7A9E-3B4D-4E5F-8A6B-7C8D9E0F1A2B", "2f1c7a9e-3b4d-4e5f-8a6b-7c8d9e0f1a2b", ""},
		{"a missing header is required", "", "", domain.ReasonRequired},
		{"spaces alone are required", "   ", "", domain.ReasonRequired},
		{"a uuid without dashes is a format error", "2f1c7a9e3b4d4e5f8a6b7c8d9e0f1a2b", "", domain.ReasonFormat},
		{"any other string is a format error", "retry-1", "", domain.ReasonFormat},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := domain.IdempotencyKey(tc.raw)
			if tc.reason != "" {
				require.ErrorIs(t, err, domain.ErrValidation)
				require.Equal(t, map[string]string{domain.FieldIdempotencyKey: tc.reason}, fields(t, err))
				return
			}
			require.NoError(t, err)
			require.Equal(t, tc.want, got)
		})
	}
}

// tech.md §7 v13, P8: absent means "Сейчас", 0 to 600 seconds is accepted, anything else is a range error.
func TestStartHookahInputCheck(t *testing.T) {
	ptr := func(v int) *int { return &v }
	cases := []struct {
		name    string
		offset  *int
		want    int
		wantErr bool
	}{
		{"absent is now", nil, 0, false},
		{"zero is now", ptr(0), 0, false},
		{"two minutes", ptr(120), 120, false},
		{"the ten minute ceiling", ptr(600), 600, false},
		{"past the ceiling is a range error", ptr(601), 0, true},
		{"negative is a range error", ptr(-1), 0, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := domain.StartHookahInput{StartedOffsetSec: tc.offset}.Check()
			if tc.wantErr {
				require.ErrorIs(t, err, domain.ErrValidation)
				require.Equal(t, map[string]string{domain.FieldStartedOffsetSec: domain.ReasonRange}, fields(t, err))
				return
			}
			require.NoError(t, err)
			require.Equal(t, tc.want, got)
		})
	}
}

// tech.md §7 v6: the start takes the venue plan, cuts the time to microseconds and plans every event.
func TestScheduleHookahPlansTheWholeLifetime(t *testing.T) {
	now := time.Date(2026, 9, 23, 18, 0, 0, 123456789, time.FixedZone("Atyrau", 5*3600))
	s, err := domain.ScheduleHookah(domain.DefaultPlan(), now, 0)
	require.NoError(t, err)

	started := time.Date(2026, 9, 23, 13, 0, 0, 123456000, time.UTC)
	require.Equal(t, started, s.StartedAt)
	require.Equal(t, started.Add(80*time.Minute), s.ExpiresAt, "1:20 of the default plan")

	minutes := make([]int, len(s.Events))
	for i, e := range s.Events {
		minutes[i] = int(e.DueAt.Sub(started) / time.Minute)
	}
	require.Equal(t, []int{5, 15, 30, 45, 60, 75, 80}, minutes, "the 5, 15 and 30 minute tasks of the scenario")
}

// tech.md §7 v13, P8: a backdated start shifts started_at, expires_at and every due_at together, and
// a step whose offset is inside the backdate window materializes already in the past.
func TestScheduleHookahBackdatesStartedAtAndEveryDueAt(t *testing.T) {
	now := time.Date(2026, 9, 23, 18, 11, 0, 0, time.UTC)
	s, err := domain.ScheduleHookah(domain.DefaultPlan(), now, 360)
	require.NoError(t, err)

	require.Equal(t, 360, s.StartedOffsetSec)
	wantStarted := now.Add(-6 * time.Minute)
	require.Equal(t, wantStarted, s.StartedAt)
	require.Equal(t, wantStarted.Add(80*time.Minute), s.ExpiresAt)
	require.True(t, s.Events[0].DueAt.Before(now), "the 5-minute check backdated 6 minutes is already a minute due")
}

func TestScheduleHookahRefusesABrokenPlanAsInternal(t *testing.T) {
	p := domain.DefaultPlan()
	p.Steps = p.Steps[:1]
	_, err := domain.ScheduleHookah(p, time.Now(), 0)
	require.Error(t, err)
	require.NotErrorIs(t, err, domain.ErrPlanInvalid, "a master cannot fix the venue plan")
}

// For any valid plan the hookah expires with its last event and no event falls outside its life.
func TestScheduleHookahProperties(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		p := validPlan(t)
		now := drawStart(t).Add(time.Duration(rapid.IntRange(0, 999).Draw(t, "ns")))
		offset := rapid.IntRange(0, domain.MaxStartedOffsetSec).Draw(t, "offset_sec")
		s, err := domain.ScheduleHookah(p, now, offset)
		if err != nil {
			t.Fatalf("valid plan refused: %v", err)
		}
		if s.StartedOffsetSec != offset {
			t.Fatalf("started_offset_sec %d, want %d", s.StartedOffsetSec, offset)
		}
		wantStarted := now.Add(-time.Duration(offset) * time.Second).Truncate(time.Microsecond)
		if !s.StartedAt.Equal(wantStarted) {
			t.Fatalf("started_at %s, want %s", s.StartedAt, wantStarted)
		}
		if s.StartedAt.Nanosecond()%1000 != 0 {
			t.Fatalf("started_at %s has sub-microsecond digits", s.StartedAt)
		}
		last := s.Events[len(s.Events)-1]
		if last.Kind != domain.KindExpire || !last.DueAt.Equal(s.ExpiresAt) {
			t.Fatalf("last event %s at %s, expires at %s", last.Kind, last.DueAt, s.ExpiresAt)
		}
		for _, e := range s.Events {
			if !e.DueAt.After(s.StartedAt) || e.DueAt.After(s.ExpiresAt) {
				t.Fatalf("event %d at %s outside (%s, %s]", e.Seq, e.DueAt, s.StartedAt, s.ExpiresAt)
			}
		}
	})
}

// tech.md §17 slice 3: a bar seat behaves like a table, a partition never takes a hookah.
func TestCheckTarget(t *testing.T) {
	cases := []struct {
		name string
		t    domain.Target
		want error
	}{
		{"a table takes a hookah", domain.Target{ID: "o", Kind: domain.ObjectTable}, nil},
		{"a bar seat takes a hookah", domain.Target{ID: "o", Kind: domain.ObjectBarSeat}, nil},
		{"a partition is not serviceable", domain.Target{ID: "o", Kind: domain.ObjectPartition}, domain.ErrPartitionNotServiceable},
		{"an archived object is not found", domain.Target{ID: "o", Kind: domain.ObjectTable, Archived: true}, domain.ErrNotFound},
		{"an archived partition is not found either", domain.Target{ID: "o", Kind: domain.ObjectPartition, Archived: true}, domain.ErrNotFound},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := domain.CheckTarget(tc.t)
			if tc.want == nil {
				require.NoError(t, err)
				return
			}
			require.ErrorIs(t, err, tc.want)
		})
	}
}

func TestDecideTransfer(t *testing.T) {
	cases := []struct {
		name     string
		to       domain.Target
		wantStay bool
		want     error
	}{
		{"another table moves the hookah", domain.Target{ID: "22", Kind: domain.ObjectTable}, false, nil},
		{"a bar seat in another hall moves it too", domain.Target{ID: "Б1", HallID: "vip", Kind: domain.ObjectBarSeat}, false, nil},
		{"the object it stands on keeps it in place", domain.Target{ID: "15", Kind: domain.ObjectTable}, true, nil},
		{"a partition refuses it", domain.Target{ID: "wall", Kind: domain.ObjectPartition}, false, domain.ErrPartitionNotServiceable},
		{"an archived object is not found", domain.Target{ID: "22", Kind: domain.ObjectTable, Archived: true}, false, domain.ErrNotFound},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			stay, err := domain.DecideTransfer("15", tc.to)
			require.Equal(t, tc.wantStay, stay)
			if tc.want == nil {
				require.NoError(t, err)
				return
			}
			require.ErrorIs(t, err, tc.want)
		})
	}
}

func TestCheckNotFinished(t *testing.T) {
	require.NoError(t, domain.CheckNotFinished("h", domain.HookahActive))
	require.NoError(t, domain.CheckNotFinished("h", domain.HookahExpired), "an expired hookah still moves and finishes")
	require.ErrorIs(t, domain.CheckNotFinished("h", domain.HookahFinished), domain.ErrHookahFinished)
}

func TestTransferInput(t *testing.T) {
	id := "0f4b9c2d-1e3a-4b5c-8d6e-7f8091a2b3c4"
	got, err := domain.TransferInput{ToObjectID: &id}.Check()
	require.NoError(t, err)
	require.Equal(t, id, got)
	for _, in := range []domain.TransferInput{{}, {ToObjectID: new(string)}} {
		_, err := in.Check()
		require.Equal(t, map[string]string{domain.FieldToObjectID: domain.ReasonRequired}, fields(t, err))
	}
}

func TestFinishInput(t *testing.T) {
	for _, r := range []domain.FinishReason{domain.FinishGuestLeft, domain.FinishReplaced, domain.FinishMistake, domain.FinishShiftEnd} {
		got, err := domain.FinishInput{Reason: &r}.Check()
		require.NoError(t, err)
		require.Equal(t, r, got)
	}
	_, err := domain.FinishInput{}.Check()
	require.Equal(t, map[string]string{domain.FieldReason: domain.ReasonRequired}, fields(t, err))
	bad := domain.FinishReason("bored")
	_, err = domain.FinishInput{Reason: &bad}.Check()
	require.Equal(t, map[string]string{domain.FieldReason: domain.ReasonFormat}, fields(t, err))
}

func TestOccupiedErrorIsTableOccupied(t *testing.T) {
	err := error(&domain.OccupiedError{TableID: "o"})
	require.ErrorIs(t, err, domain.ErrTableOccupied)
}
