package ratelimit

import (
	"sync"
	"time"
)

// Ceiling counts events of the whole server over one sliding window and reports when the count
// reaches max, at most once per window: a flood gives one warning a minute, not one a request.
type Ceiling struct {
	max  int
	span time.Duration

	mu         sync.Mutex
	hits       []time.Time
	reportedAt time.Time
	reported   bool
}

func NewCeiling(max int, span time.Duration) *Ceiling {
	return &Ceiling{max: max, span: span}
}

// Hit records one event at now. It reports the count in the window when the count has reached max and
// no report was made within the last span.
func (c *Ceiling) Hit(now time.Time) (count int, reached bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	from := now.Add(-c.span)
	kept := c.hits[:0]
	for _, t := range c.hits {
		if t.After(from) {
			kept = append(kept, t)
		}
	}
	// The ceiling only needs to know that max is reached, so it never holds more than max events.
	c.hits = append(kept, now)
	if len(c.hits) > c.max {
		c.hits = c.hits[len(c.hits)-c.max:]
	}
	if len(c.hits) < c.max || (c.reported && now.Sub(c.reportedAt) < c.span) {
		return len(c.hits), false
	}
	c.reported = true
	c.reportedAt = now
	return len(c.hits), true
}
