package push

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// batchSize bounds one tick: sends happen inside the claiming transaction, so a small batch keeps the
// row locks short even when a push service is slow.
const batchSize = 20

// errEventNotDue is stored in push_deliveries.error for a delivery whose task was settled before sending.
const errEventNotDue = "event_not_due"

type WorkerConfig struct {
	Pool   *pgxpool.Pool
	Repo   *Repository
	Sender Sender
	Clock  func() time.Time
	Tick   time.Duration
	Logger *slog.Logger
}

// Worker sends queued deliveries every PUSH_TICK (tech.md §7). A 429, a 5xx or no answer keeps the
// delivery queued for a retry after 5, 15 and 45 seconds (tech.md §7 v7).
type Worker struct {
	cfg WorkerConfig
	// lastTick is the unix nano of the last tick that completed without error, empty ticks
	// included. It starts at construction time, as scheduler.Scheduler's does, for the same reason
	// (tech.md §8 v11).
	lastTick atomic.Int64
}

func NewWorker(cfg WorkerConfig) *Worker {
	w := &Worker{cfg: cfg}
	w.lastTick.Store(cfg.Clock().UnixNano())
	return w
}

// Age implements httpx.Heartbeat: how long it has been since the last tick completed.
func (w *Worker) Age(now time.Time) time.Duration {
	return now.Sub(time.Unix(0, w.lastTick.Load()))
}

// TickResult counts what one tick did. Retried counts deliveries left queued for a later retry.
type TickResult struct {
	Sent, Retried, Failed, Expired, Skipped int
}

func (w *Worker) Run(ctx context.Context) error {
	t := time.NewTicker(w.cfg.Tick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
			now := w.cfg.Clock()
			res, err := w.Tick(ctx, now)
			if err != nil {
				w.cfg.Logger.Error("push tick failed", "err", err)
				continue
			}
			w.lastTick.Store(now.UnixNano())
			if res != (TickResult{}) {
				w.cfg.Logger.Info("push tick", "sent", res.Sent, "retried", res.Retried, "failed", res.Failed, "expired", res.Expired, "skipped", res.Skipped)
			}
		}
	}
}

// Tick sends one batch. A delivery leaves the queued state in the same transaction that sent it,
// so a second tick never sends it again.
func (w *Worker) Tick(ctx context.Context, now time.Time) (TickResult, error) {
	var res TickResult
	err := store.WithTx(ctx, w.cfg.Pool, func(tx pgx.Tx) error {
		batch, err := w.cfg.Repo.ClaimQueued(ctx, tx, now, batchSize)
		if err != nil {
			return err
		}
		for _, d := range batch {
			if err := w.deliver(ctx, tx, d, now, &res); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return TickResult{}, fmt.Errorf("push tick: %w", err)
	}
	return res, nil
}

func (w *Worker) deliver(ctx context.Context, tx pgx.Tx, d Delivery, now time.Time, res *TickResult) error {
	// Confirmed, missed or finished before the worker got to it: a late push would only mislead.
	if d.EventState != domain.EventDue || d.HookahState == domain.HookahFinished {
		res.Skipped++
		return w.cfg.Repo.Mark(ctx, tx, d.ID, StatusFailed, 0, errEventNotDue, now)
	}

	result, sendErr := w.cfg.Sender.Send(ctx, d.Sub, PayloadFor(d))
	if errors.Is(sendErr, ErrInvalidPayload) {
		// Our bug, not the push service's: sending the same payload again cannot help.
		w.cfg.Logger.Error("push payload rejected", "delivery_id", d.ID, "err", sendErr)
		res.Failed++
		return w.cfg.Repo.Mark(ctx, tx, d.ID, StatusFailed, 0, sendErr.Error(), now)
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
		return w.cfg.Repo.Mark(ctx, tx, d.ID, StatusSent, result.HTTPStatus, "", now)
	case domain.DeliveryQueued:
		res.Retried++
		return w.cfg.Repo.Retry(ctx, tx, d.ID, now.Add(out.RetryIn), result.HTTPStatus, errText)
	case domain.DeliveryExpired:
		res.Expired++
		if err := w.cfg.Repo.Mark(ctx, tx, d.ID, StatusExpired, result.HTTPStatus, "", now); err != nil {
			return err
		}
		return w.cfg.Repo.ExpireSubscription(ctx, tx, d.SubID, now)
	default:
		res.Failed++
		return w.cfg.Repo.Mark(ctx, tx, d.ID, StatusFailed, result.HTTPStatus, errText, now)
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
