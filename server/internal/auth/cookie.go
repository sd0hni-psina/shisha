package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net/http"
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

// RefreshCookies writes and clears hk_rt with the flags of tech.md §8 v4. The flags are the same in
// every environment: Chromium and WebKit accept Secure and Domain=localhost on http://localhost.
type RefreshCookies struct {
	Domain string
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
	return &http.Cookie{
		Name:     RefreshCookieName,
		Value:    value,
		Path:     refreshCookiePath,
		Domain:   c.Domain,
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   true,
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
