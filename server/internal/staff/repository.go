// Package staff owns venue staff: the GET /me vertical is the template every later slice copies
// (CLAUDE.md §4): repository (SQL only) → service (scenario, transaction) → handler (HTTP only).
package staff

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// Repository is SQL and mapping only: no rules, no branching on roles.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

// staffColumns and staffJoin read a member with the display name of whoever it was merged into
// (tech.md §7 v13, P10) and with the open shift (§7 v14, P2). Both joins match at most one row: m by
// primary key, sh by shifts_open_staff_key.
const staffColumns = `s.id, s.venue_id, s.display_name, s.role, s.theme, s.blocked_at is not null,
	s.confirmed_at is not null, s.merged_into, m.display_name, sh.id is not null, sh.started_at`
const staffJoin = `left join staff m on m.id = s.merged_into
	left join shifts sh on sh.staff_id = s.id and sh.ended_at is null`

func scanStaff(row interface{ Scan(dest ...any) error }) (domain.Staff, error) {
	var s domain.Staff
	err := row.Scan(&s.ID, &s.VenueID, &s.DisplayName, &s.Role, &s.Theme, &s.Blocked,
		&s.Confirmed, &s.MergedInto, &s.MergedIntoName, &s.OnShift, &s.ShiftStartedAt)
	return s, err
}

// GetByID returns a staff member of the venue; a member of another venue is not found.
func (r *Repository) GetByID(ctx context.Context, q store.Querier, venueID, staffID string) (domain.Staff, error) {
	s, err := scanStaff(q.QueryRow(ctx,
		`select `+staffColumns+` from staff s `+staffJoin+` where s.id = $1 and s.venue_id = $2`, staffID, venueID))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("get staff %s: %w", staffID, store.NotFound(err))
	}
	return s, nil
}

// GetForUpdate returns a member of the venue and locks its row for the rest of the transaction, so two
// edits of one member run one after the other. The lock is scoped to the member's own row: the left
// joined merged_into record and shift are read as they stand, not locked.
func (r *Repository) GetForUpdate(ctx context.Context, tx pgx.Tx, venueID, staffID string) (domain.Staff, error) {
	s, err := scanStaff(tx.QueryRow(ctx,
		`select `+staffColumns+` from staff s `+staffJoin+` where s.id = $1 and s.venue_id = $2 for update of s`, staffID, venueID))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("get staff %s for update: %w", staffID, store.NotFound(err))
	}
	return s, nil
}

// Update writes the fields the patch carries. A block keeps the first blocked_at, an unblock clears it.
// A nil DisplayName leaves the name as it is.
func (r *Repository) Update(ctx context.Context, q store.Querier, venueID, staffID string, p domain.StaffPatch, now time.Time) (domain.Staff, error) {
	s, err := scanStaff(q.QueryRow(ctx, `
		with updated as (
			update staff set
			  role = coalesce($3, role),
			  display_name = coalesce($6, display_name),
			  blocked_at = case when $4::bool is null then blocked_at when $4 then coalesce(blocked_at, $5) else null end
			where id = $1 and venue_id = $2
			returning *
		)
		select `+staffColumns+` from updated s `+staffJoin,
		staffID, venueID, p.Role, p.Blocked, now, p.DisplayName))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("update staff %s: %w", staffID, store.NotFound(err))
	}
	return s, nil
}

// Confirm marks a staff member confirmed once (tech.md §7 v13, P10): a member already confirmed keeps
// their original confirmed_at, so the call is idempotent.
func (r *Repository) Confirm(ctx context.Context, q store.Querier, venueID, staffID string, now time.Time) (domain.Staff, error) {
	s, err := scanStaff(q.QueryRow(ctx, `
		with updated as (
			update staff set confirmed_at = coalesce(confirmed_at, $3)
			where id = $1 and venue_id = $2
			returning *
		)
		select `+staffColumns+` from updated s `+staffJoin, staffID, venueID, now))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("confirm staff %s: %w", staffID, store.NotFound(err))
	}
	return s, nil
}

// CloseOpenShift ends a staff member's open shift, if it has one, without recording who closed it:
// a merge calls this on the record being folded away so shifts.staff_id can be reassigned to the
// surviving record without colliding with shifts_open_staff_key (tech.md §7 v13, P10).
func (r *Repository) CloseOpenShift(ctx context.Context, tx pgx.Tx, staffID string, now time.Time) error {
	if _, err := tx.Exec(ctx, `update shifts set ended_at = $2 where staff_id = $1 and ended_at is null`, staffID, now); err != nil {
		return fmt.Errorf("close open shift of %s before merge: %w", staffID, err)
	}
	return nil
}

// ReassignHistory moves every past reference from fromID to intoID: who started, finished, claimed,
// confirmed or transferred a hookah, and the shifts fromID worked or force-closed (tech.md §7 v13,
// P10). Call CloseOpenShift on fromID first, so this never fights shifts_open_staff_key.
func (r *Repository) ReassignHistory(ctx context.Context, tx pgx.Tx, fromID, intoID string) error {
	stmts := []string{
		`update hookahs set started_by = $2 where started_by = $1`,
		`update hookahs set finished_by = $2 where finished_by = $1`,
		`update service_events set claimed_by = $2 where claimed_by = $1`,
		`update service_events set confirmed_by = $2 where confirmed_by = $1`,
		`update hookah_transfers set moved_by = $2 where moved_by = $1`,
		`update shifts set staff_id = $2 where staff_id = $1`,
		`update shifts set ended_by = $2 where ended_by = $1`,
	}
	for _, stmt := range stmts {
		if _, err := tx.Exec(ctx, stmt, fromID, intoID); err != nil {
			return fmt.Errorf("reassign history %s to %s: %w", fromID, intoID, err)
		}
	}
	return nil
}

// SetMergedInto folds fromID into intoID: fromID stops resolving by join code and is blocked, if it
// was not already, so a stale session cannot keep acting under the dissolved identity.
func (r *Repository) SetMergedInto(ctx context.Context, tx pgx.Tx, fromID, intoID string, now time.Time) error {
	if _, err := tx.Exec(ctx,
		`update staff set merged_into = $2, blocked_at = coalesce(blocked_at, $3) where id = $1`,
		fromID, intoID, now); err != nil {
		return fmt.Errorf("merge %s into %s: %w", fromID, intoID, err)
	}
	return nil
}

// ListSessions returns the live sessions of a staff member, most recently active first, for the
// device list of tech.md §12 v13 (T6). The refresh token hash never leaves the repository.
func (r *Repository) ListSessions(ctx context.Context, q store.Querier, staffID string) ([]domain.StaffSession, error) {
	rows, err := q.Query(ctx, `
		select id, user_agent, created_at, last_seen_at from staff_sessions
		where staff_id = $1 and revoked_at is null
		order by last_seen_at desc`, staffID)
	if err != nil {
		return nil, fmt.Errorf("list sessions of %s: %w", staffID, err)
	}
	defer rows.Close()
	out := []domain.StaffSession{}
	for rows.Next() {
		var s domain.StaffSession
		if err := rows.Scan(&s.ID, &s.UserAgent, &s.CreatedAt, &s.LastSeenAt); err != nil {
			return nil, fmt.Errorf("scan session: %w", err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list sessions of %s: %w", staffID, err)
	}
	return out, nil
}

// RevokeAllSessions ends every live session of a staff member (tech.md §7 v13, T6): a block does this
// as part of PATCH /staff, and POST /staff/{id}/sessions/revoke does it alone, without blocking.
func (r *Repository) RevokeAllSessions(ctx context.Context, q store.Querier, staffID string, now time.Time) error {
	if _, err := q.Exec(ctx,
		`update staff_sessions set revoked_at = $2 where staff_id = $1 and revoked_at is null`, staffID, now); err != nil {
		return fmt.Errorf("revoke sessions of %s: %w", staffID, err)
	}
	return nil
}

// FindByDisplayName lists staff with the given name across venues, for the dev token command.
func (r *Repository) FindByDisplayName(ctx context.Context, q store.Querier, name string) ([]domain.Staff, error) {
	rows, err := q.Query(ctx, `select `+staffColumns+` from staff s `+staffJoin+` where s.display_name = $1 order by s.created_at, s.id`, name)
	if err != nil {
		return nil, fmt.Errorf("find staff %q: %w", name, err)
	}
	defer rows.Close()
	var out []domain.Staff
	for rows.Next() {
		s, err := scanStaff(rows)
		if err != nil {
			return nil, fmt.Errorf("scan staff: %w", err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("find staff %q: %w", name, err)
	}
	return out, nil
}

// GetBySession returns the member behind a session that is theirs and not revoked; anything else is
// not found. The guard calls it on every request.
func (r *Repository) GetBySession(ctx context.Context, q store.Querier, venueID, staffID, sessionID string) (domain.Staff, error) {
	s, err := scanStaff(q.QueryRow(ctx, `
		select `+staffColumns+`
		from staff s
		`+staffJoin+`
		join staff_sessions ss on ss.staff_id = s.id
		where s.id = $1 and s.venue_id = $2 and ss.id = $3 and ss.revoked_at is null`, staffID, venueID, sessionID))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("get staff %s by session %s: %w", staffID, sessionID, store.NotFound(err))
	}
	return s, nil
}

// GetByAccount returns the staff record an account logs in as. In v1 an account has one venue.
func (r *Repository) GetByAccount(ctx context.Context, q store.Querier, accountID string) (domain.Staff, error) {
	s, err := scanStaff(q.QueryRow(ctx,
		`select `+staffColumns+` from staff s `+staffJoin+` where s.account_id = $1 order by s.created_at, s.id limit 1`, accountID))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("get staff of account %s: %w", accountID, store.NotFound(err))
	}
	return s, nil
}

// ListByVenue returns every member of the venue, blocked and merged ones included, oldest first.
func (r *Repository) ListByVenue(ctx context.Context, q store.Querier, venueID string) ([]domain.Staff, error) {
	rows, err := q.Query(ctx, `select `+staffColumns+` from staff s `+staffJoin+` where s.venue_id = $1 order by s.created_at, s.id`, venueID)
	if err != nil {
		return nil, fmt.Errorf("list staff of %s: %w", venueID, store.NotFound(err))
	}
	defer rows.Close()
	out := []domain.Staff{}
	for rows.Next() {
		s, err := scanStaff(rows)
		if err != nil {
			return nil, fmt.Errorf("scan staff: %w", err)
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list staff of %s: %w", venueID, store.NotFound(err))
	}
	return out, nil
}

// Create inserts a member. accountID is empty for masters, who have no account. confirmedAt is nil for
// a new master POST /join did not match to an existing one (tech.md §7 v13, P10); owners and admins
// are always created confirmed.
func (r *Repository) Create(ctx context.Context, q store.Querier, venueID, accountID, displayName string, role domain.Role, confirmedAt *time.Time) (domain.Staff, error) {
	s, err := scanStaff(q.QueryRow(ctx, `
		with inserted as (
			insert into staff (venue_id, account_id, display_name, role, confirmed_at)
			values ($1, nullif($2, '')::uuid, $3, $4, $5)
			returning *
		)
		select `+staffColumns+` from inserted s `+staffJoin,
		venueID, accountID, displayName, role, confirmedAt))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("create staff %q: %w", displayName, err)
	}
	return s, nil
}

// UpdateTheme stores the interface theme of a member and returns the member.
func (r *Repository) UpdateTheme(ctx context.Context, q store.Querier, venueID, staffID string, theme domain.Theme) (domain.Staff, error) {
	s, err := scanStaff(q.QueryRow(ctx, `
		with updated as (
			update staff set theme = $3 where id = $1 and venue_id = $2
			returning *
		)
		select `+staffColumns+` from updated s `+staffJoin, staffID, venueID, theme))
	if err != nil {
		return domain.Staff{}, fmt.Errorf("update theme of %s: %w", staffID, store.NotFound(err))
	}
	return s, nil
}

// UpsertSession creates or refreshes the session of one device (unique per staff and device).
// last_seen_at marks the refresh token rotation, which REFRESH_TTL counts from.
func (r *Repository) UpsertSession(ctx context.Context, q store.Querier, staffID, deviceID, userAgent, refreshTokenHash string, now time.Time) (string, error) {
	var id string
	err := q.QueryRow(ctx, `
		insert into staff_sessions (staff_id, device_id, user_agent, refresh_token_hash, created_at, last_seen_at)
		values ($1, $2, nullif($3, ''), $4, $5, $5)
		on conflict (staff_id, device_id) do update
		   set user_agent = excluded.user_agent,
		       refresh_token_hash = excluded.refresh_token_hash,
		       revoked_at = null,
		       last_seen_at = excluded.last_seen_at
		returning id`, staffID, deviceID, userAgent, refreshTokenHash, now).Scan(&id)
	if err != nil {
		return "", fmt.Errorf("upsert session of %s: %w", staffID, store.NotFound(err))
	}
	return id, nil
}

// Session is a live session found by its refresh token, with its member.
type Session struct {
	ID         string
	Staff      domain.Staff
	LastSeenAt time.Time
}

// SessionByRefreshHash finds the unrevoked session holding this refresh token hash as its current
// one, or, within the grace window of tech.md §8 v12 (T14), as the one its last rotation superseded:
// a retry of a refresh whose response the hall network lost must still find the session.
func (r *Repository) SessionByRefreshHash(ctx context.Context, q store.Querier, hash string, now time.Time) (Session, error) {
	var sess Session
	s := &sess.Staff
	err := q.QueryRow(ctx, `
		select ss.id, ss.last_seen_at, `+staffColumns+`
		from staff_sessions ss
		join staff s on s.id = ss.staff_id
		`+staffJoin+`
		where ss.revoked_at is null
		  and (ss.refresh_token_hash = $1 or (ss.prev_refresh_hash = $1 and ss.last_seen_at >= $2))`,
		hash, now.Add(-domain.RefreshGraceWindow)).
		Scan(&sess.ID, &sess.LastSeenAt, &s.ID, &s.VenueID, &s.DisplayName, &s.Role, &s.Theme, &s.Blocked,
			&s.Confirmed, &s.MergedInto, &s.MergedIntoName, &s.OnShift, &s.ShiftStartedAt)
	if err != nil {
		return Session{}, fmt.Errorf("session by refresh token: %w", store.NotFound(err))
	}
	return sess, nil
}

// RotateRefresh swaps the refresh token hash if the session still holds oldHash as current, or,
// within the grace window, as the hash its last rotation superseded (tech.md §8 v12): a retry of a
// refresh whose response was lost gets a fresh rotation instead of 401. Of two requests racing with
// the same presented hash, exactly one wins per row thanks to the row lock the UPDATE takes; the
// loser's presented hash no longer matches either column once the winner commits. ok is false for a
// hash that matches neither column, or matches prev_refresh_hash outside the window.
func (r *Repository) RotateRefresh(ctx context.Context, q store.Querier, sessionID, oldHash, newHash string, now time.Time) (bool, error) {
	tag, err := q.Exec(ctx, `
		update staff_sessions set
		  prev_refresh_hash = refresh_token_hash,
		  refresh_token_hash = $3,
		  last_seen_at = $4
		where id = $1
		  and revoked_at is null
		  and (refresh_token_hash = $2 or (prev_refresh_hash = $2 and last_seen_at >= $5))`,
		sessionID, oldHash, newHash, now, now.Add(-domain.RefreshGraceWindow))
	if err != nil {
		return false, fmt.Errorf("rotate refresh of %s: %w", sessionID, err)
	}
	return tag.RowsAffected() == 1, nil
}

// RevokeByRefreshHash ends the session holding this refresh token hash, if there is one.
func (r *Repository) RevokeByRefreshHash(ctx context.Context, q store.Querier, hash string, now time.Time) error {
	_, err := q.Exec(ctx,
		`update staff_sessions set revoked_at = $2 where refresh_token_hash = $1 and revoked_at is null`, hash, now)
	if err != nil {
		return fmt.Errorf("revoke session: %w", err)
	}
	return nil
}

// LockDevice serializes join requests of one device for the rest of the transaction, so parallel
// requests cannot both read four attempts and both pass the limit.
func (r *Repository) LockDevice(ctx context.Context, tx pgx.Tx, deviceID string) error {
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('join-device:' || $1, 0))`, deviceID); err != nil {
		return fmt.Errorf("lock device %s: %w", deviceID, err)
	}
	return nil
}

// LockVenueJoins serializes joins into one venue, so a race cannot create two masters with one name.
func (r *Repository) LockVenueJoins(ctx context.Context, tx pgx.Tx, venueID string) error {
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('join-venue:' || $1, 0))`, venueID); err != nil {
		return fmt.Errorf("lock venue %s: %w", venueID, err)
	}
	return nil
}

// JoinAttemptsSince returns the times of the device's join attempts after since.
func (r *Repository) JoinAttemptsSince(ctx context.Context, q store.Querier, deviceID string, since time.Time) ([]time.Time, error) {
	rows, err := q.Query(ctx,
		`select created_at from join_attempts where device_id = $1 and created_at > $2 order by created_at`, deviceID, since)
	if err != nil {
		return nil, fmt.Errorf("join attempts of %s: %w", deviceID, err)
	}
	defer rows.Close()
	var out []time.Time
	for rows.Next() {
		var at time.Time
		if err := rows.Scan(&at); err != nil {
			return nil, fmt.Errorf("scan join attempt: %w", err)
		}
		out = append(out, at)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("join attempts of %s: %w", deviceID, err)
	}
	return out, nil
}

// RecordJoinAttempt stores one attempt for the rate limit.
func (r *Repository) RecordJoinAttempt(ctx context.Context, q store.Querier, deviceID, code string, success bool, now time.Time) error {
	_, err := q.Exec(ctx,
		`insert into join_attempts (device_id, code, success, created_at) values ($1, $2, $3, $4)`, deviceID, code, success, now)
	if err != nil {
		return fmt.Errorf("record join attempt of %s: %w", deviceID, err)
	}
	return nil
}
