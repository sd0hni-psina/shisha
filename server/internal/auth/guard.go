package auth

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

// Guard admits requests with a valid "Authorization: Bearer <token>" and puts the claims in the context.
// Everything else gets 401 unauthorized in the unified format.
func Guard(i *Issuer, now func() time.Time) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			token, ok := bearer(r.Header.Get("Authorization"))
			if !ok {
				httpx.WriteError(w, r, fmt.Errorf("guard: missing bearer token: %w", domain.ErrUnauthorized))
				return
			}
			c, err := i.Parse(token, now())
			if err != nil {
				httpx.WriteError(w, r, fmt.Errorf("guard: %w", err))
				return
			}
			next.ServeHTTP(w, r.WithContext(WithClaims(r.Context(), c)))
		})
	}
}

// bearer extracts the token; the scheme is case-insensitive per RFC 7235.
func bearer(header string) (string, bool) {
	scheme, token, found := strings.Cut(header, " ")
	if !found || !strings.EqualFold(scheme, "Bearer") {
		return "", false
	}
	token = strings.TrimSpace(token)
	return token, token != ""
}
