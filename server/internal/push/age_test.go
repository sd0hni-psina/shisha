package push_test

import (
	"log/slog"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/push"
)

// tech.md §8 v11, T28 of docs/audit-v1.md: /healthz reads this to decide whether the push worker
// loop is still alive. NewWorker sets it to "now" for the same reason as scheduler.New.
func TestWorkerAgeStartsAtZeroAndGrows(t *testing.T) {
	start := time.Date(2026, 10, 13, 12, 0, 0, 0, time.UTC)
	w := push.NewWorker(push.WorkerConfig{
		Clock:  func() time.Time { return start },
		Logger: slog.New(slog.DiscardHandler),
	})
	require.Zero(t, w.Age(start))
	require.Equal(t, 5*time.Second, w.Age(start.Add(5*time.Second)))
}
