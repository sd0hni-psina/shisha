package domain_test

import (
	"net/netip"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"pgregory.net/rapid"

	"shisha/server/internal/domain"
)

// tech.md §7 and §8 v10: every limit admits its last attempt and refuses the next one until the
// oldest attempt leaves the window.
func TestRetryAfterAtTheBoundariesOfEveryLimit(t *testing.T) {
	cases := []struct {
		name      string
		windows   []domain.Window
		attempts  []time.Time
		wantRetry int
		wantLimit bool
	}{
		{"join by address: nine failures in the minute allow the tenth", domain.JoinAddrWindows, ago(repeat(9, 30)...), 0, false},
		{"join by address: ten failures in the minute refuse the eleventh", domain.JoinAddrWindows, ago(repeat(10, 30)...), 30, true},
		{"join by address: twenty-nine failures in the hour allow the thirtieth", domain.JoinAddrWindows, ago(repeat(29, 1800)...), 0, false},
		{"join by address: thirty failures in the hour refuse until the oldest leaves the hour", domain.JoinAddrWindows, ago(repeat(30, 1800)...), 1800, true},
		{"login by address: ten attempts in the minute refuse the eleventh", domain.LoginAddrWindows, ago(repeat(10, 59)...), 1, true},
		{"login by address: thirty attempts in the hour refuse the next", domain.LoginAddrWindows, ago(repeat(30, 3599)...), 1, true},
		{"login by email: four failures in the minute allow the fifth", domain.LoginEmailWindows, ago(repeat(4, 10)...), 0, false},
		{"login by email: five failures in the minute refuse the sixth", domain.LoginEmailWindows, ago(repeat(5, 10)...), 50, true},
		{"login by email: twenty failures in the hour refuse the next", domain.LoginEmailWindows, ago(repeat(20, 600)...), 3000, true},
		{"register by address: four in the hour allow the fifth", domain.RegisterAddrWindows, ago(repeat(4, 100)...), 0, false},
		{"register by address: five in the hour refuse the sixth", domain.RegisterAddrWindows, ago(repeat(5, 100)...), 3500, true},
		{"register by address: an attempt exactly an hour old is outside the window", domain.RegisterAddrWindows, ago(3600, 1, 2, 3, 4), 0, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			retry, limited := domain.RetryAfter(tc.windows, tc.attempts, joinNow)
			require.Equal(t, tc.wantLimit, limited)
			require.Equal(t, tc.wantRetry, retry)
		})
	}
}

// Waiting the announced retry_after_sec always admits the next attempt for every v10 limit, and a
// refused attempt always gets a positive wait.
func TestRetryAfterIsHonestForEveryLimit(t *testing.T) {
	limits := [][]domain.Window{domain.JoinAddrWindows, domain.LoginAddrWindows, domain.LoginEmailWindows, domain.RegisterAddrWindows}
	rapid.Check(t, func(t *rapid.T) {
		windows := limits[rapid.IntRange(0, len(limits)-1).Draw(t, "limit")]
		n := rapid.IntRange(0, 60).Draw(t, "attempts")
		attempts := make([]time.Time, n)
		for i := range attempts {
			attempts[i] = joinNow.Add(-time.Duration(rapid.IntRange(0, 4000_000).Draw(t, "ms_ago")) * time.Millisecond)
		}
		retry, limited := domain.RetryAfter(windows, attempts, joinNow)
		if !limited {
			if retry != 0 {
				t.Fatalf("allowed with retry %d", retry)
			}
			return
		}
		if retry < 1 {
			t.Fatalf("limited with retry %d", retry)
		}
		if _, still := domain.RetryAfter(windows, attempts, joinNow.Add(time.Duration(retry)*time.Second)); still {
			t.Fatalf("still limited after waiting %d s", retry)
		}
	})
}

func TestLongestSpan(t *testing.T) {
	require.Equal(t, time.Hour, domain.LongestSpan(domain.LoginEmailWindows))
	require.Equal(t, time.Duration(0), domain.LongestSpan(nil))
}

// tech.md §7 v10: IPv4 counts whole, IPv6 by /64, IPv4 written as IPv6 counts as IPv4.
func TestAddrKey(t *testing.T) {
	cases := []struct {
		name, addr, want string
	}{
		{"IPv4 is the whole address", "203.0.113.7", "203.0.113.7"},
		{"IPv6 counts by its /64", "2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"},
		{"another host of the same /64 shares the key", "2001:db8:1:2::1", "2001:db8:1:2::/64"},
		{"IPv4 written as IPv6 counts as IPv4", "::ffff:203.0.113.7", "203.0.113.7"},
		{"a zone does not split the key", "fe80::1%eth0", "fe80::/64"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, domain.AddrKey(netip.MustParseAddr(tc.addr)))
		})
	}
	require.NotEqual(t, domain.AddrKey(netip.MustParseAddr("2001:db8:1:2::1")), domain.AddrKey(netip.MustParseAddr("2001:db8:1:3::1")), "the next /64 is another client")
}
