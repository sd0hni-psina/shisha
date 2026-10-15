package push_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/push"
)

// tech.md §7 v13 (P2): an unclaimed event reaches only masters on shift, not an owner, an admin or a
// master who ended theirs.
func TestEnqueueRoutesToOnShiftMastersOnlyWhenUnclaimed(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := pool.Exec(ctx, `update shifts set ended_at = now() where staff_id = $1`, res.Staff["Ерлан"])
	require.NoError(t, err)

	n, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	require.Equal(t, 2, n)
	require.Equal(t, map[string]string{endpoint2: "queued", endpoint3: "queued"}, statuses(ctx, t, pool, ev.EventID))
}

// tech.md §7 v13 (P4): a claimed event reaches only the claimer, on shift or not, master or not.
func TestEnqueueRoutesOnlyToTheClaimerWhenClaimed(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := pool.Exec(ctx, `update shifts set ended_at = now() where staff_id = $1`, res.Staff["Тимур"])
	require.NoError(t, err)
	claimer := res.Staff["Тимур"]

	n, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, &claimer)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	require.Equal(t, map[string]string{endpoint2: "queued"}, statuses(ctx, t, pool, ev.EventID))
}

// tech.md §7 v13 (P3): the escalation push reaches only on-shift admins, never a master and never an
// admin who is not on shift.
func TestEnqueueEscalationReachesOnlyOnShiftAdmins(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := pool.Exec(ctx, `update staff set role = 'admin' where id = $1`, res.Staff["Айгерим"])
	require.NoError(t, err)

	n, err := push.NewRepository().EnqueueEscalation(ctx, pool, ev.EventID, res.VenueID)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	require.Equal(t, map[string]string{endpoint3: "queued"}, statuses(ctx, t, pool, ev.EventID))

	_, err = pool.Exec(ctx, `update shifts set ended_at = now() where staff_id = $1`, res.Staff["Айгерим"])
	require.NoError(t, err)
	n, err = push.NewRepository().EnqueueEscalation(ctx, pool, ev.EventID, res.VenueID)
	require.NoError(t, err)
	require.Zero(t, n, "an admin off shift is not paged either")
}

// Escalation is always attempt 1 and never collides with the regular routing's own attempt 1 to the
// same admin's subscription, because a master-routed push never reaches an admin's subscription.
func TestEnqueueEscalationDoesNotDuplicateOnASecondCall(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := pool.Exec(ctx, `update staff set role = 'admin' where id = $1`, res.Staff["Айгерим"])
	require.NoError(t, err)

	first, err := push.NewRepository().EnqueueEscalation(ctx, pool, ev.EventID, res.VenueID)
	require.NoError(t, err)
	require.Equal(t, 1, first)
	second, err := push.NewRepository().EnqueueEscalation(ctx, pool, ev.EventID, res.VenueID)
	require.NoError(t, err)
	require.Zero(t, second, "the same attempt 1 row is not inserted twice")
}
