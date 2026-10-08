package ratelimit

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// tech.md §7 v10: 60 failed joins in a minute give one warning, then none until a minute has passed.
func TestCeilingReportsOncePerWindow(t *testing.T) {
	c := NewCeiling(3, time.Minute)
	for i := range 2 {
		_, reached := c.Hit(at(i))
		require.False(t, reached)
	}
	count, reached := c.Hit(at(2))
	require.True(t, reached)
	require.Equal(t, 3, count)

	_, reached = c.Hit(at(3))
	require.False(t, reached, "one report per window")
	_, reached = c.Hit(at(61))
	require.False(t, reached, "three events in the window, but the report was 59 s ago")
	_, reached = c.Hit(at(62))
	require.True(t, reached, "a minute after the report the ceiling reports again")

	_, reached = c.Hit(at(200))
	require.False(t, reached, "after a quiet spell one event is below the ceiling")
}

func TestCeilingHoldsAtMostMaxEvents(t *testing.T) {
	c := NewCeiling(3, time.Minute)
	for i := range 100 {
		c.Hit(at(i % 10))
	}
	require.Len(t, c.hits, 3)
}

func TestCeilingForgetsEventsOutsideTheWindow(t *testing.T) {
	c := NewCeiling(3, time.Minute)
	c.Hit(at(0))
	c.Hit(at(2))
	_, reached := c.Hit(at(60))
	require.False(t, reached, "the event exactly 60 s old is outside the window")
	_, reached = c.Hit(at(61))
	require.True(t, reached, "the events at 2, 60 and 61 s are in the window")
}
