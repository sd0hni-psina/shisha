package auth_test

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
)

func TestNewRefreshTokenIs32RandomBytesWithItsHash(t *testing.T) {
	token, hash, err := auth.NewRefreshToken()
	require.NoError(t, err)
	raw, err := base64.RawURLEncoding.DecodeString(token)
	require.NoError(t, err)
	require.Len(t, raw, 32)
	require.Equal(t, auth.HashRefreshToken(token), hash)
	require.Len(t, hash, 64, "hex SHA-256")

	other, _, err := auth.NewRefreshToken()
	require.NoError(t, err)
	require.NotEqual(t, token, other)
}

// tech.md §8: HttpOnly, Secure, SameSite=Lax, Path=/api/v1/auth, 90 days, domain from COOKIE_DOMAIN.
func TestRefreshCookieFlags(t *testing.T) {
	cookies := auth.RefreshCookies{Domain: "timer.example.kz", Secure: true, TTL: 2160 * time.Hour}
	rec := httptest.NewRecorder()
	cookies.Set(rec, "tok")

	header := rec.Header().Get("Set-Cookie")
	for _, part := range []string{"hk_rt=tok", "Path=/api/v1/auth", "Domain=timer.example.kz", "Max-Age=7776000", "HttpOnly", "Secure", "SameSite=Lax"} {
		require.Contains(t, header, part)
	}
}

// tech.md §8 v4: WebKit on Linux drops Secure over http and Domain=localhost, so a local http
// origin gets a host-only cookie without Secure.
func TestRefreshCookieOnALocalHTTPOrigin(t *testing.T) {
	rec := httptest.NewRecorder()
	auth.RefreshCookies{Domain: "localhost", Secure: false, TTL: time.Hour}.Set(rec, "tok")

	header := rec.Header().Get("Set-Cookie")
	require.NotContains(t, header, "Domain=")
	require.NotContains(t, header, "Secure")
	for _, part := range []string{"hk_rt=tok", "Path=/api/v1/auth", "HttpOnly", "SameSite=Lax"} {
		require.Contains(t, header, part)
	}
}

func TestClearedRefreshCookieExpiresWithTheSameScope(t *testing.T) {
	rec := httptest.NewRecorder()
	auth.RefreshCookies{Domain: "timer.example.kz", Secure: true, TTL: time.Hour}.Clear(rec)

	c := rec.Result().Cookies()
	require.Len(t, c, 1)
	require.Equal(t, "hk_rt", c[0].Name)
	require.Empty(t, c[0].Value)
	require.Negative(t, c[0].MaxAge)
	require.Equal(t, "/api/v1/auth", c[0].Path)
	require.Equal(t, "timer.example.kz", c[0].Domain)
	require.True(t, c[0].Secure)
	require.True(t, c[0].HttpOnly)
}

func TestRefreshTokenFrom(t *testing.T) {
	cases := []struct {
		name   string
		cookie string
		want   string
		ok     bool
	}{
		{"a present cookie is read", "hk_rt=abc", "abc", true},
		{"no cookie is absent", "", "", false},
		{"an empty value is absent", "hk_rt=", "", false},
		{"another cookie is ignored", "other=abc", "", false},
		{"an oversized value is absent", "hk_rt=" + strings.Repeat("a", 200), "", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/auth/refresh", nil)
			if tc.cookie != "" {
				req.Header.Set("Cookie", tc.cookie)
			}
			got, ok := auth.RefreshTokenFrom(req)
			require.Equal(t, tc.ok, ok)
			require.Equal(t, tc.want, got)
		})
	}
}
