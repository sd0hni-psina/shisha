package hookah_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/hookah"
)

// tech.md §7 "Планировщик": each query is idempotent through the state change; a second run of the
// same tick finds no rows (CLAUDE.md §8 double-run test).
func TestFireDueIsIdempotent(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	repo := hookah.NewRepository()

	first, err := repo.FireDue(ctx, pool, seedNow, 200)
	require.NoError(t, err)
	require.Len(t, first, 1, "only the overdue shake of Б1")
	require.Equal(t, res.Hookahs["Б1"], first[0].HookahID)

	second, err := repo.FireDue(ctx, pool, seedNow, 200)
	require.NoError(t, err)
	require.Empty(t, second)

	var state string
	var firedAt time.Time
	require.NoError(t, pool.QueryRow(ctx, `select state, fired_at from service_events where id = $1`, first[0].EventID).Scan(&state, &firedAt))
	require.Equal(t, "due", state)
	require.True(t, firedAt.Equal(seedNow))
}

func TestFireDueLeavesFutureAndFinishedEventsAlone(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	repo := hookah.NewRepository()
	_, err := pool.Exec(ctx, `update hookahs set state = 'finished', finished_at = $2 where id = $1`, res.Hookahs["Б1"], seedNow)
	require.NoError(t, err)

	fired, err := repo.FireDue(ctx, pool, seedNow, 200)
	require.NoError(t, err)
	require.Empty(t, fired, "the finished hookah's pending event does not fire")

	// Seven minutes later the next shake of table 7 is due.
	fired, err = repo.FireDue(ctx, pool, seedNow.Add(7*time.Minute), 200)
	require.NoError(t, err)
	require.Len(t, fired, 1)
	require.Equal(t, res.Hookahs["7"], fired[0].HookahID)
}

func TestFireDueRespectsTheLimit(t *testing.T) {
	ctx := t.Context()
	pool, _ := seeded(t)
	repo := hookah.NewRepository()
	// At 1:30 every pending event of both hookahs is due.
	later := seedNow.Add(90 * time.Minute)
	first, err := repo.FireDue(ctx, pool, later, 3)
	require.NoError(t, err)
	require.Len(t, first, 3)
	rest, err := repo.FireDue(ctx, pool, later, 200)
	require.NoError(t, err)
	require.NotEmpty(t, rest)
	again, err := repo.FireDue(ctx, pool, later, 200)
	require.NoError(t, err)
	require.Empty(t, again)
}

func TestMarkMissedUsesThePlanSnapshotAndIsIdempotent(t *testing.T) {
	ctx := t.Context()
	pool, _ := seeded(t)
	repo := hookah.NewRepository()
	fired, err := repo.FireDue(ctx, pool, seedNow, 200)
	require.NoError(t, err)
	require.Len(t, fired, 1)

	// The shake fell due at 17:55; the snapshot allows 600 s, so it is missed from 18:05 on.
	missed, err := repo.MarkMissed(ctx, pool, seedNow.Add(4*time.Minute+59*time.Second))
	require.NoError(t, err)
	require.Empty(t, missed)

	// The venue plan says 60 s, but the hookah lives by its snapshot.
	_, err = pool.Exec(ctx, `update venues set service_plan = jsonb_set(service_plan, '{missed_after_sec}', '60')`)
	require.NoError(t, err)
	missed, err = repo.MarkMissed(ctx, pool, seedNow.Add(4*time.Minute+59*time.Second))
	require.NoError(t, err)
	require.Empty(t, missed)

	missed, err = repo.MarkMissed(ctx, pool, seedNow.Add(5*time.Minute))
	require.NoError(t, err)
	require.Equal(t, []hookah.EventRef{fired[0]}, missed)

	again, err := repo.MarkMissed(ctx, pool, seedNow.Add(5*time.Minute))
	require.NoError(t, err)
	require.Empty(t, again)
}

func TestMarkMissedKeepsDueEventsOfAFinishedHookahForHistory(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	repo := hookah.NewRepository()
	_, err := repo.FireDue(ctx, pool, seedNow, 200)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update hookahs set state = 'finished', finished_at = $2 where id = $1`, res.Hookahs["Б1"], seedNow)
	require.NoError(t, err)
	missed, err := repo.MarkMissed(ctx, pool, seedNow.Add(time.Hour))
	require.NoError(t, err)
	require.Empty(t, missed)
}

func TestExpireHookahsIsIdempotent(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	repo := hookah.NewRepository()

	none, err := repo.ExpireHookahs(ctx, pool, seedNow)
	require.NoError(t, err)
	require.Empty(t, none)

	// Б1 started 50 minutes before seedNow and lives 80: it expires at +30 minutes.
	expired, err := repo.ExpireHookahs(ctx, pool, seedNow.Add(30*time.Minute))
	require.NoError(t, err)
	require.Equal(t, []string{res.Hookahs["Б1"]}, expired)

	again, err := repo.ExpireHookahs(ctx, pool, seedNow.Add(30*time.Minute))
	require.NoError(t, err)
	require.Empty(t, again)

	var state string
	require.NoError(t, pool.QueryRow(ctx, `select state from hookahs where id = $1`, res.Hookahs["Б1"]).Scan(&state))
	require.Equal(t, "expired", state)
}

// tech.md §7 v7: firing an event opens its first push round.
func TestFireDueOpensTheFirstPushRound(t *testing.T) {
	ctx := t.Context()
	pool, _ := seeded(t)
	fired, err := hookah.NewRepository().FireDue(ctx, pool, seedNow, 200)
	require.NoError(t, err)
	require.Len(t, fired, 1)
	var attempts int
	var last time.Time
	require.NoError(t, pool.QueryRow(ctx, `select push_attempts, last_push_at from service_events where id = $1`, fired[0].EventID).Scan(&attempts, &last))
	require.Equal(t, 1, attempts)
	require.True(t, last.Equal(seedNow))
}

// tech.md §7 v7, query 4: a due event gets a new round every push_repeat_sec of its snapshot, up to
// push_max_attempts, and a second run of the same tick finds nothing.
func TestRepeatPushesFollowTheSnapshotAndAreIdempotent(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	repo := hookah.NewRepository()
	fired, err := repo.FireDue(ctx, pool, seedNow, 200)
	require.NoError(t, err)
	ev := fired[0].EventID

	none, err := repo.RepeatPushes(ctx, pool, seedNow.Add(119*time.Second))
	require.NoError(t, err)
	require.Empty(t, none, "push_repeat_sec is 120")

	second, err := repo.RepeatPushes(ctx, pool, seedNow.Add(120*time.Second))
	require.NoError(t, err)
	require.Equal(t, []hookah.Repeat{{EventID: ev, HookahID: res.Hookahs["Б1"], VenueID: res.VenueID, Attempt: 2}}, second)
	again, err := repo.RepeatPushes(ctx, pool, seedNow.Add(120*time.Second))
	require.NoError(t, err)
	require.Empty(t, again, "the same tick twice opens one round")

	third, err := repo.RepeatPushes(ctx, pool, seedNow.Add(240*time.Second))
	require.NoError(t, err)
	require.Len(t, third, 1)
	require.Equal(t, 3, third[0].Attempt)
	fourth, err := repo.RepeatPushes(ctx, pool, seedNow.Add(360*time.Second))
	require.NoError(t, err)
	require.Empty(t, fourth, "push_max_attempts is 3")

	// The venue plan changes nothing for a live hookah; its snapshot does.
	_, err = pool.Exec(ctx, `update venues set service_plan = jsonb_set(service_plan, '{push_max_attempts}', '9')`)
	require.NoError(t, err)
	fourth, err = repo.RepeatPushes(ctx, pool, seedNow.Add(480*time.Second))
	require.NoError(t, err)
	require.Empty(t, fourth)
	_, err = pool.Exec(ctx, `update hookahs set plan_snapshot = jsonb_set(plan_snapshot, '{push_max_attempts}', '4') where id = $1`, res.Hookahs["Б1"])
	require.NoError(t, err)
	fourth, err = repo.RepeatPushes(ctx, pool, seedNow.Add(480*time.Second))
	require.NoError(t, err)
	require.Len(t, fourth, 1)
	require.Equal(t, 4, fourth[0].Attempt)
}

// Confirmation, missed and finish stop the repeats (tech.md §7 v7).
func TestRepeatPushesStopWhenTheTaskIsSettled(t *testing.T) {
	cases := []struct {
		name   string
		settle string
	}{
		{"a confirmed task", `update service_events set state = 'confirmed', confirmed_at = now() where id = $1`},
		{"a missed task", `update service_events set state = 'missed' where id = $1`},
		{"a finished hookah", `update hookahs set state = 'finished', finished_at = now() where id = (select hookah_id from service_events where id = $1)`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			pool, _ := seeded(t)
			repo := hookah.NewRepository()
			fired, err := repo.FireDue(ctx, pool, seedNow, 200)
			require.NoError(t, err)
			_, err = pool.Exec(ctx, tc.settle, fired[0].EventID)
			require.NoError(t, err)
			none, err := repo.RepeatPushes(ctx, pool, seedNow.Add(time.Hour))
			require.NoError(t, err)
			require.Empty(t, none)
		})
	}
}

// An expired hookah reminds only of its end: its other due tasks no longer show (tech.md §7 v6).
func TestRepeatPushesOfAnExpiredHookahOnlyRemindOfItsEnd(t *testing.T) {
	ctx := t.Context()
	pool, res := seeded(t)
	repo := hookah.NewRepository()
	// At +30 minutes Б1 has lived its 80 minutes: its expire event fires and the hookah expires.
	end := seedNow.Add(30 * time.Minute)
	_, err := repo.FireDue(ctx, pool, end, 200)
	require.NoError(t, err)
	_, err = repo.ExpireHookahs(ctx, pool, end)
	require.NoError(t, err)

	all, err := repo.RepeatPushes(ctx, pool, end.Add(2*time.Minute))
	require.NoError(t, err)
	var repeats []hookah.Repeat
	for _, rep := range all {
		if rep.HookahID == res.Hookahs["Б1"] {
			repeats = append(repeats, rep)
		}
	}
	require.Len(t, repeats, 1, "table 7 is active and repeats its own tasks; Б1 only its end")
	var kind string
	require.NoError(t, pool.QueryRow(ctx, `select kind from service_events where id = $1`, repeats[0].EventID).Scan(&kind))
	require.Equal(t, "expire", kind)
}
