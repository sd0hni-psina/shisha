package push_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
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

	n, err := repo.EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1)
	require.NoError(t, err)
	require.Equal(t, 3, n)

	again, err := repo.EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1)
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

	n, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1)
	require.NoError(t, err)
	require.Zero(t, n)

	n, err = push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, "00000000-0000-4000-8000-000000000000", 1)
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
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1)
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

// tech.md §10: 404/410 expire the subscription and the rest still get their push; 429 is a failure.
func TestWorkerHandlesPushServiceErrors(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	fake.Respond(endpoint1, http.StatusGone)
	fake.Respond(endpoint2, http.StatusTooManyRequests)
	w := newWorker(pool, fake)

	got, err := w.Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Sent: 1, Failed: 1, Expired: 1}, got)
	require.Equal(t, map[string]string{endpoint1: "expired", endpoint2: "failed", endpoint3: "sent"}, statuses(ctx, t, pool, ev.EventID))

	var expiredAt *time.Time
	require.NoError(t, pool.QueryRow(ctx, `select expired_at from push_subscriptions where endpoint = $1`, endpoint1).Scan(&expiredAt))
	require.NotNil(t, expiredAt)
	require.True(t, expiredAt.Equal(seedNow))

	var code int
	require.NoError(t, pool.QueryRow(ctx, `
		select d.http_status from push_deliveries d join push_subscriptions ps on ps.id = d.subscription_id
		where ps.endpoint = $1`, endpoint2).Scan(&code))
	require.Equal(t, http.StatusTooManyRequests, code)
}

func TestWorkerRecordsTransportFailures(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1)
	require.NoError(t, err)
	fake := push.NewFakeSender(slog.New(slog.DiscardHandler))
	fake.Fail(endpoint3, errors.New("dial tcp: i/o timeout"))

	got, err := newWorker(pool, fake).Tick(ctx, seedNow)
	require.NoError(t, err)
	require.Equal(t, push.TickResult{Sent: 2, Failed: 1}, got)
	var errText string
	require.NoError(t, pool.QueryRow(ctx, `
		select d.error from push_deliveries d join push_subscriptions ps on ps.id = d.subscription_id
		where ps.endpoint = $1`, endpoint3).Scan(&errText))
	require.Contains(t, errText, "i/o timeout")
}

func TestWorkerDoesNotPushASettledTask(t *testing.T) {
	ctx := t.Context()
	pool, res, ev := dueEvent(t)
	_, err := push.NewRepository().EnqueueForEvent(ctx, pool, ev.EventID, res.VenueID, 1)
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
