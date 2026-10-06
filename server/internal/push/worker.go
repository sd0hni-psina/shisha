package push

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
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

// Worker sends queued deliveries every PUSH_TICK (tech.md §7). In slice 0 it makes one attempt per
// delivery; repeats and the 5, 15, 45 s backoff arrive in slice 4.
type Worker struct {
	cfg WorkerConfig
}

func NewWorker(cfg WorkerConfig) *Worker { return &Worker{cfg: cfg} }

// TickResult counts what one tick did.
type TickResult struct {
	Sent, Failed, Expired, Skipped int
}

func (w *Worker) Run(ctx context.Context) error {
	t := time.NewTicker(w.cfg.Tick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
			res, err := w.Tick(ctx, w.cfg.Clock())
			if err != nil {
				w.cfg.Logger.Error("push tick failed", "err", err)
				continue
			}
			if res != (TickResult{}) {
				w.cfg.Logger.Info("push tick", "sent", res.Sent, "failed", res.Failed, "expired", res.Expired, "skipped", res.Skipped)
			}
		}
	}
}

// Tick sends one batch. A delivery leaves the queued state in the same transaction that sent it,
// so a second tick never sends it again.
func (w *Worker) Tick(ctx context.Context, now time.Time) (TickResult, error) {
	var res TickResult
	err := store.WithTx(ctx, w.cfg.Pool, func(tx pgx.Tx) error {
		batch, err := w.cfg.Repo.ClaimQueued(ctx, tx, batchSize)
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
		return w.cfg.Repo.Mark(ctx, tx, d.ID, StatusFailed, 0, errEventNotDue)
	}

	result, err := w.cfg.Sender.Send(ctx, d.Sub, PayloadFor(d))
	if err != nil {
		if errors.Is(err, ErrInvalidPayload) {
			w.cfg.Logger.Error("push payload rejected", "delivery_id", d.ID, "err", err)
		}
		res.Failed++
		return w.cfg.Repo.Mark(ctx, tx, d.ID, StatusFailed, 0, err.Error())
	}

	switch {
	case result.HTTPStatus >= 200 && result.HTTPStatus < 300:
		res.Sent++
		return w.cfg.Repo.Mark(ctx, tx, d.ID, StatusSent, result.HTTPStatus, "")
	case result.HTTPStatus == http.StatusNotFound || result.HTTPStatus == http.StatusGone:
		// The app was removed or the subscription rotated: stop using it, keep sending to the rest.
		res.Expired++
		if err := w.cfg.Repo.Mark(ctx, tx, d.ID, StatusExpired, result.HTTPStatus, ""); err != nil {
			return err
		}
		return w.cfg.Repo.ExpireSubscription(ctx, tx, d.SubID, now)
	default:
		// 429 and 5xx get retried with backoff in slice 4; 4xx means a request we must fix.
		res.Failed++
		return w.cfg.Repo.Mark(ctx, tx, d.ID, StatusFailed, result.HTTPStatus, http.StatusText(result.HTTPStatus))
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
		Actions: []Action{{Action: "claim", Title: "Беру"}, {Action: "confirm", Title: "Выполнено"}},
	}
}

// ObjectTitle is the notification title: "Стол 15" as in tech.md §10, "Барное место Б1" for the bar.
func ObjectTitle(kind domain.ObjectKind, label string) string {
	if kind == domain.ObjectBarSeat {
		return "Барное место " + label
	}
	return "Стол " + label
}
