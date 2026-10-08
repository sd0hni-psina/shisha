package domain

import "time"

// joinWindows are the per-device limit of tech.md §7 "Код входа".
var joinWindows = []Window{
	{Span: time.Minute, Max: 5},
	{Span: time.Hour, Max: 20},
}

// JoinRetryAfter decides whether a device may make one more join attempt at now, given the times of its
// recorded attempts. When it may not, retryAfterSec is the whole number of seconds, rounded up, until
// every window has room again.
func JoinRetryAfter(attempts []time.Time, now time.Time) (retryAfterSec int, limited bool) {
	return RetryAfter(joinWindows, attempts, now)
}
