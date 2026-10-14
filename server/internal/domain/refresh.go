package domain

import "time"

// RefreshGraceWindow is how long a retry of a just-superseded refresh cookie still succeeds
// (tech.md §8 v12, T14): a lost response to POST /auth/refresh otherwise logs the master out
// mid-shift on bad hall Wi-Fi, even though the server already rotated the token.
const RefreshGraceWindow = 60 * time.Second

// WithinRefreshGrace reports whether a rotation that happened at lastSeenAt is still inside the
// grace window at now, so a retry presenting the hash it superseded may succeed instead of 401.
func WithinRefreshGrace(lastSeenAt, now time.Time) bool {
	return !now.After(lastSeenAt.Add(RefreshGraceWindow))
}
