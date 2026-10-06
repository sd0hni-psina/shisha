package domain_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"pgregory.net/rapid"

	"shisha/server/internal/domain"
)

var joinNow = time.Date(2026, 10, 6, 12, 0, 0, 0, time.UTC)

// ago lists attempts made the given numbers of seconds before joinNow.
func ago(seconds ...int) []time.Time {
	out := make([]time.Time, 0, len(seconds))
	for _, s := range seconds {
		out = append(out, joinNow.Add(-time.Duration(s)*time.Second))
	}
	return out
}

func repeat(n, secondsAgo int) []int {
	out := make([]int, n)
	for i := range out {
		out[i] = secondsAgo
	}
	return out
}

// tech.md §7: 5 attempts per minute and 20 per hour per device, retry_after_sec up to the first free slot.
func TestJoinRetryAfter(t *testing.T) {
	cases := []struct {
		name      string
		attempts  []time.Time
		wantRetry int
		wantLimit bool
	}{
		{"a device without attempts may join", nil, 0, false},
		{"four attempts in the minute still allow the fifth", ago(1, 2, 3, 4), 0, false},
		{"five attempts in the minute refuse the sixth until the oldest leaves the window", ago(10, 20, 30, 40, 50), 10, true},
		{"the order of attempts does not matter", ago(50, 10, 40, 20, 30), 10, true},
		{"an attempt exactly 60 seconds old is outside the minute window", ago(0, 1, 2, 3, 60), 0, false},
		{"a fractional wait rounds up to a whole second", []time.Time{joinNow.Add(-59500 * time.Millisecond), joinNow, joinNow, joinNow, joinNow}, 1, true},
		{"nineteen attempts in the hour still allow the twentieth", ago(append(repeat(15, 3000), 100, 200, 300, 400)...), 0, false},
		{"twenty attempts in the hour refuse until the oldest leaves the hour window", ago(append(repeat(16, 3000), 100, 200, 300, 400)...), 600, true},
		{"both windows full wait for the longer one", ago(append(repeat(15, 3000), 1, 2, 3, 4, 5)...), 600, true},
		{"an attempt in the future still counts", []time.Time{joinNow.Add(5 * time.Second), joinNow, joinNow, joinNow, joinNow}, 60, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			retry, limited := domain.JoinRetryAfter(tc.attempts, joinNow)
			require.Equal(t, tc.wantLimit, limited)
			require.Equal(t, tc.wantRetry, retry)
		})
	}
}

func TestJoinRetryAfterKeepsTheCallerSlice(t *testing.T) {
	attempts := ago(50, 10, 40, 20, 30)
	before := append([]time.Time(nil), attempts...)
	domain.JoinRetryAfter(attempts, joinNow)
	require.Equal(t, before, attempts)
}

// Waiting the announced retry_after_sec always admits the next attempt, and a refused device
// always gets a positive wait: the client never loops on a zero.
func TestJoinRetryAfterIsHonest(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		n := rapid.IntRange(0, 40).Draw(t, "attempts")
		attempts := make([]time.Time, n)
		for i := range attempts {
			attempts[i] = joinNow.Add(-time.Duration(rapid.IntRange(0, 4000_000).Draw(t, "ms_ago")) * time.Millisecond)
		}
		retry, limited := domain.JoinRetryAfter(attempts, joinNow)
		if !limited {
			if retry != 0 {
				t.Fatalf("allowed with retry %d", retry)
			}
			return
		}
		if retry < 1 {
			t.Fatalf("limited with retry %d", retry)
		}
		if _, still := domain.JoinRetryAfter(attempts, joinNow.Add(time.Duration(retry)*time.Second)); still {
			t.Fatalf("still limited after waiting %d s", retry)
		}
	})
}
