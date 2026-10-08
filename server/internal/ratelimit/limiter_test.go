package ratelimit

import (
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
)

var t0 = time.Date(2026, 10, 8, 12, 0, 0, 0, time.UTC)

func at(sec int) time.Time { return t0.Add(time.Duration(sec) * time.Second) }

var twoPerMinute = []domain.Window{{Span: time.Minute, Max: 2}}

func TestTakeRecordsUntilTheWindowIsFull(t *testing.T) {
	l := New(twoPerMinute)
	_, limited := l.Take("a", at(0))
	require.False(t, limited)
	_, limited = l.Take("a", at(10))
	require.False(t, limited)

	retry, limited := l.Take("a", at(20))
	require.True(t, limited)
	require.Equal(t, 40, retry, "the first attempt leaves the window 60 s after it was made")

	_, limited = l.Take("b", at(20))
	require.False(t, limited, "keys count apart")

	_, limited = l.Take("a", at(60))
	require.False(t, limited, "the window slides")
}

// A refused attempt records nothing: repeating it does not push the wait further.
func TestARefusedTakeIsNotRecorded(t *testing.T) {
	l := New(twoPerMinute)
	l.Take("a", at(0))
	l.Take("a", at(1))
	first, _ := l.Take("a", at(30))
	second, limited := l.Take("a", at(30))
	require.True(t, limited)
	require.Equal(t, first, second)
	require.Len(t, l.hits["a"], 2)
}

func TestForgiveFreesTheSlotOfThatAttempt(t *testing.T) {
	l := New(twoPerMinute)
	l.Take("a", at(0))
	l.Take("a", at(5))
	l.Forgive("a", at(5))
	_, limited := l.Take("a", at(6))
	require.False(t, limited)

	l.Forgive("a", at(0))
	l.Forgive("a", at(6))
	require.NotContains(t, l.hits, "a", "a key without attempts is forgotten")
	l.Forgive("nobody", at(0))
}

func TestANilLimiterNeverLimits(t *testing.T) {
	var l *Limiter
	for range 100 {
		_, limited := l.Take("a", t0)
		require.False(t, limited)
	}
	l.Forgive("a", t0)
}

// tech.md §7 v10: parallel requests of one address do not slip through the limit together.
func TestParallelTakesOfOneKeyAdmitExactlyTheLimit(t *testing.T) {
	l := New(domain.JoinAddrWindows)
	var wg sync.WaitGroup
	var mu sync.Mutex
	admitted := 0
	for range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, limited := l.Take("a", t0); !limited {
				mu.Lock()
				admitted++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	require.Equal(t, 10, admitted)
}

func TestIdleKeysAreSweptOncePerSpan(t *testing.T) {
	l := New(twoPerMinute)
	l.Take("a", at(0))
	l.Take("b", at(30))
	l.Take("c", at(61))
	require.Equal(t, []string{"b", "c"}, keys(l), "the sweep at 61 s forgets a, b is still in its window")
}

// tech.md §7 v10: at most 100 000 addresses, idle ones are forgotten first.
func TestTheLimiterKeepsAtMostMaxKeys(t *testing.T) {
	l := New(twoPerMinute)
	require.Equal(t, 100_000, l.maxKeys)
	l.maxKeys = 3
	l.sweptAt = at(1000)

	l.Take("idle", at(0))
	l.Take("a", at(50))
	l.Take("b", at(50))
	l.Take("c", at(70))
	require.ElementsMatch(t, []string{"a", "b", "c"}, keys(l), "the idle key goes first")

	l.Take("d", at(71))
	require.Len(t, l.hits, 3, "with no idle key one of the live ones goes")
	require.Contains(t, l.hits, "d")

	l.Take("d", at(72))
	require.Len(t, l.hits, 3, "a known key makes no room")
}

func keys(l *Limiter) []string {
	out := make([]string, 0, len(l.hits))
	for k := range l.hits {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}
