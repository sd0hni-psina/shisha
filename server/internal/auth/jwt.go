// Package auth issues and checks access tokens (tech.md §8) and guards routes with them.
package auth

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"shisha/server/internal/domain"
)

// Claims are the access token claims of tech.md §8. StaffID travels as the standard "sub".
type Claims struct {
	StaffID   string
	VenueID   string
	Role      domain.Role
	SessionID string
	// Confirmed mirrors the staff row the guard just read (tech.md §7 v13, P10), refreshed on every
	// request the same way Role is: a confirmation takes effect without a new token.
	Confirmed bool
}

type tokenClaims struct {
	VenueID   string `json:"venue_id"`
	Role      string `json:"role"`
	SessionID string `json:"session_id"`
	jwt.RegisteredClaims
}

// Issuer signs and verifies access tokens with one HS256 secret.
type Issuer struct {
	secret []byte
	ttl    time.Duration
}

func NewIssuer(secret []byte, ttl time.Duration) *Issuer {
	return &Issuer{secret: secret, ttl: ttl}
}

// TTL is the lifetime of tokens this issuer signs.
func (i *Issuer) TTL() time.Duration { return i.ttl }

// Issue signs claims valid from now for the issuer's TTL.
func (i *Issuer) Issue(c Claims, now time.Time) (string, error) {
	return i.IssueFor(c, now, i.ttl)
}

// IssueFor signs claims with an explicit lifetime; the dev token command uses it.
func (i *Issuer) IssueFor(c Claims, now time.Time, ttl time.Duration) (string, error) {
	if err := validate(c); err != nil {
		return "", fmt.Errorf("issue token: %w", err)
	}
	tc := tokenClaims{
		VenueID:   c.VenueID,
		Role:      string(c.Role),
		SessionID: c.SessionID,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   c.StaffID,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, tc).SignedString(i.secret)
	if err != nil {
		return "", fmt.Errorf("sign token: %w", err)
	}
	return signed, nil
}

// Parse verifies the signature and expiry at now. Only HS256 is accepted, which also rules out "none"
// and algorithm-confusion tokens. Every failure wraps domain.ErrUnauthorized.
func (i *Issuer) Parse(token string, now time.Time) (Claims, error) {
	var tc tokenClaims
	_, err := jwt.ParseWithClaims(token, &tc,
		func(*jwt.Token) (any, error) { return i.secret, nil },
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithTimeFunc(func() time.Time { return now }),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
	)
	if err != nil {
		return Claims{}, fmt.Errorf("parse token: %w: %w", domain.ErrUnauthorized, err)
	}
	c := Claims{StaffID: tc.Subject, VenueID: tc.VenueID, Role: domain.Role(tc.Role), SessionID: tc.SessionID}
	if err := validate(c); err != nil {
		return Claims{}, fmt.Errorf("parse token: %w: %w", domain.ErrUnauthorized, err)
	}
	return c, nil
}

func validate(c Claims) error {
	switch {
	case c.StaffID == "":
		return errors.New("missing sub")
	case c.VenueID == "":
		return errors.New("missing venue_id")
	case c.SessionID == "":
		return errors.New("missing session_id")
	case !c.Role.Valid():
		return fmt.Errorf("unknown role %q", c.Role)
	}
	return nil
}
