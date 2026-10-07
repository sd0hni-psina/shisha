package push

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

// sendTimeout bounds one call to a push service: a stuck endpoint must not hold the worker's batch.
const sendTimeout = 10 * time.Second

// pushTTL is how long the push service keeps an undelivered message. A task older than five minutes
// is either done or repeated by then, so a later delivery would only mislead.
const pushTTL = 300

// WebPushSender sends real notifications with VAPID. It runs only where real keys exist: the test VPS.
type WebPushSender struct {
	publicKey  string
	privateKey string
	subject    string
	client     *http.Client
	logger     *slog.Logger
}

var _ Sender = (*WebPushSender)(nil)

func NewWebPushSender(publicKey, privateKey, subject string, logger *slog.Logger) *WebPushSender {
	return &WebPushSender{
		publicKey:  publicKey,
		privateKey: privateKey,
		// webpush-go v1.4 prefixes mailto: to any subject that does not start with https:, so it gets the
		// address alone; the doubled mailto:mailto: is rejected by Apple (tech.md §14 v7).
		subject: strings.TrimPrefix(subject, "mailto:"),
		client:  &http.Client{Timeout: sendTimeout},
		logger:  logger,
	}
}

// WithClient swaps the HTTP client, for tests against a local push service.
func (s *WebPushSender) WithClient(c *http.Client) *WebPushSender {
	s.client = c
	return s
}

func (s *WebPushSender) Send(ctx context.Context, sub Subscription, p Payload) (Result, error) {
	body, err := json.Marshal(p)
	if err != nil {
		return Result{}, fmt.Errorf("webpush: marshal payload: %w", err)
	}
	resp, err := webpush.SendNotificationWithContext(ctx, body,
		&webpush.Subscription{Endpoint: sub.Endpoint, Keys: webpush.Keys{P256dh: sub.P256dh, Auth: sub.Auth}},
		&webpush.Options{
			HTTPClient:      s.client,
			Subscriber:      s.subject,
			VAPIDPublicKey:  s.publicKey,
			VAPIDPrivateKey: s.privateKey,
			TTL:             pushTTL,
			Urgency:         webpush.UrgencyHigh,
		})
	if err != nil {
		return Result{}, fmt.Errorf("webpush: send: %w", err)
	}
	// Drain so the connection goes back to the pool. The status already decided the outcome, so a broken
	// body is only worth a log line.
	_, drainErr := io.Copy(io.Discard, resp.Body)
	if err := errors.Join(drainErr, resp.Body.Close()); err != nil {
		s.logger.Debug("webpush: discard response body", "err", err)
	}
	return Result{HTTPStatus: resp.StatusCode}, nil
}
