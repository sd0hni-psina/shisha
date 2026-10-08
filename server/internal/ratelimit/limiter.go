// Package ratelimit keeps the in-memory attempt counters of tech.md §7 v10. They live in the
// process, not in the database, because fix v1.0.1 adds no migrations; a restart clears them.
package ratelimit

import (
	"slices"
	"sync"
	"time"

	"shisha/server/internal/domain"
)

// maxKeys bounds the memory a flood of fresh addresses can take (tech.md §7 v10).
const maxKeys = 100_000

// Limiter counts attempts per key against sliding windows. A nil Limiter never limits: it stands for
// a limit switched off by ADDR_LIMITS=off.
type Limiter struct {
	windows []domain.Window
	span    time.Duration
	maxKeys int

	mu      sync.Mutex
	hits    map[string][]time.Time
	sweptAt time.Time
}

func New(windows []domain.Window) *Limiter {
	return &Limiter{
		windows: windows,
		span:    domain.LongestSpan(windows),
		maxKeys: maxKeys,
		hits:    map[string][]time.Time{},
	}
}

// Take records an attempt of key at now when every window has room. Otherwise it records nothing and
// returns the wait. The check and the record share one lock, so parallel requests of one key cannot
// all pass before the first of them is counted.
func (l *Limiter) Take(key string, now time.Time) (retryAfterSec int, limited bool) {
	if l == nil {
		return 0, false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.sweep(now)
	hits := l.live(l.hits[key], now)
	if retry, limited := domain.RetryAfter(l.windows, hits, now); limited {
		l.hits[key] = hits
		return retry, true
	}
	if _, known := l.hits[key]; !known {
		l.makeRoom(now)
	}
	l.hits[key] = append(hits, now)
	return 0, false
}

// Forgive removes one attempt of key that Take recorded at at: the attempt turned out not to count,
// like a join with the right code.
func (l *Limiter) Forgive(key string, at time.Time) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	hits := l.hits[key]
	i := slices.IndexFunc(hits, func(t time.Time) bool { return t.Equal(at) })
	if i < 0 {
		return
	}
	hits = slices.Delete(hits, i, i+1)
	if len(hits) == 0 {
		delete(l.hits, key)
		return
	}
	l.hits[key] = hits
}

// live drops the attempts that no window counts any more.
func (l *Limiter) live(hits []time.Time, now time.Time) []time.Time {
	from := now.Add(-l.span)
	return slices.DeleteFunc(hits, func(t time.Time) bool { return !t.After(from) })
}

// sweep forgets the keys without live attempts once per span, so addresses seen once do not stay forever.
func (l *Limiter) sweep(now time.Time) {
	if now.Sub(l.sweptAt) < l.span {
		return
	}
	l.sweptAt = now
	l.dropIdle(now)
}

func (l *Limiter) dropIdle(now time.Time) {
	for key, hits := range l.hits {
		if hits = l.live(hits, now); len(hits) == 0 {
			delete(l.hits, key)
		} else {
			l.hits[key] = hits
		}
	}
}

// makeRoom keeps the map under maxKeys before a new key goes in: idle keys go first, then any.
func (l *Limiter) makeRoom(now time.Time) {
	if len(l.hits) < l.maxKeys {
		return
	}
	l.dropIdle(now)
	for key := range l.hits {
		if len(l.hits) < l.maxKeys {
			return
		}
		delete(l.hits, key)
	}
}
