package scheduler_test

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
	"shisha/server/internal/hookah"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/push"
	"shisha/server/internal/realtime"
	"shisha/server/internal/scheduler"
	"shisha/server/internal/store/storetest"
	"shisha/server/seed"
)

var seedNow = time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)

type published struct {
	venueID, hallID, eventType string
	data                       []byte
	// stateSeenByOthers is the event state read on another connection at publish time.
	stateSeenByOthers string
}

// recordingBus is the Broadcaster of the tests. It reads the database from its own connection when a
// message is published, which proves the message follows the commit.
type recordingBus struct {
	mu   sync.Mutex
	pool *pgxpool.Pool
	t    *testing.T
	msgs []published
}

func (b *recordingBus) Publish(venueID, hallID, eventType string, data any) {
	raw, err := json.Marshal(data)
	require.NoError(b.t, err)
	p := published{venueID: venueID, hallID: hallID, eventType: eventType, data: raw}
	if eventType == realtime.TypeServiceDue {
		var d realtime.ServiceDueData
		require.NoError(b.t, json.Unmarshal(raw, &d))
		require.NoError(b.t, b.pool.QueryRow(context.Background(), `select state from service_events where id = $1`, d.Event.ID).Scan(&p.stateSeenByOthers))
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.msgs = append(b.msgs, p)
}

func (b *recordingBus) take() []published {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := b.msgs
	b.msgs = nil
	return out
}

func setup(t *testing.T) (*scheduler.Scheduler, *recordingBus, *pgxpool.Pool, seed.Result) {
	t.Helper()
	pool := storetest.New(t)
	res, err := seed.Run(t.Context(), pool, seed.Options{Now: seedNow})
	require.NoError(t, err)
	bus := &recordingBus{pool: pool, t: t}
	s := scheduler.New(scheduler.Config{
		Pool: pool, Hookahs: hookah.NewRepository(), Push: push.NewRepository(), Bus: bus,
		Clock: func() time.Time { return seedNow }, Tick: time.Second, Logger: slog.New(slog.DiscardHandler), Writes: &sync.Mutex{},
	})
	return s, bus, pool, res
}

func fixtureData(t *testing.T, eventType string) []byte {
	t.Helper()
	raw, err := os.ReadFile("../../../contracts/fixtures/ws_events.json")
	require.NoError(t, err)
	var fx struct {
		Envelopes []struct {
			Envelope struct {
				Type string          `json:"type"`
				Data json.RawMessage `json:"data"`
			} `json:"envelope"`
		} `json:"envelopes"`
	}
	require.NoError(t, json.Unmarshal(raw, &fx))
	for _, e := range fx.Envelopes {
		if e.Envelope.Type == eventType {
			return e.Envelope.Data
		}
	}
	t.Fatalf("fixture has no %s", eventType)
	return nil
}

func TestTickFiresDueEventsQueuesPushesAndPublishes(t *testing.T) {
	s, bus, _, res := setup(t)
	got, err := s.Tick(t.Context(), seedNow)
	require.NoError(t, err)
	// Already 5 minutes (grace_sec + escalate_after_sec of the default plan) past its deadline when
	// first fired, so it escalates the same tick it turns due.
	require.Equal(t, scheduler.TickResult{Due: 1, Queued: 3, Escalated: 1}, got)

	msgs := bus.take()
	require.Len(t, msgs, 1)
	m := msgs[0]
	require.Equal(t, realtime.TypeServiceDue, m.eventType)
	require.Equal(t, res.VenueID, m.venueID)
	require.Equal(t, res.Halls[seed.MainHall], m.hallID)
	require.Equal(t, "due", m.stateSeenByOthers, "published only after the commit")

	var data realtime.ServiceDueData
	require.NoError(t, json.Unmarshal(m.data, &data))
	require.Equal(t, "Б1", data.ObjectLabel)
	require.Equal(t, domain.EventDue, data.Event.State)
	// Fired five minutes after its deadline: past the 120 s grace, so the bar seat is red.
	require.Equal(t, domain.StatusRed, data.Status)
	httpxtest.RequireSameShape(t, fixtureData(t, realtime.TypeServiceDue), m.data)
}

// tech.md §7: a second run of the same tick finds nothing, publishes nothing, queues nothing.
func TestTickTwiceAtTheSameMomentChangesNothingMore(t *testing.T) {
	s, bus, pool, _ := setup(t)
	_, err := s.Tick(t.Context(), seedNow)
	require.NoError(t, err)
	bus.take()

	again, err := s.Tick(t.Context(), seedNow)
	require.NoError(t, err)
	require.Equal(t, scheduler.TickResult{}, again)
	require.Empty(t, bus.take())
	var deliveries int
	require.NoError(t, pool.QueryRow(t.Context(), `select count(*) from push_deliveries`).Scan(&deliveries))
	require.Equal(t, 3, deliveries)
}

func TestTickMarksMissedAndExpires(t *testing.T) {
	s, bus, _, res := setup(t)
	_, err := s.Tick(t.Context(), seedNow)
	require.NoError(t, err)
	bus.take()

	// Five minutes on the shake has waited missed_after_sec (600 s since 17:55).
	got, err := s.Tick(t.Context(), seedNow.Add(5*time.Minute))
	require.NoError(t, err)
	require.Equal(t, 1, got.Missed)
	msgs := bus.take()
	require.Len(t, msgs, 1)
	require.Equal(t, realtime.TypeServiceMissed, msgs[0].eventType)
	httpxtest.RequireSameShape(t, fixtureData(t, realtime.TypeServiceMissed), msgs[0].data)

	// At +30 minutes Б1 has lived its 80 minutes.
	got, err = s.Tick(t.Context(), seedNow.Add(30*time.Minute))
	require.NoError(t, err)
	require.Equal(t, 1, got.Expired)
	var expired []published
	for _, m := range bus.take() {
		if m.eventType == realtime.TypeHookahExpired {
			expired = append(expired, m)
		}
	}
	require.Len(t, expired, 1)
	var data realtime.HookahExpiredData
	require.NoError(t, json.Unmarshal(expired[0].data, &data))
	require.Equal(t, res.Hookahs["Б1"], data.HookahID)
	require.Equal(t, domain.StatusRed, data.Status)
	httpxtest.RequireSameShape(t, fixtureData(t, realtime.TypeHookahExpired), expired[0].data)
}

// pendingEventOf returns the id of the earliest still-pending event of a hookah.
func pendingEventOf(t *testing.T, pool *pgxpool.Pool, hookahID string) string {
	t.Helper()
	var id string
	require.NoError(t, pool.QueryRow(t.Context(),
		`select id from service_events where hookah_id = $1 and state = 'pending' order by due_at limit 1`, hookahID).Scan(&id))
	return id
}

// tech.md §7 v13 (P3): an unclaimed task escalates once it has been red longer than
// escalate_after_sec, pages no admin here (the seed has none) and never escalates twice.
func TestTickEscalatesAnUnclaimedRedTaskOnceAndIsIdempotent(t *testing.T) {
	s, bus, pool, res := setup(t)
	eventID := pendingEventOf(t, pool, res.Hookahs["7"])

	// Absorb Б1's already-overdue shake first, same as every other test in this file: it is not what
	// this test is about.
	_, err := s.Tick(t.Context(), seedNow)
	require.NoError(t, err)
	bus.take()

	// Hookah 7 started 38 minutes before seedNow; its next step is the 45-minute shake.
	got, err := s.Tick(t.Context(), seedNow.Add(7*time.Minute))
	require.NoError(t, err)
	require.Equal(t, 1, got.Due)
	bus.take()

	// Red at +2 minutes (grace_sec), escalated at +3 more (escalate_after_sec): +12 minutes in all.
	// Б1 independently has its own 60-minute step due around here, so bus.take() is not asserted
	// empty: escalation itself is bookkeeping and never the source of a WS message.
	got, err = s.Tick(t.Context(), seedNow.Add(12*time.Minute))
	require.NoError(t, err)
	require.Equal(t, 1, got.Escalated)
	bus.take()

	var escalatedAt *time.Time
	require.NoError(t, pool.QueryRow(t.Context(), `select escalated_at from service_events where id = $1`, eventID).Scan(&escalatedAt))
	require.NotNil(t, escalatedAt)

	again, err := s.Tick(t.Context(), seedNow.Add(13*time.Minute))
	require.NoError(t, err)
	require.Zero(t, again.Escalated, "escalated_at already set, a later tick does not escalate again")
}

// tech.md §7 v13 (P4): a claimed task left unconfirmed and red longer than escalate_after_sec loses
// its claim once, publishes service.unclaimed once and does not unclaim an already-bare event again.
func TestTickUnclaimsAStaleClaimOnceAndIsIdempotent(t *testing.T) {
	s, bus, pool, res := setup(t)
	eventID := pendingEventOf(t, pool, res.Hookahs["7"])

	// Absorb Б1's already-overdue shake first, same as every other test in this file: it is not what
	// this test is about.
	_, err := s.Tick(t.Context(), seedNow)
	require.NoError(t, err)
	bus.take()

	got, err := s.Tick(t.Context(), seedNow.Add(7*time.Minute))
	require.NoError(t, err)
	require.Equal(t, 1, got.Due)
	bus.take()

	_, err = pool.Exec(t.Context(),
		`update service_events set claimed_by = $2, claimed_at = $3 where id = $1`, eventID, res.Staff["Ерлан"], seedNow.Add(7*time.Minute))
	require.NoError(t, err)

	// Б1 independently has its own 60-minute step due around here too, so the unclaimed message is
	// found by filtering for its type rather than asserting the whole batch is exactly this one.
	got, err = s.Tick(t.Context(), seedNow.Add(12*time.Minute))
	require.NoError(t, err)
	require.Equal(t, 1, got.Unclaimed)
	var unclaimed []realtime.ServiceUnclaimedData
	for _, m := range bus.take() {
		if m.eventType != realtime.TypeServiceUnclaimed {
			continue
		}
		var data realtime.ServiceUnclaimedData
		require.NoError(t, json.Unmarshal(m.data, &data))
		unclaimed = append(unclaimed, data)
	}
	require.Equal(t, []realtime.ServiceUnclaimedData{{EventID: eventID, HookahID: res.Hookahs["7"]}}, unclaimed)

	var claimedBy *string
	require.NoError(t, pool.QueryRow(t.Context(), `select claimed_by from service_events where id = $1`, eventID).Scan(&claimedBy))
	require.Nil(t, claimedBy)

	again, err := s.Tick(t.Context(), seedNow.Add(13*time.Minute))
	require.NoError(t, err)
	require.Zero(t, again.Unclaimed, "claimed_by is already null, a later tick finds nothing to unclaim")
	for _, m := range bus.take() {
		require.NotEqual(t, realtime.TypeServiceUnclaimed, m.eventType, "no second service.unclaimed for the same event")
	}
}

// tech.md §7 v14 (P4): a claim made after the escalation holds for its own escalate_after_sec, counted
// from the claim, and goes at the exact boundary.
func TestTickKeepsALateClaimForItsFullTerm(t *testing.T) {
	s, _, pool, res := setup(t)
	eventID := pendingEventOf(t, pool, res.Hookahs["7"])
	for _, at := range []time.Duration{0, 7 * time.Minute, 12 * time.Minute} {
		_, err := s.Tick(t.Context(), seedNow.Add(at))
		require.NoError(t, err)
	}
	claimedAt := seedNow.Add(13 * time.Minute)
	_, err := pool.Exec(t.Context(),
		`update service_events set claimed_by = $2, claimed_at = $3 where id = $1`, eventID, res.Staff["Ерлан"], claimedAt)
	require.NoError(t, err)

	for _, tc := range []struct {
		after time.Duration
		want  int
	}{{time.Second, 0}, {3*time.Minute - time.Second, 0}, {3 * time.Minute, 1}, {3 * time.Minute, 0}} {
		got, err := s.Tick(t.Context(), claimedAt.Add(tc.after))
		require.NoError(t, err)
		require.Equal(t, tc.want, got.Unclaimed, "%s after the claim", tc.after)
	}
}

func deliveriesByAttempt(t *testing.T, pool *pgxpool.Pool) map[int]int {
	t.Helper()
	rows, err := pool.Query(t.Context(), `select attempt, count(*) from push_deliveries group by attempt`)
	require.NoError(t, err)
	defer rows.Close()
	out := map[int]int{}
	for rows.Next() {
		var attempt, n int
		require.NoError(t, rows.Scan(&attempt, &n))
		out[attempt] = n
	}
	require.NoError(t, rows.Err())
	return out
}

// tech.md §17 slice 4: an unconfirmed task pushes again every push_repeat_sec, push_max_attempts times
// in all, then turns missed. The rounds publish nothing.
func TestTickRepeatsAnUnconfirmedTaskThenMissesIt(t *testing.T) {
	s, bus, pool, _ := setup(t)
	tick := func(at time.Duration) scheduler.TickResult {
		t.Helper()
		got, err := s.Tick(t.Context(), seedNow.Add(at))
		require.NoError(t, err)
		return got
	}
	require.Equal(t, scheduler.TickResult{Due: 1, Queued: 3, Escalated: 1}, tick(0))
	bus.take()
	require.Equal(t, scheduler.TickResult{}, tick(119*time.Second))
	require.Equal(t, scheduler.TickResult{Repeated: 1, Queued: 3}, tick(120*time.Second))
	require.Equal(t, scheduler.TickResult{}, tick(120*time.Second), "the same tick twice queues one round")
	require.Empty(t, bus.take(), "a push round changes nothing on screen")
	require.Equal(t, scheduler.TickResult{Repeated: 1, Queued: 3}, tick(240*time.Second))
	require.Equal(t, scheduler.TickResult{}, tick(4*time.Minute+59*time.Second), "three rounds in all")
	require.Equal(t, 1, tick(5*time.Minute).Missed)
	require.Equal(t, map[int]int{1: 3, 2: 3, 3: 3}, deliveriesByAttempt(t, pool))
}

// tech.md §17 slice 4: the master who confirmed gets no repeats; nobody does.
func TestConfirmationStopsTheRepeats(t *testing.T) {
	s, _, pool, _ := setup(t)
	_, err := s.Tick(t.Context(), seedNow)
	require.NoError(t, err)
	_, err = pool.Exec(t.Context(), `update service_events set state = 'confirmed', confirmed_at = $1 where state = 'due'`, seedNow.Add(time.Minute))
	require.NoError(t, err)
	got, err := s.Tick(t.Context(), seedNow.Add(2*time.Minute))
	require.NoError(t, err)
	require.Zero(t, got.Repeated)
	require.Equal(t, map[int]int{1: 3}, deliveriesByAttempt(t, pool))
}

// Slice 0 checklist: "Планировщик крутится и логирует пустой тик".
func TestRunLogsEveryTickIncludingEmptyOnes(t *testing.T) {
	pool := storetest.New(t)
	var mu sync.Mutex
	var buf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&lockedWriter{mu: &mu, w: &buf}, &slog.HandlerOptions{Level: slog.LevelDebug}))
	s := scheduler.New(scheduler.Config{
		Pool: pool, Hookahs: hookah.NewRepository(), Push: push.NewRepository(), Bus: &recordingBus{pool: pool, t: t},
		Clock: time.Now, Tick: 20 * time.Millisecond, Logger: logger, Writes: &sync.Mutex{},
	})
	ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancel()
	require.ErrorIs(t, s.Run(ctx), context.DeadlineExceeded)

	mu.Lock()
	defer mu.Unlock()
	require.GreaterOrEqual(t, strings.Count(buf.String(), `msg="scheduler tick" due=0 missed=0 expired=0 repeated=0 queued_pushes=0`), 3)
}

type lockedWriter struct {
	mu *sync.Mutex
	w  *bytes.Buffer
}

func (l *lockedWriter) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.w.Write(p)
}
