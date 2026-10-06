package push

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
)

// FakeSender is the provider of development and tests (tech.md §4, CLAUDE.md §11): it never touches
// the network, refuses payloads that break tech.md §10 and logs what it would have sent.
type FakeSender struct {
	logger *slog.Logger

	mu       sync.Mutex
	statuses map[string]int
	errs     map[string]error
	sent     []Sent
}

// Sent records one accepted send, for tests.
type Sent struct {
	Endpoint string
	Payload  Payload
}

var _ Sender = (*FakeSender)(nil)

func NewFakeSender(logger *slog.Logger) *FakeSender {
	return &FakeSender{logger: logger, statuses: map[string]int{}, errs: map[string]error{}}
}

// Respond makes the fake answer status for an endpoint, e.g. 410 for an uninstalled app or 429.
func (f *FakeSender) Respond(endpoint string, status int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.statuses[endpoint] = status
}

// Fail makes the fake fail at the transport level for an endpoint, like a timeout.
func (f *FakeSender) Fail(endpoint string, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.errs[endpoint] = err
}

// Sent lists every send the fake accepted.
func (f *FakeSender) Sent() []Sent {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Sent(nil), f.sent...)
}

func (f *FakeSender) Send(_ context.Context, sub Subscription, p Payload) (Result, error) {
	if err := p.Validate(); err != nil {
		return Result{}, fmt.Errorf("fake sender: %w", err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if err, ok := f.errs[sub.Endpoint]; ok {
		return Result{}, fmt.Errorf("fake sender: %w", err)
	}
	status := http.StatusCreated
	if s, ok := f.statuses[sub.Endpoint]; ok {
		status = s
	}
	if status >= 200 && status < 300 {
		f.sent = append(f.sent, Sent{Endpoint: sub.Endpoint, Payload: p})
	}
	f.logger.Info("fake push", "endpoint", sub.Endpoint, "status", status, "title", p.Title, "body", p.Body, "tag", p.Tag)
	return Result{HTTPStatus: status}, nil
}
