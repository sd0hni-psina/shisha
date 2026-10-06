package auth_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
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

// members is the database side of the guard: a fixed answer per staff id.
type members map[string]struct {
	staff domain.Staff
	err   error
}

func (m members) Authorize(_ context.Context, c auth.Claims) (domain.Staff, error) {
	got, ok := m[c.StaffID]
	if !ok {
		return domain.Staff{}, domain.ErrUnauthorized
	}
	return got.staff, got.err
}

func guarded(t *testing.T, m members) (http.Handler, *auth.Claims) {
	t.Helper()
	var seen auth.Claims
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, ok := auth.ClaimsFrom(r.Context())
		require.True(t, ok)
		seen = c
		w.WriteHeader(http.StatusNoContent)
	})
	i := auth.NewIssuer(secret, 30*time.Minute)
	return auth.Guard(i, func() time.Time { return t0.Add(time.Minute) }, m)(next), &seen
}

func TestGuard(t *testing.T) {
	issue := func(staffID string) string {
		c := claims
		c.StaffID = staffID
		token, err := auth.NewIssuer(secret, 30*time.Minute).Issue(c, t0)
		require.NoError(t, err)
		return token
	}
	m := members{
		"staff-1":  {staff: domain.Staff{ID: "staff-1", Role: domain.RoleMaster}},
		"promoted": {staff: domain.Staff{ID: "promoted", Role: domain.RoleAdmin}},
		"blocked":  {err: fmt.Errorf("staff blocked: %w", domain.ErrForbidden)},
		"revoked":  {err: fmt.Errorf("session revoked: %w", domain.ErrUnauthorized)},
		"broken":   {err: errors.New("connection reset")},
	}

	cases := []struct {
		name       string
		header     string
		wantStatus int
		wantCode   string
		wantRole   domain.Role
	}{
		{"a valid bearer token passes and exposes the claims", "Bearer " + issue("staff-1"), http.StatusNoContent, "", domain.RoleMaster},
		{"the scheme is case-insensitive", "bearer " + issue("staff-1"), http.StatusNoContent, "", domain.RoleMaster},
		{"the role comes from the database, not from the token", "Bearer " + issue("promoted"), http.StatusNoContent, "", domain.RoleAdmin},
		{"a missing header is unauthorized", "", http.StatusUnauthorized, "unauthorized", ""},
		{"another scheme is unauthorized", "Basic " + issue("staff-1"), http.StatusUnauthorized, "unauthorized", ""},
		{"an empty bearer is unauthorized", "Bearer ", http.StatusUnauthorized, "unauthorized", ""},
		{"an invalid token is unauthorized", "Bearer nope", http.StatusUnauthorized, "unauthorized", ""},
		{"a blocked member is forbidden", "Bearer " + issue("blocked"), http.StatusForbidden, "forbidden", ""},
		{"a revoked session is unauthorized", "Bearer " + issue("revoked"), http.StatusUnauthorized, "unauthorized", ""},
		{"an unknown member is unauthorized", "Bearer " + issue("ghost"), http.StatusUnauthorized, "unauthorized", ""},
		{"a database failure is internal, not a pass", "Bearer " + issue("broken"), http.StatusInternalServerError, "internal", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, seen := guarded(t, m)
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/me", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)

			require.Equal(t, tc.wantStatus, rec.Code)
			if tc.wantStatus == http.StatusNoContent {
				require.Equal(t, tc.wantRole, seen.Role)
				require.Equal(t, claims.VenueID, seen.VenueID)
				require.Equal(t, claims.SessionID, seen.SessionID)
				return
			}
			var body struct {
				Error struct {
					Code string `json:"code"`
				} `json:"error"`
			}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			require.Equal(t, tc.wantCode, body.Error.Code)
		})
	}
}
