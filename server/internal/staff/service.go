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
	"shisha/server/internal/realtime"
	"shisha/server/internal/store"
	"shisha/server/internal/venue"
)

// Service holds the staff scenarios: it opens the transaction and decides, repositories only read.
type Service struct {
	pool   *pgxpool.Pool
	staff  *Repository
	venues *venue.Repository
	layout *layout.Repository
	bus    realtime.Broadcaster
	issuer *auth.Issuer
	kick   Disconnector
	clock  func() time.Time
	limits *JoinLimits
}

// Disconnector cuts off the open sockets of a member; realtime.Hub implements it, tests record the call.
type Disconnector interface {
	DisconnectStaff(venueID, staffID string)
}

func NewService(pool *pgxpool.Pool, staff *Repository, venues *venue.Repository, layout *layout.Repository, bus realtime.Broadcaster, issuer *auth.Issuer, kick Disconnector, clock func() time.Time, limits *JoinLimits) *Service {
	return &Service{pool: pool, staff: staff, venues: venues, layout: layout, bus: bus, issuer: issuer, kick: kick, clock: clock, limits: limits}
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
		me = domain.Me{Staff: member, Venue: redactJoinCode(v, member.Role), Halls: halls}
		return nil
	})
	if err != nil {
		return domain.Me{}, fmt.Errorf("me: %w", err)
	}
	return me, nil
}

// redactJoinCode blanks the venue's join code for anyone but owner and admin (tech.md §7 v13, T6,
// replacing §11 v3's "join_code видят все роли"): GET /me, POST /join, POST /auth/login and POST
// /auth/register all answer through this so no response path leaks it to a master.
func redactJoinCode(v domain.Venue, role domain.Role) domain.Venue {
	if !role.SeesJoinCode() {
		v.JoinCode = ""
	}
	return v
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
		out = domain.JoinSession{AccessToken: tokens.Access, Venue: redactJoinCode(v, member.Role), Halls: halls}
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

// masterNamed finds the master of the venue with this name, ignoring case, or creates one. A record
// merged away no longer holds its name (tech.md §7 v14). The name of
// an owner or admin is taken: a code shared with every master must never grant more than a master.
func (s *Service) masterNamed(ctx context.Context, tx pgx.Tx, venueID, name string) (domain.Staff, error) {
	all, err := s.staff.ListByVenue(ctx, tx, venueID)
	if err != nil {
		return domain.Staff{}, err
	}
	taken := false
	for _, m := range all {
		if m.MergedInto != nil || !strings.EqualFold(m.DisplayName, name) {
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
	// A master the join code did not match waits for an administrator to confirm them (tech.md §7 v13,
	// P10): nil leaves confirmed_at null.
	return s.staff.Create(ctx, tx, venueID, "", name, domain.RoleMaster, nil)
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

// Patch is PATCH /staff/{staff_id} (tech.md §7 v8, v13, §8 v8). Checks run in the order of the
// contract: the role of who asks, the body, the member, the staff rules, the rename collision. A
// request that newly blocks the member revokes their sessions in the same transaction and cuts off
// their sockets after the commit, so a reconnect cannot slip in before the block is visible. Every
// request that writes publishes staff.updated.
func (s *Service) Patch(ctx context.Context, actor auth.Claims, staffID string, p domain.StaffPatch) (domain.Staff, error) {
	if !actor.Role.ManagesStaff() {
		return domain.Staff{}, fmt.Errorf("patch staff as %s: %w", actor.Role, domain.ErrForbidden)
	}
	p, err := domain.ValidateStaffPatch(p)
	if err != nil {
		return domain.Staff{}, fmt.Errorf("patch staff %s: %w", staffID, err)
	}
	var out domain.Staff
	var halls []domain.Hall
	err = store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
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
		if p.DisplayName != nil {
			collides, err := s.nameCollides(ctx, tx, actor.VenueID, staffID, *p.DisplayName)
			if err != nil {
				return err
			}
			if collides {
				return &domain.ValidationError{Fields: map[string]string{"display_name": domain.ReasonTaken}}
			}
		}
		out, err = s.staff.Update(ctx, tx, actor.VenueID, staffID, p, s.clock())
		if err != nil {
			return err
		}
		if out.Blocked && !target.Blocked {
			if err := s.staff.RevokeAllSessions(ctx, tx, out.ID, s.clock()); err != nil {
				return err
			}
		}
		halls, err = s.layout.ListHalls(ctx, tx, actor.VenueID)
		return err
	})
	if err != nil {
		return domain.Staff{}, fmt.Errorf("patch staff %s: %w", staffID, err)
	}
	s.publishUpdated(actor.VenueID, out.ID, halls)
	if out.Blocked && !p.Empty() {
		s.kick.DisconnectStaff(actor.VenueID, out.ID)
	}
	return out, nil
}

// publishUpdated tells every hall room of the venue that staffID changed (tech.md §9 v14), so the
// member's devices read GET /me again. Call it after the commit.
func (s *Service) publishUpdated(venueID, staffID string, halls []domain.Hall) {
	for _, h := range halls {
		s.bus.Publish(venueID, h.ID, realtime.TypeStaffUpdated, realtime.StaffUpdatedData{StaffID: staffID})
	}
}

// nameCollides reports whether another staff member of the venue, not merged away, already holds this
// name without regard to case (tech.md §7 v13): a rename follows the same uniqueness POST /join
// enforces on a new master, including across roles, so it cannot impersonate the owner or an admin.
func (s *Service) nameCollides(ctx context.Context, tx pgx.Tx, venueID, staffID, name string) (bool, error) {
	all, err := s.staff.ListByVenue(ctx, tx, venueID)
	if err != nil {
		return false, err
	}
	for _, m := range all {
		if m.ID == staffID || m.MergedInto != nil {
			continue
		}
		if strings.EqualFold(m.DisplayName, name) {
			return true, nil
		}
	}
	return false, nil
}

// Confirm is POST /staff/{staff_id}/confirm (tech.md §7 v13, P10): an administrator vouches for a new
// master's identity. Already confirmed answers 200 with the member as is and tells nobody.
func (s *Service) Confirm(ctx context.Context, actor auth.Claims, staffID string) (domain.Staff, error) {
	if !actor.Role.ManagesStaff() {
		return domain.Staff{}, fmt.Errorf("confirm staff as %s: %w", actor.Role, domain.ErrForbidden)
	}
	var out domain.Staff
	var halls []domain.Hall
	err := store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		target, err := s.staff.GetForUpdate(ctx, tx, actor.VenueID, staffID)
		if err != nil {
			return err
		}
		if target.Confirmed {
			out = target
			return nil
		}
		if out, err = s.staff.Confirm(ctx, tx, actor.VenueID, staffID, s.clock()); err != nil {
			return err
		}
		halls, err = s.layout.ListHalls(ctx, tx, actor.VenueID)
		return err
	})
	if err != nil {
		return domain.Staff{}, fmt.Errorf("confirm staff %s: %w", staffID, err)
	}
	s.publishUpdated(actor.VenueID, staffID, halls)
	return out, nil
}

// Merge is POST /staff/{staff_id}/merge (tech.md §7 v13, P10): folds a duplicate master record into
// the surviving one, reassigning every historical reference in one transaction. A retry with the same
// into_staff_id answers the survivor as is, without reassigning again.
func (s *Service) Merge(ctx context.Context, actor auth.Claims, staffID string, in domain.MergeInput) (domain.Staff, error) {
	if !actor.Role.ManagesStaff() {
		return domain.Staff{}, fmt.Errorf("merge staff as %s: %w", actor.Role, domain.ErrForbidden)
	}
	intoID, err := in.Check()
	if err != nil {
		return domain.Staff{}, fmt.Errorf("merge staff %s: %w", staffID, err)
	}
	if intoID == staffID {
		return domain.Staff{}, fmt.Errorf("merge staff %s into itself: %w", staffID,
			&domain.ValidationError{Fields: map[string]string{domain.FieldIntoStaffID: domain.ReasonFormat}})
	}
	var out domain.Staff
	var kick bool
	err = store.WithTx(ctx, s.pool, func(tx pgx.Tx) error {
		from, err := s.staff.GetForUpdate(ctx, tx, actor.VenueID, staffID)
		if err != nil {
			return err
		}
		into, err := s.staff.GetForUpdate(ctx, tx, actor.VenueID, intoID)
		if err != nil {
			return err
		}
		if from.MergedInto != nil && *from.MergedInto == into.ID {
			out = into
			return nil
		}
		if from.MergedInto != nil || into.MergedInto != nil || from.Role != domain.RoleMaster || into.Role != domain.RoleMaster {
			return fmt.Errorf("merge %s (%s, merged %v) into %s (%s, merged %v): %w",
				from.ID, from.Role, from.MergedInto != nil, into.ID, into.Role, into.MergedInto != nil, domain.ErrForbidden)
		}
		now := s.clock()
		if err := s.staff.CloseOpenShift(ctx, tx, from.ID, now); err != nil {
			return err
		}
		if err := s.staff.ReassignHistory(ctx, tx, from.ID, into.ID); err != nil {
			return err
		}
		if err := s.staff.RevokeAllSessions(ctx, tx, from.ID, now); err != nil {
			return err
		}
		if err := s.staff.SetMergedInto(ctx, tx, from.ID, into.ID, now); err != nil {
			return err
		}
		kick = true
		out, err = s.staff.GetByID(ctx, tx, actor.VenueID, into.ID)
		return err
	})
	if err != nil {
		return domain.Staff{}, fmt.Errorf("merge staff %s into %s: %w", staffID, intoID, err)
	}
	if kick {
		s.kick.DisconnectStaff(actor.VenueID, staffID)
	}
	return out, nil
}

// Sessions is GET /staff/{staff_id}/sessions (tech.md §7 v13, T6): the live devices of a member, for
// the staff screen's device list.
func (s *Service) Sessions(ctx context.Context, actor auth.Claims, staffID string) ([]domain.StaffSession, error) {
	if !actor.Role.ManagesStaff() {
		return nil, fmt.Errorf("list sessions as %s: %w", actor.Role, domain.ErrForbidden)
	}
	if _, err := s.staff.GetByID(ctx, s.pool, actor.VenueID, staffID); err != nil {
		return nil, fmt.Errorf("list sessions of %s: %w", staffID, err)
	}
	out, err := s.staff.ListSessions(ctx, s.pool, staffID)
	if err != nil {
		return nil, fmt.Errorf("list sessions of %s: %w", staffID, err)
	}
	return out, nil
}

// RevokeSessions is POST /staff/{staff_id}/sessions/revoke (tech.md §7 v13, T6): every device of the
// member signs out and returns to /join, without blocking them. Idempotent: already-revoked sessions
// are simply not touched again.
func (s *Service) RevokeSessions(ctx context.Context, actor auth.Claims, staffID string) error {
	if !actor.Role.ManagesStaff() {
		return fmt.Errorf("revoke sessions as %s: %w", actor.Role, domain.ErrForbidden)
	}
	target, err := s.staff.GetByID(ctx, s.pool, actor.VenueID, staffID)
	if err != nil {
		return fmt.Errorf("revoke sessions of %s: %w", staffID, err)
	}
	if err := s.staff.RevokeAllSessions(ctx, s.pool, target.ID, s.clock()); err != nil {
		return fmt.Errorf("revoke sessions of %s: %w", staffID, err)
	}
	s.kick.DisconnectStaff(actor.VenueID, target.ID)
	return nil
}

// truncate cuts s to at most n characters without splitting one.
func truncate(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}
