package domain_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
)

func TestDecideDelivery(t *testing.T) {
	sent := domain.DeliveryOutcome{Status: domain.DeliverySent}
	expired := domain.DeliveryOutcome{Status: domain.DeliveryExpired, ExpireSubscription: true}
	failed := domain.DeliveryOutcome{Status: domain.DeliveryFailed}
	retryIn := func(d time.Duration) domain.DeliveryOutcome {
		return domain.DeliveryOutcome{Status: domain.DeliveryQueued, RetryIn: d}
	}

	cases := []struct {
		name     string
		status   int
		answered bool
		retries  int
		want     domain.DeliveryOutcome
	}{
		{"201 from the push service is sent", 201, true, 0, sent},
		{"any 2xx is sent, also on a retry", 204, true, 2, sent},
		{"410 from an uninstalled app expires the subscription", 410, true, 0, expired},
		{"404 for an unknown subscription expires it", 404, true, 1, expired},
		{"the first 429 retries in 5 seconds", 429, true, 0, retryIn(5 * time.Second)},
		{"the second 429 retries in 15 seconds", 429, true, 1, retryIn(15 * time.Second)},
		{"the third 429 retries in 45 seconds", 429, true, 2, retryIn(45 * time.Second)},
		{"the fourth 429 gives up", 429, true, 3, failed},
		{"a 500 retries like a 429", 500, true, 0, retryIn(5 * time.Second)},
		{"a 503 on the last retry gives up", 503, true, 3, failed},
		{"no answer at all retries like a 5xx", 0, false, 1, retryIn(15 * time.Second)},
		{"no answer on the last retry gives up", 0, false, 3, failed},
		{"a 400 is our bug and is not retried", 400, true, 0, failed},
		{"a 403 for a wrong VAPID key is not retried", 403, true, 0, failed},
		{"a 413 for a payload too large is not retried", 413, true, 0, failed},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, domain.DecideDelivery(tc.status, tc.answered, tc.retries))
		})
	}
}

// tech.md §7 v7: three retries at most, then the delivery gives up, whatever the push service says.
func TestDecideDeliveryNeverRetriesMoreThanThreeTimes(t *testing.T) {
	for _, status := range []int{0, 429, 500, 502, 503, 504} {
		retries := 0
		for {
			out := domain.DecideDelivery(status, status != 0, retries)
			if out.Status != domain.DeliveryQueued {
				require.Equal(t, domain.DeliveryFailed, out.Status)
				break
			}
			retries++
			require.LessOrEqual(t, retries, domain.MaxDeliveryRetries)
		}
		require.Equal(t, domain.MaxDeliveryRetries, retries)
	}
}
