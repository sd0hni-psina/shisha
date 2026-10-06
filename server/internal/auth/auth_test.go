package auth_test

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
)

var (
	secret = []byte("test-secret-test-secret-test-sec")
	t0     = time.Date(2026, 9, 23, 18, 0, 0, 0, time.UTC)
	claims = auth.Claims{StaffID: "staff-1", VenueID: "venue-1", Role: domain.RoleMaster, SessionID: "session-1"}
)

func TestIssueAndParseRoundTrip(t *testing.T) {
	i := auth.NewIssuer(secret, 30*time.Minute)
	token, err := i.Issue(claims, t0)
	require.NoError(t, err)

	got, err := i.Parse(token, t0.Add(29*time.Minute))
	require.NoError(t, err)
	require.Equal(t, claims, got)
}

func TestTokenCarriesTheClaimNamesOfTheSpec(t *testing.T) {
	token, err := auth.NewIssuer(secret, time.Minute).Issue(claims, t0)
	require.NoError(t, err)

	payload, err := base64.RawURLEncoding.DecodeString(strings.Split(token, ".")[1])
	require.NoError(t, err)
	var m map[string]any
	require.NoError(t, json.Unmarshal(payload, &m))
	require.Equal(t, "staff-1", m["sub"])
	require.Equal(t, "venue-1", m["venue_id"])
	require.Equal(t, "master", m["role"])
	require.Equal(t, "session-1", m["session_id"])
	require.Contains(t, m, "exp")
}

// sign builds a token outside the issuer, the way an attacker or a buggy client would.
func sign(t *testing.T, method jwt.SigningMethod, key any, c jwt.MapClaims) string {
	t.Helper()
	s, err := jwt.NewWithClaims(method, c).SignedString(key)
	require.NoError(t, err)
	return s
}

func validMap() jwt.MapClaims {
	return jwt.MapClaims{
		"sub": "staff-1", "venue_id": "venue-1", "role": "master", "session_id": "session-1",
		"iat": t0.Unix(), "exp": t0.Add(time.Hour).Unix(),
	}
}

func without(key string) jwt.MapClaims {
	m := validMap()
	delete(m, key)
	return m
}

func withValue(key string, v any) jwt.MapClaims {
	m := validMap()
	m[key] = v
	return m
}

func TestParseRejects(t *testing.T) {
	i := auth.NewIssuer(secret, 30*time.Minute)
	good, err := i.Issue(claims, t0)
	require.NoError(t, err)
	parts := strings.Split(good, ".")

	cases := []struct {
		name  string
		token string
		at    time.Time
	}{
		{"an expired token", good, t0.Add(31 * time.Minute)},
		{"a token issued in the future", good, t0.Add(-time.Minute)},
		{"an unsigned token with alg none", sign(t, jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, validMap()), t0},
		{"an HS384 token", sign(t, jwt.SigningMethodHS384, secret, validMap()), t0},
		{"an HS512 token", sign(t, jwt.SigningMethodHS512, secret, validMap()), t0},
		{"a token signed with another secret", sign(t, jwt.SigningMethodHS256, []byte("other-secret-other-secret-other!"), validMap()), t0},
		{"a tampered payload", parts[0] + "." + base64.RawURLEncoding.EncodeToString([]byte(`{"sub":"boss","venue_id":"venue-1","role":"owner","session_id":"s","exp":9999999999}`)) + "." + parts[2], t0},
		{"a token without expiry", sign(t, jwt.SigningMethodHS256, secret, without("exp")), t0},
		{"a token without sub", sign(t, jwt.SigningMethodHS256, secret, without("sub")), t0},
		{"a token without venue_id", sign(t, jwt.SigningMethodHS256, secret, without("venue_id")), t0},
		{"a token without session_id", sign(t, jwt.SigningMethodHS256, secret, without("session_id")), t0},
		{"a token with an unknown role", sign(t, jwt.SigningMethodHS256, secret, withValue("role", "root")), t0},
		{"garbage", "not.a.token", t0},
		{"an empty string", "", t0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := i.Parse(tc.token, tc.at)
			require.ErrorIs(t, err, domain.ErrUnauthorized)
		})
	}
}

func TestIssueRefusesIncompleteClaims(t *testing.T) {
	_, err := auth.NewIssuer(secret, time.Minute).Issue(auth.Claims{StaffID: "s"}, t0)
	require.Error(t, err)
}

func guarded(t *testing.T) (http.Handler, *auth.Claims) {
	t.Helper()
	var seen auth.Claims
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, ok := auth.ClaimsFrom(r.Context())
		require.True(t, ok)
		seen = c
		w.WriteHeader(http.StatusNoContent)
	})
	i := auth.NewIssuer(secret, 30*time.Minute)
	return auth.Guard(i, func() time.Time { return t0.Add(time.Minute) })(next), &seen
}

func TestGuard(t *testing.T) {
	token, err := auth.NewIssuer(secret, 30*time.Minute).Issue(claims, t0)
	require.NoError(t, err)

	cases := []struct {
		name       string
		header     string
		wantStatus int
	}{
		{"a valid bearer token passes and exposes the claims", "Bearer " + token, http.StatusNoContent},
		{"the scheme is case-insensitive", "bearer " + token, http.StatusNoContent},
		{"a missing header is unauthorized", "", http.StatusUnauthorized},
		{"another scheme is unauthorized", "Basic " + token, http.StatusUnauthorized},
		{"an empty bearer is unauthorized", "Bearer ", http.StatusUnauthorized},
		{"an invalid token is unauthorized", "Bearer nope", http.StatusUnauthorized},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, seen := guarded(t)
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/me", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)

			require.Equal(t, tc.wantStatus, rec.Code)
			if tc.wantStatus == http.StatusNoContent {
				require.Equal(t, claims, *seen)
				return
			}
			var body struct {
				Error struct {
					Code string `json:"code"`
				} `json:"error"`
			}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			require.Equal(t, "unauthorized", body.Error.Code)
		})
	}
}
