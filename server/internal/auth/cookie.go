package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net/http"
	"strings"
	"time"
)

const (
	// RefreshCookieName is the refresh cookie of tech.md §8.
	RefreshCookieName = "hk_rt"
	// The browser sends the cookie to /auth/* only: other requests carry the access token.
	refreshCookiePath = "/api/v1/auth"
	refreshTokenBytes = 32
	// A real token is 43 characters; anything far longer is junk not worth hashing.
	maxRefreshTokenLen = 128
)

// NewRefreshToken returns an opaque token for the cookie and the hash staff_sessions keeps.
// The server never stores the token itself.
func NewRefreshToken() (token, hash string, err error) {
	b := make([]byte, refreshTokenBytes)
	if _, err := rand.Read(b); err != nil {
		return "", "", fmt.Errorf("refresh token: %w", err)
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, HashRefreshToken(token), nil
}

// HashRefreshToken is the hex SHA-256 stored in staff_sessions.refresh_token_hash.
// A fast hash is enough: the token has 256 bits of entropy, there is nothing to brute-force.
func HashRefreshToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// RefreshCookies writes and clears hk_rt with the flags of tech.md §8 v4. Secure and Domain depend on
// the environment: WebKit on Linux (libsoup), which Playwright runs in CI, drops a Secure cookie over
// plain http and a cookie with Domain=localhost. Production has https and a dotted domain, so it gets both.
type RefreshCookies struct {
	// Domain is COOKIE_DOMAIN. A single-label name such as localhost leaves the cookie host-only.
	Domain string
	// Secure is on in production and whenever PUBLIC_ORIGIN is https.
	Secure bool
	TTL    time.Duration
}

// Set hands the browser a new refresh token.
func (c RefreshCookies) Set(w http.ResponseWriter, token string) {
	http.SetCookie(w, c.cookie(token, int(c.TTL/time.Second)))
}

// Clear tells the browser to drop the cookie; the scope must match Set or the browser keeps it.
func (c RefreshCookies) Clear(w http.ResponseWriter) {
	http.SetCookie(w, c.cookie("", -1))
}

func (c RefreshCookies) cookie(value string, maxAge int) *http.Cookie {
	domain := ""
	if strings.Contains(c.Domain, ".") {
		domain = c.Domain
	}
	// Secure comes from config.SecureCookies, which is always true in production.
	return &http.Cookie{ //nolint:gosec // see above
		Name:     RefreshCookieName,
		Value:    value,
		Path:     refreshCookiePath,
		Domain:   domain,
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   c.Secure,
		SameSite: http.SameSiteLaxMode,
	}
}

// RefreshTokenFrom reads the refresh token the browser sent, if any.
func RefreshTokenFrom(r *http.Request) (string, bool) {
	c, err := r.Cookie(RefreshCookieName)
	if err != nil || c.Value == "" || len(c.Value) > maxRefreshTokenLen {
		return "", false
	}
	return c.Value, true
}
