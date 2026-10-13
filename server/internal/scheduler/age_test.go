package scheduler_test

import (
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/scheduler"
)

// tech.md §8 v11, T28 of docs/audit-v1.md: /healthz reads this to decide whether the scheduler loop
// is still alive. New sets it to "now" so a request in the instant before the first tick does not
// see a false "never ticked".
func TestSchedulerAgeStartsAtZeroAndGrows(t *testing.T) {
	start := time.Date(2026, 10, 13, 12, 0, 0, 0, time.UTC)
	s := scheduler.New(scheduler.Config{
		Clock:  func() time.Time { return start },
		Logger: slog.New(slog.DiscardHandler),
		Writes: &sync.Mutex{},
	})
	require.Zero(t, s.Age(start))
	require.Equal(t, 5*time.Second, s.Age(start.Add(5*time.Second)))
}
