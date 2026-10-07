package domain

import "time"

// DeliveryStatus is the state of one push delivery (tech.md §6 push_deliveries.status).
type DeliveryStatus string

// Delivery statuses.
const (
	DeliveryQueued  DeliveryStatus = "queued"
	DeliverySent    DeliveryStatus = "sent"
	DeliveryFailed  DeliveryStatus = "failed"
	DeliveryExpired DeliveryStatus = "expired"
)

// MaxDeliveryRetries bounds the retries of one delivery after 429, 5xx or no answer (tech.md §7 v7).
const MaxDeliveryRetries = 3

// retryDelays are the waits before retry 1, 2 and 3 of tech.md §10: 5, 15 and 45 seconds.
var retryDelays = [MaxDeliveryRetries]time.Duration{5 * time.Second, 15 * time.Second, 45 * time.Second}

// DeliveryOutcome is what the worker records after one send.
type DeliveryOutcome struct {
	Status DeliveryStatus
	// RetryIn is the wait before the next try of a delivery that stays queued.
	RetryIn time.Duration
	// ExpireSubscription is set when the push service no longer knows the subscription.
	ExpireSubscription bool
}

// DecideDelivery maps the answer of a push service to a delivery outcome (tech.md §7 v7). answered is
// false when no answer arrived at all: a timeout or a broken connection counts as a 5xx. retries is how
// many times the delivery was already retried.
func DecideDelivery(httpStatus int, answered bool, retries int) DeliveryOutcome {
	switch {
	case answered && httpStatus >= 200 && httpStatus < 300:
		return DeliveryOutcome{Status: DeliverySent}
	case answered && (httpStatus == 404 || httpStatus == 410):
		// The app was removed or the subscription rotated: stop using it, keep sending to the rest.
		return DeliveryOutcome{Status: DeliveryExpired, ExpireSubscription: true}
	case !answered || httpStatus == 429 || httpStatus >= 500:
		if retries >= 0 && retries < MaxDeliveryRetries {
			return DeliveryOutcome{Status: DeliveryQueued, RetryIn: retryDelays[retries]}
		}
		return DeliveryOutcome{Status: DeliveryFailed}
	default:
		// Any other 4xx is a request we must fix; sending it again gets the same answer.
		return DeliveryOutcome{Status: DeliveryFailed}
	}
}
