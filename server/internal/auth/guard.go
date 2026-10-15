package auth

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

// Members confirms in the database that verified claims still stand: the member exists in the venue of
// the token, the session belongs to them and is not revoked, and they are not blocked (tech.md §8 v4).
// A signature alone cannot tell, since a token outlives a block or a logout by up to ACCESS_TTL.
// Implemented by staff.Service.
type Members interface {
	Authorize(ctx context.Context, c Claims) (domain.Staff, error)
}

// Guard admits requests with a valid "Authorization: Bearer <token>" whose member and session still
// stand, and puts the claims in the context with the role the database holds now. A missing or dead
// token or session gets 401 unauthorized, a blocked member 403 forbidden.
func Guard(i *Issuer, now func() time.Time, members Members) func(http.Handler) http.Handler {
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
			member, err := members.Authorize(r.Context(), c)
			if err != nil {
				httpx.WriteError(w, r, fmt.Errorf("guard: %w", err))
				return
			}
			c.Role = member.Role
			c.Confirmed = member.Confirmed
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
