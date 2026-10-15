package scheduler

import (
	"bytes"
	"context"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/hookah"
	"shisha/server/internal/push"
	"shisha/server/internal/store/storetest"
	"shisha/server/seed"
)

// White-box tests of tech.md §7 v12 (T13): the step deadline and the slow-step warning. They shrink
// the package vars instead of a real sleep, so an ordinary fast step deterministically "overruns" a
// budget set to nearly zero.

var stepTestNow = time.Date(2026, 10, 14, 12, 0, 0, 0, time.UTC)

func newTestScheduler(t *testing.T, logger *slog.Logger) *Scheduler {
	t.Helper()
	pool := storetest.New(t)
	_, err := seed.Run(t.Context(), pool, seed.Options{Now: stepTestNow})
	require.NoError(t, err)
	if logger == nil {
		logger = slog.New(slog.DiscardHandler)
	}
	return New(Config{
		Pool: pool, Hookahs: hookah.NewRepository(), Push: push.NewRepository(), Bus: noopBus{},
		Clock: func() time.Time { return stepTestNow }, Tick: time.Second, Logger: logger, Writes: &sync.Mutex{},
	})
}

type noopBus struct{}

func (noopBus) Publish(string, string, string, any) {}

func TestSlowStepLogsAWarning(t *testing.T) {
	orig := stepWarnThreshold
	stepWarnThreshold = 0
	t.Cleanup(func() { stepWarnThreshold = orig })

	var buf bytes.Buffer
	s := newTestScheduler(t, slog.New(slog.NewTextHandler(&buf, nil)))
	_, err := s.Tick(t.Context(), stepTestNow)
	require.NoError(t, err)
	require.Contains(t, buf.String(), "scheduler step slow")
	require.Contains(t, buf.String(), "step=fire_due")
}

func TestFastStepLogsNoWarning(t *testing.T) {
	var buf bytes.Buffer
	s := newTestScheduler(t, slog.New(slog.NewTextHandler(&buf, nil)))
	_, err := s.Tick(t.Context(), stepTestNow)
	require.NoError(t, err)
	require.NotContains(t, buf.String(), "scheduler step slow")
}

func TestStepDeadlineAbortsTheTick(t *testing.T) {
	orig := stepDeadline
	stepDeadline = time.Nanosecond
	t.Cleanup(func() { stepDeadline = orig })

	s := newTestScheduler(t, nil)
	_, err := s.Tick(t.Context(), stepTestNow)
	require.ErrorIs(t, err, context.DeadlineExceeded)
}
