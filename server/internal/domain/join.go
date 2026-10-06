package domain

import (
	"slices"
	"time"
)

// joinWindow is one sliding window of the join rate limit (tech.md §7 "Код входа").
type joinWindow struct {
	span time.Duration
	max  int
}

var joinWindows = []joinWindow{
	{span: time.Minute, max: 5},
	{span: time.Hour, max: 20},
}

// JoinRetryAfter decides whether a device may make one more join attempt at now, given the times of its
// recorded attempts. When it may not, retryAfterSec is the whole number of seconds, rounded up, until
// every window has room again.
func JoinRetryAfter(attempts []time.Time, now time.Time) (retryAfterSec int, limited bool) {
	sorted := slices.Clone(attempts)
	slices.SortFunc(sorted, func(a, b time.Time) int { return a.Compare(b) })

	var wait time.Duration
	for _, w := range joinWindows {
		inWindow := sorted[firstAfter(sorted, now.Add(-w.span)):]
		if len(inWindow) < w.max {
			continue
		}
		// Room appears when enough of the oldest attempts age out to leave max-1 behind.
		frees := inWindow[len(inWindow)-w.max].Add(w.span)
		wait = max(wait, frees.Sub(now))
	}
	if wait <= 0 {
		return 0, false
	}
	secs := int((wait + time.Second - 1) / time.Second)
	return max(secs, 1), true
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
