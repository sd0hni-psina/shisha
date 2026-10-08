package auth_test

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
)

// A low count keeps the suite fast under -race; production uses DefaultPasswordIterations.
const testIterations = 1000

func TestPasswordHashRoundTrip(t *testing.T) {
	h := auth.NewPasswordHasher(testIterations)
	encoded, err := h.Hash(t.Context(), "kalyan-4815")
	require.NoError(t, err)

	require.True(t, verify(t, h, encoded, "kalyan-4815"))
	require.False(t, verify(t, h, encoded, "kalyan-4816"))
	require.False(t, verify(t, h, encoded, ""))
}

func verify(t *testing.T, h *auth.PasswordHasher, encoded, password string) bool {
	t.Helper()
	ok, err := h.Verify(t.Context(), encoded, password)
	require.NoError(t, err)
	return ok
}

// tech.md §8 v4: pbkdf2-sha256$<iterations>$<salt>$<key>, base64 without padding, 16-byte salt, 32-byte key.
func TestPasswordHashFormat(t *testing.T) {
	encoded, err := auth.NewPasswordHasher(testIterations).Hash(t.Context(), "secret-password")
	require.NoError(t, err)
	parts := strings.Split(encoded, "$")
	require.Len(t, parts, 4)
	require.Equal(t, "pbkdf2-sha256", parts[0])
	require.Equal(t, "1000", parts[1])
	require.Len(t, parts[2], 22, "16 bytes in base64 without padding")
	require.Len(t, parts[3], 43, "32 bytes in base64 without padding")
	require.NotContains(t, encoded, "=")
}

func TestPasswordHashesDifferBySalt(t *testing.T) {
	h := auth.NewPasswordHasher(testIterations)
	a, err := h.Hash(t.Context(), "same-password")
	require.NoError(t, err)
	b, err := h.Hash(t.Context(), "same-password")
	require.NoError(t, err)
	require.NotEqual(t, a, b)
}

// The count travels in the string, so raising the default never locks out existing owners.
func TestVerifyReadsTheIterationCountFromTheHash(t *testing.T) {
	old, err := auth.NewPasswordHasher(testIterations).Hash(t.Context(), "kalyan-4815")
	require.NoError(t, err)
	require.True(t, verify(t, auth.NewPasswordHasher(testIterations*2), old, "kalyan-4815"))
}

func TestVerifyRejectsMalformedHashes(t *testing.T) {
	h := auth.NewPasswordHasher(testIterations)
	good, err := h.Hash(t.Context(), "kalyan-4815")
	require.NoError(t, err)
	parts := strings.Split(good, "$")

	cases := []struct {
		name    string
		encoded string
	}{
		{"an empty string, as for an unknown account", ""},
		{"the seed placeholder of slice 0", "!"},
		{"another algorithm", "bcrypt$" + strings.Join(parts[1:], "$")},
		{"a zero iteration count", strings.Join([]string{parts[0], "0", parts[2], parts[3]}, "$")},
		{"a huge iteration count", strings.Join([]string{parts[0], "999999999", parts[2], parts[3]}, "$")},
		{"a salt that is not base64", strings.Join([]string{parts[0], parts[1], "***", parts[3]}, "$")},
		{"a truncated key", strings.Join([]string{parts[0], parts[1], parts[2], parts[3][:10]}, "$")},
		{"a missing part", strings.Join(parts[:3], "$")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.False(t, verify(t, h, tc.encoded, "kalyan-4815"))
		})
	}
}

// tech.md §8 v10: at most two hashes run at once, whether they come from registration, a login or a
// login with an unknown email; the rest wait their turn.
func TestAtMostTwoHashesRunAtOnce(t *testing.T) {
	h := auth.NewPasswordHasher(testIterations)
	var running, peak atomic.Int32
	h.SetDerive(func(password string, salt []byte, iterations int) ([]byte, error) {
		n := running.Add(1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		time.Sleep(20 * time.Millisecond)
		running.Add(-1)
		return auth.Derive(password, salt, iterations)
	})
	encoded, err := h.Hash(t.Context(), "kalyan-4815")
	require.NoError(t, err)

	var wg sync.WaitGroup
	for i := range 12 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			switch i % 3 {
			case 0:
				_, err := h.Hash(t.Context(), "kalyan-4815")
				require.NoError(t, err)
			case 1:
				require.True(t, verify(t, h, encoded, "kalyan-4815"))
			default:
				require.False(t, verify(t, h, "", "kalyan-4815"))
			}
		}()
	}
	wg.Wait()
	require.Equal(t, int32(2), peak.Load())
}

// A request that leaves while it waits for a slot does not hash at all.
func TestAHashWaitEndsWithTheRequest(t *testing.T) {
	h := auth.NewPasswordHasher(testIterations)
	release := make(chan struct{})
	var derived atomic.Int32
	h.SetDerive(func(password string, salt []byte, iterations int) ([]byte, error) {
		derived.Add(1)
		<-release
		return auth.Derive(password, salt, iterations)
	})
	var busy sync.WaitGroup
	for range 2 {
		busy.Add(1)
		go func() {
			defer busy.Done()
			_, err := h.Hash(t.Context(), "kalyan-4815")
			require.NoError(t, err)
		}()
	}
	require.Eventually(t, func() bool { return derived.Load() == 2 }, time.Second, time.Millisecond)

	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	ok, err := h.Verify(ctx, "", "kalyan-4815")
	require.ErrorIs(t, err, context.DeadlineExceeded)
	require.False(t, ok)
	_, err = h.Hash(ctx, "kalyan-4815")
	require.ErrorIs(t, err, context.DeadlineExceeded)
	require.Equal(t, int32(2), derived.Load(), "the requests that gave up never derived")

	close(release)
	busy.Wait()
}
