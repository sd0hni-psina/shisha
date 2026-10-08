package staff

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/netip"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/layout"
	"shisha/server/internal/ratelimit"
	"shisha/server/internal/store"
	"shisha/server/internal/venue"
)

// Service holds the staff scenarios: it opens the transaction and decides, repositories only read.
type Service struct {
	pool   *pgxpool.Pool
	staff  *Repository
	venues *venue.Repository
	layout *layout.Repository
	issuer *auth.Issuer
	kick   Disconnector
	clock  func() time.Time
	limits *JoinLimits
}

// Disconnector cuts off the open sockets of a member; realtime.Hub implements it, tests record the call.
type Disconnector interface {
	DisconnectStaff(venueID, staffID string)
}

func NewService(pool *pgxpool.Pool, staff *Repository, venues *venue.Repository, layout *layout.Repository, issuer *auth.Issuer, kick Disconnector, clock func() time.Time, limits *JoinLimits) *Service {
	return &Service{pool: pool, staff: staff, venues: venues, layout: layout, issuer: issuer, kick: kick, clock: clock, limits: limits}
}

// JoinLimits are the in-memory join counters of tech.md §7 v10, shared by every POST /join of the process.
type JoinLimits struct {
	addr     *ratelimit.Limiter
	failures *ratelimit.Ceiling
	logger   *slog.Logger
}

// NewJoinLimits counts failed joins per client address unless addrLimits is off, and warns in logger
// when the whole server reaches the failure ceiling.
func NewJoinLimits(addrLimits bool, logger *slog.Logger) *JoinLimits {
	l := &JoinLimits{failures: ratelimit.NewCeiling(domain.JoinFailureCeiling, domain.JoinFailureCeilingSpan), logger: logger}
	if addrLimits {
		l.addr = ratelimit.New(domain.JoinAddrWindows)
	}
	return l
}

// settle keeps the address attempt that Take recorded only for a wrong code and counts it toward the
// ceiling; any other outcome is not a guess at the code.
func (l *JoinLimits) settle(addrKey string, at time.Time, failed bool) {
	if !failed {
		l.addr.Forgive(addrKey, at)
		return
	}
	if count, reached := l.failures.Hit(at); reached {
		l.logger.Warn("join failures over ceiling", "failures", count, "window_sec", int(domain.JoinFailureCeilingSpan/time.Second))
	}
}

// Me is GET /me: the staff member, the venue and its halls, read in one transaction so the three
// parts agree. A token of a deleted member is unauthorized; a blocked member is forbidden (tech.md §8).
func (s *Service) Me(ctx context.Context, venueID, staffID string) (domain.Me, error) {
	var me domain.Me
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		member, err := s.member(ctx, tx, venueID, staffID)
		if err != nil {
			return err
		}
		v, err := s.venues.GetByID(ctx, tx, venueID)
		if err != nil {
			return err
		}
		halls, err := s.layout.ListHalls(ctx, tx, venueID)
		if err != nil {
			return err
		}
		me = domain.Me{Staff: member, Venue: v, Halls: halls}
		return nil
	})
	if err != nil {
		return domain.Me{}, fmt.Errorf("me: %w", err)
	}
	return me, nil
}

// Authorize confirms that verified claims still stand (tech.md §8 v4): the member exists in the venue of
// the token and holds the session, which is not revoked. A dead session is unauthorized, a blocked
// member forbidden. The guard and the WS handshake call it on every request.
func (s *Service) Authorize(ctx context.Context, c auth.Claims) (domain.Staff, error) {
	member, err := s.staff.GetBySession(ctx, s.pool, c.VenueID, c.StaffID, c.SessionID)
	if errors.Is(err, domain.ErrNotFound) {
		return domain.Staff{}, fmt.Errorf("authorize %s: session %s is gone: %w", c.StaffID, c.SessionID, domain.ErrUnauthorized)
	}
	if err != nil {
		return domain.Staff{}, fmt.Errorf("authorize %s: %w", c.StaffID, err)
	}
	if member.Blocked {
		return domain.Staff{}, fmt.Errorf("authorize %s: blocked: %w", c.StaffID, domain.ErrForbidden)
	}
	return member, nil
}

func (s *Service) member(ctx context.Context, q store.Querier, venueID, staffID string) (domain.Staff, error) {
	member, err := s.staff.GetByID(ctx, q, venueID, staffID)
	if errors.Is(err, domain.ErrNotFound) {
		// The token is valid but its owner is gone: the session is over.
		return domain.Staff{}, fmt.Errorf("staff %s no longer exists: %w", staffID, domain.ErrUnauthorized)
	}
	if err != nil {
		return domain.Staff{}, err
	}
	if member.Blocked {
		return domain.Staff{}, fmt.Errorf("staff %s is blocked: %w", staffID, domain.ErrForbidden)
	}
	return member, nil
}

// maxUserAgentLen bounds what a client can make the server store per session.
const maxUserAgentLen = 255

// Tokens are what a new or renewed session hands the device: the access token for the body and the
// refresh token for the hk_rt cookie.
type Tokens struct {
	Access  string
	Refresh string
}

// StartSession opens or renews the session of member on one device and signs its tokens
// (tech.md §8 v4). Join and the owner's login share it.
func (s *Service) StartSession(ctx context.Context, q store.Querier, member domain.Staff, deviceID, userAgent string, now time.Time) (Tokens, error) {
	refresh, hash, err := auth.NewRefreshToken()
	if err != nil {
		return Tokens{}, err
	}
	sessionID, err := s.staff.UpsertSession(ctx, q, member.ID, deviceID, truncate(userAgent, maxUserAgentLen), hash, now)
	if err != nil {
		return Tokens{}, err
	}
	access, err := s.issuer.Issue(auth.Claims{StaffID: member.ID, VenueID: member.VenueID, Role: member.Role, SessionID: sessionID}, now)
	if err != nil {
		return Tokens{}, err
	}
	return Tokens{Access: access, Refresh: refresh}, nil
}

// JoinInput is the body of POST /join.
type JoinInput struct {
	Code        string `json:"code"`
	DisplayName string `json:"display_name"`
	DeviceID    string `json:"device_id"`
}

// Join is POST /join (tech.md §7 and §8 v4, v10): rate limit per client address, then per device, venue
// by code, master by name, session per device. A refused attempt is still recorded, so the error is
// returned after the transaction that stores it commits.
func (s *Service) Join(ctx context.Context, in JoinInput, userAgent string, addr netip.Addr) (domain.JoinSession, string, error) {
	f := domain.Fields{}
	code := f.JoinCode("code", in.Code)
	name := f.DisplayName("display_name", in.DisplayName)
	deviceID := f.DeviceID("device_id", in.DeviceID)
	if err := f.Err(); err != nil {
		return domain.JoinSession{}, "", fmt.Errorf("join: %w", err)
	}

	now := s.clock()
	addrKey := domain.AddrKey(addr)
	if retry, limited := s.limits.addr.Take(addrKey, now); limited {
		return domain.JoinSession{}, "", fmt.Errorf("join: address limit: %w", &domain.RateLimitError{RetryAfterSec: retry})
	}
	var out domain.JoinSession
	var refresh string
	var refused error
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		if err := s.staff.LockDevice(ctx, tx, deviceID); err != nil {
			return err
		}
		attempts, err := s.staff.JoinAttemptsSince(ctx, tx, deviceID, now.Add(-time.Hour))
		if err != nil {
			return err
		}
		if retry, limited := domain.JoinRetryAfter(attempts, now); limited {
			return &domain.RateLimitError{RetryAfterSec: retry}
		}

		v, err := s.venues.GetByJoinCode(ctx, tx, code)
		if errors.Is(err, domain.ErrNotFound) {
			refused = domain.ErrInvalidJoinCode
			return s.staff.RecordJoinAttempt(ctx, tx, deviceID, code, false, now)
		}
		if err != nil {
			return err
		}
		if err := s.staff.RecordJoinAttempt(ctx, tx, deviceID, code, true, now); err != nil {
			return err
		}

		if err := s.staff.LockVenueJoins(ctx, tx, v.ID); err != nil {
			return err
		}
		member, err := s.masterNamed(ctx, tx, v.ID, name)
		if errors.Is(err, domain.ErrValidation) || errors.Is(err, domain.ErrForbidden) {
			refused = err
			return nil
		}
		if err != nil {
			return err
		}

		tokens, err := s.StartSession(ctx, tx, member, deviceID, userAgent, now)
		if err != nil {
			return err
		}
		halls, err := s.layout.ListHalls(ctx, tx, v.ID)
		if err != nil {
			return err
		}
		out = domain.JoinSession{AccessToken: tokens.Access, Venue: v, Halls: halls}
		refresh = tokens.Refresh
		return nil
	})
	s.limits.settle(addrKey, now, err == nil && errors.Is(refused, domain.ErrInvalidJoinCode))
	if err != nil {
		return domain.JoinSession{}, "", fmt.Errorf("join: %w", err)
	}
	if refused != nil {
		return domain.JoinSession{}, "", fmt.Errorf("join: %w", refused)
	}
	return out, refresh, nil
}

// masterNamed finds the master of the venue with this name, ignoring case, or creates one. The name of
// an owner or admin is taken: a code shared with every master must never grant more than a master.
func (s *Service) masterNamed(ctx context.Context, tx pgx.Tx, venueID, name string) (domain.Staff, error) {
	all, err := s.staff.ListByVenue(ctx, tx, venueID)
	if err != nil {
		return domain.Staff{}, err
	}
	taken := false
	for _, m := range all {
		if !strings.EqualFold(m.DisplayName, name) {
			continue
		}
		if m.Role != domain.RoleMaster {
			taken = true
			continue
		}
		if m.Blocked {
			return domain.Staff{}, fmt.Errorf("master %s is blocked: %w", m.ID, domain.ErrForbidden)
		}
		return m, nil
	}
	if taken {
		return domain.Staff{}, &domain.ValidationError{Fields: map[string]string{"display_name": domain.ReasonTaken}}
	}
	return s.staff.Create(ctx, tx, venueID, "", name, domain.RoleMaster)
}

// UpdateTheme is PATCH /me: a nil theme changes nothing and returns the member as is.
func (s *Service) UpdateTheme(ctx context.Context, venueID, staffID string, theme *domain.Theme) (domain.Staff, error) {
	if theme == nil {
		member, err := s.member(ctx, s.pool, venueID, staffID)
		if err != nil {
			return domain.Staff{}, fmt.Errorf("patch me: %w", err)
		}
		return member, nil
	}
	if !theme.Valid() {
		return domain.Staff{}, fmt.Errorf("patch me: %w", &domain.ValidationError{Fields: map[string]string{"theme": domain.ReasonFormat}})
	}
	member, err := s.staff.UpdateTheme(ctx, s.pool, venueID, staffID, *theme)
	if errors.Is(err, domain.ErrNotFound) {
		return domain.Staff{}, fmt.Errorf("patch me: staff %s is gone: %w", staffID, domain.ErrUnauthorized)
	}
	if err != nil {
		return domain.Staff{}, fmt.Errorf("patch me: %w", err)
	}
	return member, nil
}

// List is GET /venues/current/staff: every member of the venue, blocked ones too (tech.md §8 v8).
func (s *Service) List(ctx context.Context, venueID string, role domain.Role) ([]domain.Staff, error) {
	if !role.ManagesStaff() {
		return nil, fmt.Errorf("list staff as %s: %w", role, domain.ErrForbidden)
	}
	all, err := s.staff.ListByVenue(ctx, s.pool, venueID)
	if err != nil {
		return nil, fmt.Errorf("list staff: %w", err)
	}
	return all, nil
}

// Patch is PATCH /staff/{staff_id} (tech.md §7 v8, §8 v8). Checks run in the order of the contract: the
// role of who asks, the body, the member, the staff rules. A request that writes and leaves the member
// blocked cuts off their sockets after the commit, so a reconnect cannot slip in before the block is
// visible to the handshake.
func (s *Service) Patch(ctx context.Context, actor auth.Claims, staffID string, p domain.StaffPatch) (domain.Staff, error) {
	if !actor.Role.ManagesStaff() {
		return domain.Staff{}, fmt.Errorf("patch staff as %s: %w", actor.Role, domain.ErrForbidden)
	}
	if err := domain.ValidateStaffPatch(p); err != nil {
		return domain.Staff{}, fmt.Errorf("patch staff %s: %w", staffID, err)
	}
	var out domain.Staff
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		target, err := s.staff.GetForUpdate(ctx, tx, actor.VenueID, staffID)
		if err != nil {
			return err
		}
		if err := domain.DecideStaffPatch(domain.Staff{ID: actor.StaffID, Role: actor.Role}, target, p); err != nil {
			return err
		}
		if p.Empty() {
			out = target
			return nil
		}
		out, err = s.staff.Update(ctx, tx, actor.VenueID, staffID, p, s.clock())
		return err
	})
	if err != nil {
		return domain.Staff{}, fmt.Errorf("patch staff %s: %w", staffID, err)
	}
	if out.Blocked && !p.Empty() {
		s.kick.DisconnectStaff(actor.VenueID, out.ID)
	}
	return out, nil
}

// truncate cuts s to at most n characters without splitting one.
func truncate(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}
