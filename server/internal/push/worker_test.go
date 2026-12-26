package push_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/hookah"
	"shisha/server/internal/push"
	"shisha/server/internal/store/storetest"
	"shisha/server/seed"
)

var seedNow = time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)

const (
	endpoint1 = "https://push.invalid/seed/1"
	endpoint2 = "https://push.invalid/seed/2"
	endpoint3 = "https://push.invalid/seed/3"
)

// dueEvent seeds the venue and fires Б1's overdue shake, the way the scheduler's first tick does.
func dueEvent(t *testing.T) (*pgxpool.Pool, seed.Result, hookah.EventRef) {
	t.Helper()
	pool := storetest.New(t)
	res, err := seed.Run(t.Context(), pool, seed.Options{Now: seedNow})
	require.NoError(t, err)
	fired, err := hookah.NewRepository().FireDue(t.Context(), pool, seedNow, 200)
	require.NoError(t, err)
	require.Len(t, fired, 1)
	return pool, res, fired[0]
}

func statuses(ctx context.Context, t *testing.T, pool *pgxpool.Pool, eventID string) map[string]string {
	t.Helper()
	rows, err := pool.Query(ctx, `
		select ps.endpoint, d.status from push_deliveries d join push_subscriptions ps on ps.id = d.subscription_id
		where d.service_event_id = $1`, eventID)
	require.NoError(t, err)
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var ep, st string
		require.NoError(t, rows.Scan(&ep, &st))
		out[ep] = st
	}
	require.NoError(t, rows.Err())
	return out
}

func TestEnqueueQueuesOneDeliveryPerLiveSubscriptionOnce(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	repo := push.NewRepository()

	n, err := repo.EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	require.Equal(t, 3, n)

	again, err := repo.EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	require.Zero(t, again, "a repeated tick sends no second push (tech.md §10)")
	require.Equal(t, map[string]string{endpoint1: "queued", endpoint2: "queued", endpoint3: "queued"}, statuses(ctx, t, pool, ev.EventID))
}

func TestEnqueueSkipsDeadSubscriptionsAndOtherVenues(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := pool.Exec(ctx, `update push_subscriptions set expired_at = now() where endpoint = $1`, endpoint1)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update staff_sessions set revoked_at = now() where device_id = 'seed-2'`)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update staff set blocked_at = now() where id = $1`, res.Staff["Айгерим"])
	require.NoError(t, err)

	n, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	require.Zero(t, n)

	n, err = push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, "00000000-0000-4000-8000-000000000000", 1, nil)
	require.NoError(t, err)
	require.Zero(t, n)
}

func newWorker(pool *pgxpool.Pool, sender push.Sender) *push.Worker {
	return push.NewWorker(push.WorkerConfig{
		Pool: pool, Repo: push.NewRepository(), Sender: sender,
		Clock: func() time.Time { return seedNow }, Tick: time.Second, Logger: slog.New(slog.DiscardHandler),
	})
}

func TestWorkerSendsEachDeliveryOnce(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	w := newWorker(pool, fake)

	got, err := w.Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Sent: 3}, got)
	again, err := w.Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{}, again, "a second tick finds nothing queued")

	require.Len(t, fake.Sent(), 3)
	for _, s := range fake.Sent() {
		require.Equal(t, "Барное место Б1", s.Payload.Title)
		require.Equal(t, "event-"+ev.EventID, s.Payload.Tag)
	}
	require.Equal(t, map[string]string{endpoint1: "sent", endpoint2: "sent", endpoint3: "sent"}, statuses(ctx, t, pool, ev.EventID))
	var httpStatus int
	require.NoError(t, pool.QueryRow(ctx, `select http_status from push_deliveries where status = 'sent' limit 1`).Scan(&httpStatus))
	require.Equal(t, http.StatusCreated, httpStatus)
}

// deliveryRow is one delivery of the event to one endpoint as the worker left it.
type deliveryRow struct {
	Status     string
	Retries    int
	RetryAt    *time.Time
	SentAt     *time.Time
	HTTPStatus *int
	Error      *string
}

func delivery1(ctx context.Context, t *testing.T, pool *pgxpool.Pool, eventID, endpoint string) deliveryRow {
	t.Helper()
	var d deliveryRow
	require.NoError(t, pool.QueryRow(ctx, `
		select d.status, d.retries, d.retry_at, d.sent_at, d.http_status, d.error
		from push_deliveries d join push_subscriptions ps on ps.id = d.subscription_id
		where d.service_event_id = $1 and ps.endpoint = $2 and d.attempt = 1`, eventID, endpoint).
		Scan(&d.Status, &d.Retries, &d.RetryAt, &d.SentAt, &d.HTTPStatus, &d.Error))
	return d
}

// tech.md §10: 404/410 expire the subscription and the rest still get their push; a 429 waits for a retry.
func TestWorkerHandlesPushServiceErrors(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	fake.Respond(endpoint1, http.StatusGone)
	fake.Respond(endpoint2, http.StatusTooManyRequests)
	w := newWorker(pool, fake)

	got, err := w.Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Sent: 1, Retried: 1, Expired: 1}, got)
	require.Equal(t, map[string]string{endpoint1: "expired", endpoint2: "queued", endpoint3: "sent"}, statuses(ctx, t, pool, ev.EventID))

	var expiredAt *time.Time
	require.NoError(t, pool.QueryRow(ctx, `select expired_at from push_subscriptions where endpoint = $1`, endpoint1).Scan(&expiredAt))
	require.NotNil(t, expiredAt)
	require.True(t, expiredAt.Equal(seedNow))

	waiting := delivery1(ctx, t, pool, ev.EventID, endpoint2)
	require.Equal(t, 1, waiting.Retries)
	require.True(t, waiting.RetryAt.Equal(seedNow.Add(5*time.Second)))
	require.Equal(t, http.StatusTooManyRequests, *waiting.HTTPStatus)
	require.Nil(t, waiting.SentAt)

	sent := delivery1(ctx, t, pool, ev.EventID, endpoint3)
	require.True(t, sent.SentAt.Equal(seedNow), "sent_at feeds the last sent push of the profile")
}

// tech.md §7 v7: 429 and 5xx retry after 5, 15 and 45 seconds, then give up.
func TestWorkerRetriesAfterFiveFifteenAndFortyFiveSecondsThenGivesUp(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	fake.Respond(endpoint2, http.StatusTooManyRequests)
	w := newWorker(pool, fake)

	tick := func(at time.Duration) push.TickResult {
		t.Helper()
		got, err := w.Tick(ctx, seedNow.Add(at))
		require.NoError(t, err)
		return got
	}
	require.Equal(t, push.TickResult{Sent: 2, Retried: 1}, tick(0))
	require.Equal(t, push.TickResult{}, tick(4*time.Second), "not before retry_at")

	fake.Respond(endpoint2, http.StatusServiceUnavailable)
	require.Equal(t, push.TickResult{Retried: 1}, tick(5*time.Second))
	d := delivery1(ctx, t, pool, ev.EventID, endpoint2)
	require.Equal(t, 2, d.Retries)
	require.True(t, d.RetryAt.Equal(seedNow.Add(20*time.Second)), "15 s after the second answer")

	require.Equal(t, push.TickResult{}, tick(19*time.Second))
	require.Equal(t, push.TickResult{Retried: 1}, tick(20*time.Second))
	d = delivery1(ctx, t, pool, ev.EventID, endpoint2)
	require.Equal(t, 3, d.Retries)
	require.True(t, d.RetryAt.Equal(seedNow.Add(65*time.Second)), "45 s after the third answer")

	require.Equal(t, push.TickResult{Failed: 1}, tick(65*time.Second))
	d = delivery1(ctx, t, pool, ev.EventID, endpoint2)
	require.Equal(t, "failed", d.Status)
	require.Equal(t, http.StatusServiceUnavailable, *d.HTTPStatus)
	require.Equal(t, push.TickResult{}, tick(10*time.Minute), "a failed delivery stays failed")
}

func TestWorkerDeliversOnARetry(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	fake.Respond(endpoint2, http.StatusInternalServerError)
	w := newWorker(pool, fake)
	_, err = w.Tick(ctx, seedNow)
	require.NoError(t, err)

	fake.Respond(endpoint2, http.StatusCreated)
	got, err := w.Tick(ctx, seedNow.Add(5*time.Second))
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Sent: 1}, got)
	d := delivery1(ctx, t, pool, ev.EventID, endpoint2)
	require.Equal(t, "sent", d.Status)
	require.Equal(t, 1, d.Retries)
	require.True(t, d.SentAt.Equal(seedNow.Add(5*time.Second)))
	require.Len(t, fake.Sent(), 3, "every device got the push once")
}

// A timeout or a broken connection is retried like a 5xx (tech.md §7 v7).
func TestWorkerRetriesTransportFailures(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	fake.Fail(endpoint3, errors.New("dial tcp: i/o timeout"))

	got, err := newWorker(pool, fake).Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Sent: 2, Retried: 1}, got)
	d := delivery1(ctx, t, pool, ev.EventID, endpoint3)
	require.Equal(t, "queued", d.Status)
	require.Equal(t, 1, d.Retries)
	require.Nil(t, d.HTTPStatus)
	require.Contains(t, *d.Error, "i/o timeout")
}

// Other 4xx mean a request to fix, not to repeat.
func TestWorkerGivesUpOnOtherClientErrors(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	fake.Respond(endpoint1, http.StatusForbidden)

	got, err := newWorker(pool, fake).Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Sent: 2, Failed: 1}, got)
	d := delivery1(ctx, t, pool, ev.EventID, endpoint1)
	require.Equal(t, "failed", d.Status)
	require.Equal(t, 0, d.Retries)
}

// A retry waits; a task settled meanwhile is never pushed late.
func TestWorkerDropsARetryOfASettledTask(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	fake.Respond(endpoint2, http.StatusTooManyRequests)
	w := newWorker(pool, fake)
	_, err = w.Tick(ctx, seedNow)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `update service_events set state = 'confirmed', confirmed_at = $2 where id = $1`, ev.EventID, seedNow)
	require.NoError(t, err)
	fake.Respond(endpoint2, http.StatusCreated)
	got, err := w.Tick(ctx, seedNow.Add(5*time.Second))
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Skipped: 1}, got)
	d := delivery1(ctx, t, pool, ev.EventID, endpoint2)
	require.Equal(t, "failed", d.Status)
	require.Equal(t, "event_not_due", *d.Error)
}

func TestWorkerDoesNotPushASettledTask(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `update service_events set state = 'confirmed', confirmed_at = now() where id = $1`, ev.EventID)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))

	got, err := newWorker(pool, fake).Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Skipped: 3}, got)
	require.Empty(t, fake.Sent())
	require.Equal(t, map[string]string{endpoint1: "failed", endpoint2: "failed", endpoint3: "failed"}, statuses(ctx, t, pool, ev.EventID))
}

// delayedSender blocks every send to one endpoint for a fixed delay and records when each send
// actually finished, so a test can tell whether sends ran one after another or at once.
type delayedSender struct {
	inner        push.Sender
	slowEndpoint string
	delay        time.Duration

	mu       sync.Mutex
	finished map[string]time.Time
}

func (d *delayedSender) Send(ctx context.Context, sub push.Subscription, p push.Payload) (push.Result, error) {
	if sub.Endpoint == d.slowEndpoint {
		time.Sleep(d.delay)
	}
	res, err := d.inner.Send(ctx, sub, p)
	d.mu.Lock()
	if d.finished == nil {
		d.finished = map[string]time.Time{}
	}
	d.finished[sub.Endpoint] = time.Now()
	d.mu.Unlock()
	return res, err
}

// tech.md §7 v12, T12: a slow or silent endpoint must delay only its own delivery, not the rest of
// the batch. endpoint1 is held for 200ms; endpoint2 and endpoint3 must finish well before that.
func TestSlowEndpointDoesNotDelaySiblingDeliveries(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)

	const delay = 200 * time.Millisecond
	sender := &delayedSender{inner: push.NewFakeSender(slog.New(slog.DiscardHandler)), slowEndpoint: endpoint1, delay: delay}
	w := push.NewWorker(push.WorkerConfig{
		Pool: pool, Repo: push.NewRepository(), Sender: sender,
		Clock: func() time.Time { return seedNow }, Tick: time.Second, Logger: slog.New(slog.DiscardHandler), Workers: 3,
	})

	started := time.Now()
	got, err := w.Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Sent: 3}, got)

	sender.mu.Lock()
	defer sender.mu.Unlock()
	require.Less(t, sender.finished[endpoint2].Sub(started), delay, "endpoint2 must not wait behind the slow endpoint1")
	require.Less(t, sender.finished[endpoint3].Sub(started), delay, "endpoint3 must not wait behind the slow endpoint1")
	require.GreaterOrEqual(t, sender.finished[endpoint1].Sub(started), delay)
}

// tech.md §7 v12, T12: the scheduler wakes the worker instead of it waiting out a whole PUSH_TICK.
func TestWakeRunsATickWithoutWaitingForTheTicker(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1, nil)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	w := push.NewWorker(push.WorkerConfig{
		Pool: pool, Repo: push.NewRepository(), Sender: fake,
		Clock: func() time.Time { return seedNow }, Tick: time.Hour, Logger: slog.New(slog.DiscardHandler),
	})

	done := make(chan error, 1)
	go func() { done <- w.Run(ctx) }()
	w.Wake()

	require.Eventually(t, func() bool { return len(fake.Sent()) == 3 }, time.Second, 5*time.Millisecond,
		"a tick ran right after Wake, not after the hour-long PUSH_TICK")
	cancel()
	<-done
}

func TestVapidKeyIsPublic(t *testing.T) {
	mux := http.NewServeMux()
	// The subscription routes are not hit here; they need no service and pass through the guard.
	push.NewHandler("BPublicKey", nil, func(next http.Handler) http.Handler { return next }).Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/push/vapid-key", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	require.JSONEq(t, `{"public_key":"BPublicKey"}`, rec.Body.String())
}

func TestFakeSenderLogsWhatItWouldSend(t *testing.T) {
	var buf bytes.Buffer
	fake := push.NewFakeSender(slog.New(slog.NewTextHandler(&buf, nil)))
	_, err := fake.Send(t.Context(), push.Subscription{Endpoint: endpoint1}, push.PayloadFor(delivery()))
	require.NoError(t, err)
	require.Contains(t, buf.String(), "fake push")

	bad := push.PayloadFor(delivery())
	bad.Renotify = false
	_, err = fake.Send(t.Context(), push.Subscription{Endpoint: endpoint1}, bad)
	require.ErrorIs(t, err, push.ErrInvalidPayload, "the fake fails loudly on garbage (tech.md §13)")
}
