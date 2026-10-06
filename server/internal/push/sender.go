// Package push delivers Web Push (tech.md §10). The scheduler queues deliveries, the worker sends them
// through a Sender: webpush with VAPID on the test VPS, fake everywhere else.
package push

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"shisha/server/internal/domain"
)

// Subscription is the browser side of one push channel.
type Subscription struct {
	Endpoint string
	P256dh   string
	Auth     string
}

// Action is a notification button; Android shows them, iOS ignores them (tech.md §10).
type Action struct {
	Action string `json:"action"`
	Title  string `json:"title"`
}

// Data is the payload part the service worker routes by.
type Data struct {
	EventID  string           `json:"event_id"`
	HookahID string           `json:"hookah_id"`
	ObjectID string           `json:"object_id"`
	HallID   string           `json:"hall_id"`
	Kind     domain.EventKind `json:"kind"`
	DueAt    time.Time        `json:"due_at"`
	DeepLink string           `json:"deep_link"`
}

// Payload is the encrypted body of tech.md §10.
type Payload struct {
	Title    string   `json:"title"`
	Body     string   `json:"body"`
	Tag      string   `json:"tag"`
	Renotify bool     `json:"renotify"`
	Data     Data     `json:"data"`
	Actions  []Action `json:"actions,omitempty"`
}

var uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// ErrInvalidPayload marks a payload that breaks tech.md §10; the fake sender refuses it.
var ErrInvalidPayload = errors.New("invalid push payload")

// Validate checks the rules the service worker relies on: one notification per event through the tag,
// renotify on repeats, ids it can route by, and a deep link inside the app.
func (p Payload) Validate() error {
	var problems []string
	if strings.TrimSpace(p.Title) == "" {
		problems = append(problems, "empty title")
	}
	if p.Tag != "event-"+p.Data.EventID {
		problems = append(problems, fmt.Sprintf("tag %q is not event-<event_id>", p.Tag))
	}
	if !p.Renotify {
		problems = append(problems, "renotify is false")
	}
	for name, id := range map[string]string{"event_id": p.Data.EventID, "hookah_id": p.Data.HookahID, "object_id": p.Data.ObjectID, "hall_id": p.Data.HallID} {
		if !uuidPattern.MatchString(id) {
			problems = append(problems, name+" is not a uuid")
		}
	}
	if !p.Data.Kind.Valid() {
		problems = append(problems, fmt.Sprintf("unknown kind %q", p.Data.Kind))
	}
	if p.Data.DueAt.IsZero() {
		problems = append(problems, "no due_at")
	}
	if !strings.HasPrefix(p.Data.DeepLink, "/") || strings.HasPrefix(p.Data.DeepLink, "//") {
		problems = append(problems, fmt.Sprintf("deep link %q leaves the app", p.Data.DeepLink))
	}
	if len(problems) > 0 {
		return fmt.Errorf("%w: %s", ErrInvalidPayload, strings.Join(problems, "; "))
	}
	return nil
}

// Result is the push service answer; the worker maps the status to a delivery status.
type Result struct {
	HTTPStatus int
}

// Sender sends one payload to one subscription. A transport error (no answer at all) comes back as error.
type Sender interface {
	Send(ctx context.Context, sub Subscription, p Payload) (Result, error)
}
