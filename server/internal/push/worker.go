package push

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// batchSize bounds one claim.
const batchSize = 20

// claimLease is how long a claimed delivery is unavailable to another claim (tech.md §7 v12, T12):
// comfortably longer than sendTimeout, so a send in flight is never re-claimed while it is still
// genuinely running, short enough that a crashed worker's batch self-heals soon after.
const claimLease = 30 * time.Second

// errEventNotDue is stored in push_deliveries.error for a delivery whose task was settled before sending.
const errEventNotDue = "event_not_due"

type WorkerConfig struct {
	Pool   *pgxpool.Pool
	Repo   *Repository
	Sender Sender
	Clock  func() time.Time
	Tick   time.Duration
	Logger *slog.Logger
	// Workers is the size of the concurrent send pool (tech.md §7 v12, T12, PUSH_WORKERS). Below 1 it
	// falls back to 1: a serial worker is still correct, just the pre-T12 behavior.
	Workers int
}

// Worker sends queued deliveries every PUSH_TICK, or as soon as Wake is called (tech.md §7 v12). A
// 429, a 5xx or no answer keeps the delivery queued for a retry after 5, 15 and 45 seconds (v7).
type Worker struct {
	cfg WorkerConfig
	// lastTick is the unix nano of the last tick that completed without error, empty ticks
	// included. It starts at construction time, as scheduler.Scheduler's does, for the same reason
	// (tech.md §8 v11).
	lastTick atomic.Int64
	wake     chan struct{}
}

func NewWorker(cfg WorkerConfig) *Worker {
	w := &Worker{cfg: cfg, wake: make(chan struct{}, 1)}
	w.lastTick.Store(cfg.Clock().UnixNano())
	return w
}

// Age implements httpx.Heartbeat: how long it has been since the last tick completed.
func (w *Worker) Age(now time.Time) time.Duration {
	return now.Sub(time.Unix(0, w.lastTick.Load()))
}

// Wake asks for a tick now instead of waiting for PUSH_TICK (tech.md §7 v12, T12): the scheduler
// calls it after its own tick commits, so a freshly queued push does not wait out a whole PUSH_TICK.
// Non-blocking: a wake already pending coalesces with this one, so a slow worker is never blocked by it.
func (w *Worker) Wake() {
	select {
	case w.wake <- struct{}{}:
	default:
	}
}

func (w *Worker) Run(ctx context.Context) error {
	t := time.NewTicker(w.cfg.Tick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
			w.runTick(ctx)
		case <-w.wake:
			w.runTick(ctx)
		}
	}
}

func (w *Worker) runTick(ctx context.Context) {
	now := w.cfg.Clock()
	res, err := w.Tick(ctx, now)
	if err != nil {
		w.cfg.Logger.Error("push tick failed", "err", err)
		return
	}
	w.lastTick.Store(now.UnixNano())
	if res != (TickResult{}) {
		w.cfg.Logger.Info("push tick", "sent", res.Sent, "retried", res.Retried, "failed", res.Failed, "expired", res.Expired, "skipped", res.Skipped)
	}
}

// TickResult counts what one tick did. Retried counts deliveries left queued for a later retry.
type TickResult struct {
	Sent, Retried, Failed, Expired, Skipped int
}

func (r *TickResult) add(o TickResult) {
	r.Sent += o.Sent
	r.Retried += o.Retried
	r.Failed += o.Failed
	r.Expired += o.Expired
	r.Skipped += o.Skipped
}

// Tick claims and sends batches until the queue is empty (tech.md §7 v12, T12). Each batch is leased
// by a short transaction and sent outside it, concurrently, so a slow or silent endpoint delays only
// its own delivery, not the rest of the batch or the next claim.
func (w *Worker) Tick(ctx context.Context, now time.Time) (TickResult, error) {
	var total TickResult
	for {
		var batch []Delivery
		err := store.WithTx(ctx, w.cfg.Pool, func(tx pgx.Tx) error {
			var err error
			batch, err = w.cfg.Repo.ClaimQueued(ctx, tx, now, batchSize, claimLease)
			return err
		})
		if err != nil {
			return total, fmt.Errorf("push tick: %w", err)
		}
		if len(batch) == 0 {
			return total, nil
		}
		total.add(w.sendBatch(ctx, batch, now))
	}
}

// sendBatch sends every delivery of the batch through a pool of w.cfg.Workers goroutines and waits
// for all of them, so Tick's caller still sees one batch as one unit of work.
func (w *Worker) sendBatch(ctx context.Context, batch []Delivery, now time.Time) TickResult {
	workers := w.cfg.Workers
	if workers < 1 {
		workers = 1
	}
	if workers > len(batch) {
		workers = len(batch)
	}

	jobs := make(chan Delivery)
	results := make(chan TickResult, len(batch))
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for d := range jobs {
				results <- w.deliver(ctx, d, now)
			}
		}()
	}
	go func() {
		for _, d := range batch {
			jobs <- d
		}
		close(jobs)
	}()
	wg.Wait()
	close(results)

	var total TickResult
	for r := range results {
		total.add(r)
	}
	return total
}

// deliver sends one delivery and records its outcome against the pool directly: each record is a
// single statement, so no transaction is held across the network call.
func (w *Worker) deliver(ctx context.Context, d Delivery, now time.Time) TickResult {
	var res TickResult
	if err := w.deliverAndRecord(ctx, d, now, &res); err != nil {
		w.cfg.Logger.Error("push delivery failed", "delivery_id", d.ID, "err", err)
	}
	return res
}

func (w *Worker) deliverAndRecord(ctx context.Context, d Delivery, now time.Time, res *TickResult) error {
	// Confirmed, missed or finished before the worker got to it: a late push would only mislead.
	if d.EventState != domain.EventDue || d.HookahState == domain.HookahFinished {
		res.Skipped++
		return w.cfg.Repo.Mark(ctx, w.cfg.Pool, d.ID, StatusFailed, 0, errEventNotDue, now)
	}

	result, sendErr := w.cfg.Sender.Send(ctx, d.Sub, PayloadFor(d))
	if errors.Is(sendErr, ErrInvalidPayload) {
		// Our bug, not the push service's: sending the same payload again cannot help.
		w.cfg.Logger.Error("push payload rejected", "delivery_id", d.ID, "err", sendErr)
		res.Failed++
		return w.cfg.Repo.Mark(ctx, w.cfg.Pool, d.ID, StatusFailed, 0, sendErr.Error(), now)
	}
	errText := ""
	if sendErr != nil {
		errText = sendErr.Error()
	} else if result.HTTPStatus < 200 || result.HTTPStatus >= 300 {
		errText = http.StatusText(result.HTTPStatus)
	}

	out := domain.DecideDelivery(result.HTTPStatus, sendErr == nil, d.Retries)
	switch out.Status {
	case domain.DeliverySent:
		res.Sent++
		return w.cfg.Repo.Mark(ctx, w.cfg.Pool, d.ID, StatusSent, result.HTTPStatus, "", now)
	case domain.DeliveryQueued:
		res.Retried++
		return w.cfg.Repo.Retry(ctx, w.cfg.Pool, d.ID, now.Add(out.RetryIn), result.HTTPStatus, errText)
	case domain.DeliveryExpired:
		res.Expired++
		if err := w.cfg.Repo.Mark(ctx, w.cfg.Pool, d.ID, StatusExpired, result.HTTPStatus, "", now); err != nil {
			return err
		}
		return w.cfg.Repo.ExpireSubscription(ctx, w.cfg.Pool, d.SubID, now)
	default:
		res.Failed++
		return w.cfg.Repo.Mark(ctx, w.cfg.Pool, d.ID, StatusFailed, result.HTTPStatus, errText, now)
	}
}

// PayloadFor builds the notification of tech.md §10 for a delivery.
func PayloadFor(d Delivery) Payload {
	return Payload{
		Title:    ObjectTitle(d.ObjectKind, d.ObjectLabel),
		Body:     d.EventTitle,
		Tag:      "event-" + d.EventID,
		Renotify: true,
		Data: Data{
			EventID:  d.EventID,
			HookahID: d.HookahID,
			ObjectID: d.ObjectID,
			HallID:   d.HallID,
			Kind:     d.EventKind,
			DueAt:    d.DueAt.UTC(),
			DeepLink: fmt.Sprintf("/hall/%s/object/%s", d.HallID, d.ObjectID),
		},
		Actions: actionsFor(d.EventKind),
	}
}

// actionsFor gives the Android buttons. The expire event is taken, never confirmed: the answer to an
// expired hookah is a finish or a replacement (tech.md §10 v7).
func actionsFor(kind domain.EventKind) []Action {
	claim := Action{Action: "claim", Title: "Беру"}
	if kind == domain.KindExpire {
		return []Action{claim}
	}
	return []Action{claim, {Action: "confirm", Title: "Выполнено"}}
}

// ObjectTitle is the notification title: "Стол 15" as in tech.md §10, "Барное место Б1" for the bar.
func ObjectTitle(kind domain.ObjectKind, label string) string {
	if kind == domain.ObjectBarSeat {
		return "Барное место " + label
	}
	return "Стол " + label
}
