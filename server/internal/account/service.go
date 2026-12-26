package account

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/netip"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/ratelimit"
	"shisha/server/internal/staff"
	"shisha/server/internal/store"
	"shisha/server/internal/venue"
)

type Config struct {
	Pool       *pgxpool.Pool
	Accounts   *Repository
	StaffRepo  *staff.Repository
	Staff      *staff.Service
	VenueRepo  *venue.Repository
	Venues     *venue.Service
	Hasher     *auth.PasswordHasher
	Issuer     *auth.Issuer
	RefreshTTL time.Duration
	Clock      func() time.Time
	// Limits come from NewLimits; the process keeps one set.
	Limits *Limits
}

// Service holds the account scenarios of tech.md §8 v4: register, login, refresh and logout.
type Service struct {
	cfg Config
}

func NewService(cfg Config) *Service { return &Service{cfg: cfg} }

// Limits are the in-memory counters of tech.md §8 v10 for the owner's login and registration.
type Limits struct {
	loginAddr    *ratelimit.Limiter
	loginEmail   *ratelimit.Limiter
	registerAddr *ratelimit.Limiter
}

// NewLimits always counts failed logins per email, and counts logins and registrations per client
// address unless addrLimits is off.
func NewLimits(addrLimits bool) *Limits {
	l := &Limits{loginEmail: ratelimit.New(domain.LoginEmailWindows)}
	if addrLimits {
		l.loginAddr = ratelimit.New(domain.LoginAddrWindows)
		l.registerAddr = ratelimit.New(domain.RegisterAddrWindows)
	}
	return l
}

// RegisterInput is the body of POST /auth/register.
type RegisterInput struct {
	Email       string `json:"email"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
	VenueName   string `json:"venue_name"`
}

// LoginInput is the body of POST /auth/login.
type LoginInput struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// Register creates the account, its venue with the default plan, the owner and a session in one
// transaction, so a failure leaves no half-made venue behind. Every attempt with a valid body counts
// against the client address, a taken email too: each one costs a hash.
func (s *Service) Register(ctx context.Context, in RegisterInput, userAgent string, addr netip.Addr) (domain.AccountSession, string, error) {
	f := domain.Fields{}
	email := f.Email("email", in.Email)
	password := f.Password("password", in.Password)
	name := f.DisplayName("display_name", in.DisplayName)
	venueName := f.VenueName("venue_name", in.VenueName)
	if err := f.Err(); err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("register: %w", err)
	}
	if retry, limited := s.cfg.Limits.registerAddr.Take(domain.AddrKey(addr), s.cfg.Clock()); limited {
		return domain.AccountSession{}, "", fmt.Errorf("register: address limit: %w", &domain.RateLimitError{RetryAfterSec: retry})
	}
	// Hashing takes tens of milliseconds; it runs before the transaction holds a connection.
	hash, err := s.cfg.Hasher.Hash(ctx, password)
	if err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("register: %w", err)
	}
	deviceID, err := ownerDeviceID()
	if err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("register: %w", err)
	}

	now := s.cfg.Clock()
	var out domain.AccountSession
	var refresh string
	err = store.WithTx(ctx, s.cfg.Pool, func(tx pgx.Tx) error {
		accountID, inserted, err := s.cfg.Accounts.Insert(ctx, tx, email, hash, name, now)
		if err != nil {
			return err
		}
		if !inserted {
			return &domain.ValidationError{Fields: map[string]string{"email": domain.ReasonTaken}}
		}
		v, err := s.cfg.Venues.Create(ctx, tx, accountID, venueName)
		if err != nil {
			return err
		}
		// The owner's identity comes from a verified email and password, not an ambiguous code, so they
		// are confirmed immediately (tech.md §7 v13, P10).
		owner, err := s.cfg.StaffRepo.Create(ctx, tx, v.ID, accountID, name, domain.RoleOwner, &now)
		if err != nil {
			return err
		}
		tokens, err := s.cfg.Staff.StartSession(ctx, tx, owner, deviceID, userAgent, now)
		if err != nil {
			return err
		}
		out = domain.AccountSession{AccessToken: tokens.Access, Venue: v}
		refresh = tokens.Refresh
		return nil
	})
	if err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("register: %w", err)
	}
	return out, refresh, nil
}

var errBadCredentials = fmt.Errorf("wrong email or password: %w", domain.ErrUnauthorized)

// Login checks the password and opens a new session. An unknown email and a wrong password answer
// alike and take alike: the unknown one still runs a full hash. Every attempt with a valid body counts
// against the client address, a wrong pair also against the email (tech.md §8 v10).
func (s *Service) Login(ctx context.Context, in LoginInput, userAgent string, addr netip.Addr) (domain.AccountSession, string, error) {
	email := strings.TrimSpace(in.Email)
	f := domain.Fields{}
	if email == "" {
		f["email"] = domain.ReasonRequired
	}
	if in.Password == "" {
		f["password"] = domain.ReasonRequired
	}
	if err := f.Err(); err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("login: %w", err)
	}

	now := s.cfg.Clock()
	if retry, limited := s.cfg.Limits.loginAddr.Take(domain.AddrKey(addr), now); limited {
		return domain.AccountSession{}, "", fmt.Errorf("login: address limit: %w", &domain.RateLimitError{RetryAfterSec: retry})
	}
	// An unknown email has a key of its own too, so the limit does not reveal which accounts exist.
	emailKey := strings.ToLower(email)
	if retry, limited := s.cfg.Limits.loginEmail.Take(emailKey, now); limited {
		return domain.AccountSession{}, "", fmt.Errorf("login: email limit: %w", &domain.RateLimitError{RetryAfterSec: retry})
	}
	acc, err := s.checkPassword(ctx, email, in.Password)
	if !errors.Is(err, errBadCredentials) {
		s.cfg.Limits.loginEmail.Forgive(emailKey, now)
	}
	if err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("login: %w", err)
	}

	owner, err := s.cfg.StaffRepo.GetByAccount(ctx, s.cfg.Pool, acc.ID)
	if errors.Is(err, domain.ErrNotFound) {
		return domain.AccountSession{}, "", fmt.Errorf("login: account %s has no venue: %w", acc.ID, domain.ErrUnauthorized)
	}
	if err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("login: %w", err)
	}
	if owner.Blocked {
		return domain.AccountSession{}, "", fmt.Errorf("login: staff %s is blocked: %w", owner.ID, domain.ErrForbidden)
	}
	v, err := s.cfg.VenueRepo.GetByID(ctx, s.cfg.Pool, owner.VenueID)
	if err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("login: %w", err)
	}
	deviceID, err := ownerDeviceID()
	if err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("login: %w", err)
	}
	tokens, err := s.cfg.Staff.StartSession(ctx, s.cfg.Pool, owner, deviceID, userAgent, s.cfg.Clock())
	if err != nil {
		return domain.AccountSession{}, "", fmt.Errorf("login: %w", err)
	}
	return domain.AccountSession{AccessToken: tokens.Access, Venue: v}, tokens.Refresh, nil
}

// checkPassword finds the account of email and verifies password against it. An unknown email and a
// wrong password both give errBadCredentials after one full hash.
func (s *Service) checkPassword(ctx context.Context, email, password string) (Account, error) {
	acc, err := s.cfg.Accounts.GetByEmail(ctx, s.cfg.Pool, email)
	if errors.Is(err, domain.ErrNotFound) {
		if _, err := s.cfg.Hasher.Verify(ctx, "", password); err != nil {
			return Account{}, err
		}
		return Account{}, errBadCredentials
	}
	if err != nil {
		return Account{}, err
	}
	match, err := s.cfg.Hasher.Verify(ctx, acc.PasswordHash, password)
	if err != nil {
		return Account{}, err
	}
	if !match {
		return Account{}, errBadCredentials
	}
	return acc, nil
}

// Refresh trades a refresh cookie for a new access token and a new cookie. The rotation is
// conditional on the old hash, so of two refreshes racing with one cookie only one succeeds.
func (s *Service) Refresh(ctx context.Context, token string) (domain.AccessToken, string, error) {
	now := s.cfg.Clock()
	oldHash := auth.HashRefreshToken(token)
	sess, err := s.cfg.StaffRepo.SessionByRefreshHash(ctx, s.cfg.Pool, oldHash, now)
	if errors.Is(err, domain.ErrNotFound) {
		return domain.AccessToken{}, "", fmt.Errorf("refresh: unknown or revoked token: %w", domain.ErrUnauthorized)
	}
	if err != nil {
		return domain.AccessToken{}, "", fmt.Errorf("refresh: %w", err)
	}
	if now.Sub(sess.LastSeenAt) > s.cfg.RefreshTTL {
		return domain.AccessToken{}, "", fmt.Errorf("refresh: session %s expired: %w", sess.ID, domain.ErrUnauthorized)
	}
	if sess.Staff.Blocked {
		return domain.AccessToken{}, "", fmt.Errorf("refresh: staff %s is blocked: %w", sess.Staff.ID, domain.ErrForbidden)
	}

	refresh, newHash, err := auth.NewRefreshToken()
	if err != nil {
		return domain.AccessToken{}, "", fmt.Errorf("refresh: %w", err)
	}
	rotated, err := s.cfg.StaffRepo.RotateRefresh(ctx, s.cfg.Pool, sess.ID, oldHash, newHash, now)
	if err != nil {
		return domain.AccessToken{}, "", fmt.Errorf("refresh: %w", err)
	}
	if !rotated {
		return domain.AccessToken{}, "", fmt.Errorf("refresh: session %s rotated by another request: %w", sess.ID, domain.ErrUnauthorized)
	}
	m := sess.Staff
	access, err := s.cfg.Issuer.Issue(auth.Claims{StaffID: m.ID, VenueID: m.VenueID, Role: m.Role, SessionID: sess.ID}, now)
	if err != nil {
		return domain.AccessToken{}, "", fmt.Errorf("refresh: %w", err)
	}
	return domain.AccessToken{AccessToken: access}, refresh, nil
}

// Logout revokes the session of the cookie. With no cookie or an unknown one there is nothing to end.
func (s *Service) Logout(ctx context.Context, token string) error {
	if token == "" {
		return nil
	}
	if err := s.cfg.StaffRepo.RevokeByRefreshHash(ctx, s.cfg.Pool, auth.HashRefreshToken(token), s.cfg.Clock()); err != nil {
		return fmt.Errorf("logout: %w", err)
	}
	return nil
}

// ownerDeviceID names the device of an owner session (tech.md §8 v4): the login body has no
// device_id, so every owner login opens its own session.
func ownerDeviceID() (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("owner device id: %w", err)
	}
	return "account-" + hex.EncodeToString(b), nil
}
