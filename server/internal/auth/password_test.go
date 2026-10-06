package auth_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
)

// A low count keeps the suite fast under -race; production uses DefaultPasswordIterations.
const testIterations = 1000

func TestPasswordHashRoundTrip(t *testing.T) {
	h := auth.NewPasswordHasher(testIterations)
	encoded, err := h.Hash("kalyan-4815")
	require.NoError(t, err)

	require.True(t, h.Verify(encoded, "kalyan-4815"))
	require.False(t, h.Verify(encoded, "kalyan-4816"))
	require.False(t, h.Verify(encoded, ""))
}

// tech.md §8 v4: pbkdf2-sha256$<iterations>$<salt>$<key>, base64 without padding, 16-byte salt, 32-byte key.
func TestPasswordHashFormat(t *testing.T) {
	encoded, err := auth.NewPasswordHasher(testIterations).Hash("secret-password")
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
	a, err := h.Hash("same-password")
	require.NoError(t, err)
	b, err := h.Hash("same-password")
	require.NoError(t, err)
	require.NotEqual(t, a, b)
}

// The count travels in the string, so raising the default never locks out existing owners.
func TestVerifyReadsTheIterationCountFromTheHash(t *testing.T) {
	old, err := auth.NewPasswordHasher(testIterations).Hash("kalyan-4815")
	require.NoError(t, err)
	require.True(t, auth.NewPasswordHasher(testIterations*2).Verify(old, "kalyan-4815"))
}

func TestVerifyRejectsMalformedHashes(t *testing.T) {
	h := auth.NewPasswordHasher(testIterations)
	good, err := h.Hash("kalyan-4815")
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
			require.False(t, h.Verify(tc.encoded, "kalyan-4815"))
		})
	}
}
