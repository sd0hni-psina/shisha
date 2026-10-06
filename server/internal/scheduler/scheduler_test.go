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
	require.Equal(t, scheduler.TickResult{Due: 1, Queued: 3}, got)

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
	require.GreaterOrEqual(t, strings.Count(buf.String(), `msg="scheduler tick" due=0 missed=0 expired=0 queued_pushes=0`), 3)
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
