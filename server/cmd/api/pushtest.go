package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"time"

	"shisha/server/internal/domain"
	"shisha/server/internal/push"
)

// subscriptionJSON is what PushSubscription.toJSON() gives in the browser; the profile screen shows it.
type subscriptionJSON struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
}

// runPushTest sends one test notification to a subscription for the manual check of slice 0:
// the service worker shows it and a tap opens the app (tech.md §14 v3). A real delivery needs
// PUSH_PROVIDER=webpush with VAPID keys, which exist only on the test VPS.
func runPushTest(ctx context.Context, a app, args []string) error {
	fs := flag.NewFlagSet("pushtest", flag.ContinueOnError)
	file := fs.String("sub", "-", "file with the subscription JSON, - reads stdin")
	if err := fs.Parse(args); err != nil {
		return fmt.Errorf("pushtest flags: %w", err)
	}

	raw, err := readInput(*file)
	if err != nil {
		return fmt.Errorf("pushtest: %w", err)
	}
	var sub subscriptionJSON
	if err := json.Unmarshal(raw, &sub); err != nil {
		return fmt.Errorf("pushtest: subscription JSON: %w", err)
	}
	if sub.Endpoint == "" || sub.Keys.P256dh == "" || sub.Keys.Auth == "" {
		return errors.New("pushtest: subscription needs endpoint, keys.p256dh and keys.auth")
	}

	eventID := rand.Text()
	payload := push.Payload{
		Title:    "Тестовое уведомление",
		Body:     "Нажмите, чтобы открыть приложение",
		Tag:      "event-" + uuidLike(eventID),
		Renotify: true,
		Data: push.Data{
			EventID:  uuidLike(eventID),
			HookahID: uuidLike(rand.Text()),
			ObjectID: uuidLike(rand.Text()),
			HallID:   uuidLike(rand.Text()),
			Kind:     domain.KindCheck,
			DueAt:    time.Now().UTC(),
			// The profile screen exists in slice 0; hall screens arrive in slice 3.
			DeepLink: "/settings/profile",
		},
	}
	res, err := newSender(a).Send(ctx, push.Subscription{Endpoint: sub.Endpoint, P256dh: sub.Keys.P256dh, Auth: sub.Keys.Auth}, payload)
	if err != nil {
		return fmt.Errorf("pushtest: %w", err)
	}
	if _, err := fmt.Fprintf(os.Stdout, "provider %s, push service answered %d\n", a.cfg.PushProvider, res.HTTPStatus); err != nil {
		return fmt.Errorf("pushtest: print: %w", err)
	}
	return nil
}

func readInput(path string) ([]byte, error) {
	if path == "-" {
		b, err := io.ReadAll(os.Stdin)
		if err != nil {
			return nil, fmt.Errorf("read stdin: %w", err)
		}
		return b, nil
	}
	b, err := os.ReadFile(path) //nolint:gosec // an operator-supplied path on the operator's own machine
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", path, err)
	}
	return b, nil
}

// uuidLike shapes 26 random base32 characters into a lowercase uuid-looking id, which the service
// worker requires in data; no row has this id.
func uuidLike(s string) string {
	const hex = "0123456789abcdef"
	b := make([]byte, 32)
	for i := range b {
		b[i] = hex[int(s[i%len(s)])%16]
	}
	b[12] = '4'
	b[16] = '8'
	return fmt.Sprintf("%s-%s-%s-%s-%s", b[0:8], b[8:12], b[12:16], b[16:20], b[20:32])
}
