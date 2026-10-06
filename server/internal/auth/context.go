package auth

import "context"

type claimsKey struct{}

// WithClaims stores verified claims for the handlers below the guard.
func WithClaims(ctx context.Context, c Claims) context.Context {
	return context.WithValue(ctx, claimsKey{}, c)
}

// ClaimsFrom returns the claims the guard verified. ok is false on an unguarded route.
func ClaimsFrom(ctx context.Context) (Claims, bool) {
	c, ok := ctx.Value(claimsKey{}).(Claims)
	return c, ok
}
