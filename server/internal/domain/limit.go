package domain

import (
	"net/netip"
	"slices"
	"time"
)

// Window is one sliding window of a rate limit: at most Max attempts within the last Span.
type Window struct {
	Span time.Duration
	Max  int
}

// The address and owner limits of tech.md §7 and §8 v10.
var (
	// JoinAddrWindows count the failed POST /join of one client address.
	JoinAddrWindows = []Window{{Span: time.Minute, Max: 10}, {Span: time.Hour, Max: 30}}
	// LoginAddrWindows count every POST /auth/login of one client address: each one costs a hash.
	LoginAddrWindows = []Window{{Span: time.Minute, Max: 10}, {Span: time.Hour, Max: 30}}
	// LoginEmailWindows count the failed POST /auth/login for one email.
	LoginEmailWindows = []Window{{Span: time.Minute, Max: 5}, {Span: time.Hour, Max: 20}}
	// RegisterAddrWindows count every POST /auth/register of one client address.
	RegisterAddrWindows = []Window{{Span: time.Hour, Max: 5}}
)

// JoinFailureCeiling is the count of failed joins on the whole server within JoinFailureCeilingSpan
// that deserves a warning in the log (tech.md §7 v10).
const (
	JoinFailureCeiling     = 60
	JoinFailureCeilingSpan = time.Minute
)

// RetryAfter decides whether one more attempt fits every window at now, given the times of the
// recorded attempts. When it does not, retryAfterSec is the whole number of seconds, rounded up,
// until every window has room again.
func RetryAfter(windows []Window, attempts []time.Time, now time.Time) (retryAfterSec int, limited bool) {
	sorted := slices.Clone(attempts)
	slices.SortFunc(sorted, func(a, b time.Time) int { return a.Compare(b) })

	var wait time.Duration
	for _, w := range windows {
		inWindow := sorted[firstAfter(sorted, now.Add(-w.Span)):]
		if len(inWindow) < w.Max {
			continue
		}
		// Room appears when enough of the oldest attempts age out to leave Max-1 behind.
		frees := inWindow[len(inWindow)-w.Max].Add(w.Span)
		wait = max(wait, frees.Sub(now))
	}
	if wait <= 0 {
		return 0, false
	}
	secs := int((wait + time.Second - 1) / time.Second)
	return max(secs, 1), true
}

// LongestSpan is the span of the widest window: attempts older than it no longer matter.
func LongestSpan(windows []Window) time.Duration {
	var span time.Duration
	for _, w := range windows {
		span = max(span, w.Span)
	}
	return span
}

// AddrKey names the client address a limit counts (tech.md §7 v10). IPv4 counts as the whole
// address, IPv6 by its /64, since one host holds a whole /64 and moves within it at will. An IPv4
// address written as IPv6 counts as IPv4.
func AddrKey(addr netip.Addr) string {
	addr = addr.Unmap().WithZone("")
	if addr.Is6() {
		return netip.PrefixFrom(addr, 64).Masked().String()
	}
	return addr.String()
}

// firstAfter returns the index of the first sorted time strictly after t.
func firstAfter(sorted []time.Time, t time.Time) int {
	i, _ := slices.BinarySearchFunc(sorted, t, func(e, target time.Time) int {
		if e.After(target) {
			return 1
		}
		return -1
	})
	return i
}
