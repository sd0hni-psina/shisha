// Package seed fills a database with the venue of the "Дым" mockup (tech.md §14 and its v3 note).
// One data set serves development, tests and the fakes. It is a fixture tool, so its SQL lives here
// rather than in the feature repositories.
package seed

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/domain"
	"shisha/server/internal/store"
)

// ErrNotEmpty means the database already has a venue and Reset was not asked for.
var ErrNotEmpty = errors.New("seed: database is not empty, pass Reset to wipe it")

type Options struct {
	// Reset truncates every table first. The command refuses it in production.
	Reset bool
	// Now anchors the live hookahs: one started 38 minutes before it, one 50 minutes before.
	Now time.Time
}

// Result holds the ids tests and the dev token command look things up by.
type Result struct {
	VenueID string
	// Halls by name: "Зал у окна", "VIP".
	Halls map[string]string
	// Staff by display name: "Владелец", "Ерлан", "Тимур", "Айгерим".
	Staff map[string]string
	// Objects by hall name and label; partitions are keyed "wall-0".."wall-2".
	Objects map[string]map[string]string
	// Hookahs by object label: "7" and "Б1".
	Hookahs map[string]string
}

const (
	MainHall = "Зал у окна"
	VIPHall  = "VIP"
	JoinCode = "4815"
	Owner    = "Владелец"
	// OwnerEmail and OwnerPassword log the owner in on a seeded database (tech.md §14 v4).
	OwnerEmail    = "owner@example.kz"
	OwnerPassword = "kalyan-4815" //nolint:gosec // a documented development password, the seed refuses -reset in prod
	// OwnerPasswordHash is OwnerPassword hashed once with auth.DefaultPasswordIterations: hashing on every
	// seed would add most of a second per integration test under -race. seed_test checks the pair.
	OwnerPasswordHash = "pbkdf2-sha256$600000$L1jpvYNYk9u/QM9j8csxow$fal8XaZQz1r6plv3Rdm6gCPA/VBRCM+0UrH/UAWVbaQ" //nolint:gosec // hash of the documented development password
)

// Masters of the venue; the first two appear in the mockup.
var Masters = []string{"Ерлан", "Тимур", "Айгерим"}

type object struct {
	kind     domain.ObjectKind
	label    string
	shape    domain.Shape
	x, y     int
	w, h     int
	rotation int
	seats    int
}

func table(label string, shape domain.Shape, x, y, w, h, rotation int) object {
	return object{kind: domain.ObjectTable, label: label, shape: shape, x: x, y: y, w: w, h: h, rotation: rotation, seats: 4}
}

// The main hall of the mockup: tables 1–18, bar seats Б1–Б3, three partitions.
var mainObjects = []object{
	table("1", domain.ShapeRect, 8, 24, 8, 6, 0),
	table("2", domain.ShapeRect, 22, 24, 8, 6, 0),
	table("3", domain.ShapeCircle, 36, 22, 9, 9, 0),
	table("4", domain.ShapeRect, 50, 24, 8, 6, 0),
	table("5", domain.ShapeCircle, 8, 40, 9, 9, 0),
	table("6", domain.ShapeRect, 24, 40, 8, 8, 0),
	table("7", domain.ShapeRect, 40, 42, 10, 6, 0),
	table("8", domain.ShapeCircle, 58, 40, 9, 9, 0),
	table("9", domain.ShapeRect, 76, 40, 8, 8, 0),
	table("10", domain.ShapeRect, 8, 58, 8, 6, 0),
	table("11", domain.ShapeCircle, 24, 58, 9, 9, 0),
	table("12", domain.ShapeRect, 42, 58, 8, 8, 45),
	table("13", domain.ShapeRect, 60, 60, 10, 6, 0),
	table("14", domain.ShapeCircle, 78, 58, 9, 9, 0),
	table("15", domain.ShapeRect, 10, 76, 8, 6, 0),
	table("16", domain.ShapeRect, 26, 76, 8, 6, 0),
	table("17", domain.ShapeCircle, 42, 76, 9, 9, 0),
	table("18", domain.ShapeRect, 60, 78, 10, 6, 0),
	{kind: domain.ObjectBarSeat, label: "Б1", shape: domain.ShapeRect, x: 6, y: 6, w: 16, h: 8, seats: 1},
	{kind: domain.ObjectBarSeat, label: "Б2", shape: domain.ShapeRect, x: 22, y: 6, w: 16, h: 8, seats: 1},
	{kind: domain.ObjectBarSeat, label: "Б3", shape: domain.ShapeRect, x: 38, y: 6, w: 16, h: 8, seats: 1},
	{kind: domain.ObjectPartition, label: "", shape: domain.ShapeRect, x: 58, y: 4, w: 2, h: 30},
	{kind: domain.ObjectPartition, label: "", shape: domain.ShapeRect, x: 98, y: 34, w: 2, h: 60},
	{kind: domain.ObjectPartition, label: "", shape: domain.ShapeRect, x: 98, y: 34, w: 44, h: 2},
}

// The VIP hall: tables V1–V4 of the mockup, moved by (-98, -34) into their own 60×60 field.
var vipObjects = []object{
	table("V1", domain.ShapeCircle, 8, 8, 14, 14, 0),
	table("V2", domain.ShapeCircle, 28, 8, 14, 14, 0),
	table("V3", domain.ShapeRect, 10, 30, 20, 8, 0),
	table("V4", domain.ShapeRect, 10, 44, 16, 8, 0),
}

// Every table of tech.md §6, children first for the truncate list readability.
const allTables = `push_deliveries, push_subscriptions, staff_sessions, join_attempts, hookah_transfers,
	service_events, hookahs, tables, halls, staff, venues, accounts`

// Run fills the database. It refuses a database that already has a venue unless opts.Reset is set.
func Run(ctx context.Context, pool *pgxpool.Pool, opts Options) (Result, error) {
	res := Result{
		Halls:   map[string]string{},
		Staff:   map[string]string{},
		Objects: map[string]map[string]string{},
		Hookahs: map[string]string{},
	}
	err := store.WithTx(ctx, pool, func(tx pgx.Tx) error {
		if opts.Reset {
			if _, err := tx.Exec(ctx, `truncate `+allTables+` restart identity cascade`); err != nil {
				return fmt.Errorf("truncate: %w", err)
			}
		} else {
			var n int
			if err := tx.QueryRow(ctx, `select count(*) from venues`).Scan(&n); err != nil {
				return fmt.Errorf("count venues: %w", err)
			}
			if n > 0 {
				return ErrNotEmpty
			}
		}
		return fill(ctx, tx, opts.Now.UTC(), &res)
	})
	if err != nil {
		return Result{}, fmt.Errorf("seed: %w", err)
	}
	return res, nil
}

func fill(ctx context.Context, tx pgx.Tx, now time.Time, res *Result) error {
	plan := domain.DefaultPlan()
	planJSON, err := json.Marshal(plan)
	if err != nil {
		return fmt.Errorf("marshal plan: %w", err)
	}

	var accountID string
	if err := tx.QueryRow(ctx,
		`insert into accounts (email, password_hash, display_name) values ($1, $2, $3) returning id`,
		OwnerEmail, OwnerPasswordHash, Owner).Scan(&accountID); err != nil {
		return fmt.Errorf("insert owner account: %w", err)
	}
	if err := tx.QueryRow(ctx, `
		insert into venues (owner_id, name, join_code, timezone, service_plan)
		values ($1, 'Кальянная на Абая', $2, 'Asia/Atyrau', $3) returning id`,
		accountID, JoinCode, planJSON).Scan(&res.VenueID); err != nil {
		return fmt.Errorf("insert venue: %w", err)
	}

	var ownerID string
	if err := tx.QueryRow(ctx,
		`insert into staff (venue_id, account_id, display_name, role, confirmed_at) values ($1, $2, $3, 'owner', $4) returning id`,
		res.VenueID, accountID, Owner, now).Scan(&ownerID); err != nil {
		return fmt.Errorf("insert owner staff: %w", err)
	}
	res.Staff[Owner] = ownerID
	// The mockup venue is an established one, not a venue mid-join, so its seeded masters are
	// confirmed from the start (tech.md §7 v13, P10).
	for _, name := range Masters {
		var id string
		if err := tx.QueryRow(ctx,
			`insert into staff (venue_id, display_name, role, confirmed_at) values ($1, $2, 'master', $3) returning id`,
			res.VenueID, name, now).Scan(&id); err != nil {
			return fmt.Errorf("insert master %s: %w", name, err)
		}
		res.Staff[name] = id
	}

	for i, h := range []struct {
		name    string
		w, h    int
		objects []object
	}{{MainHall, 160, 100, mainObjects}, {VIPHall, 60, 60, vipObjects}} {
		var hallID string
		if err := tx.QueryRow(ctx,
			`insert into halls (venue_id, name, field_w, field_h, sort_order) values ($1, $2, $3, $4, $5) returning id`,
			res.VenueID, h.name, h.w, h.h, i).Scan(&hallID); err != nil {
			return fmt.Errorf("insert hall %s: %w", h.name, err)
		}
		res.Halls[h.name] = hallID
		res.Objects[h.name] = map[string]string{}
		walls := 0
		for _, o := range h.objects {
			var id string
			if err := tx.QueryRow(ctx, `
				insert into tables (hall_id, kind, label, shape, x, y, w, h, rotation, seats)
				values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
				hallID, o.kind, o.label, o.shape, o.x, o.y, o.w, o.h, o.rotation, o.seats).Scan(&id); err != nil {
				return fmt.Errorf("insert object %q: %w", o.label, err)
			}
			key := o.label
			if o.kind == domain.ObjectPartition {
				key = fmt.Sprintf("wall-%d", walls)
				walls++
			}
			res.Objects[h.name][key] = id
		}
	}

	// Two live hookahs in different phases. Table 7: every past task done, the next shake in 7 minutes.
	// Bar seat Б1: the shake of minute 45 is still pending five minutes after its deadline, so the first
	// scheduler tick fires it while it is inside missed_after_sec and the fake sender gets a delivery.
	hookahs := []struct {
		label      string
		startedAgo time.Duration
		startedBy  string
		leavePast  map[int]bool // offsets in minutes left pending although due
	}{
		{"7", 38 * time.Minute, Masters[0], nil},
		{"Б1", 50 * time.Minute, Masters[1], map[int]bool{45: true}},
	}
	for n, hk := range hookahs {
		started := now.Add(-hk.startedAgo)
		id, err := insertHookah(ctx, tx, res, plan, planJSON, hk.label, started, res.Staff[hk.startedBy])
		if err != nil {
			return err
		}
		res.Hookahs[hk.label] = id
		for _, e := range domain.MaterializePlan(plan, started) {
			state := domain.EventPending
			var confirmedBy *string
			var confirmedAt *time.Time
			minute := int(e.DueAt.Sub(started) / time.Minute)
			if e.DueAt.Before(now) && !hk.leavePast[minute] {
				state = domain.EventConfirmed
				who := res.Staff[Masters[(n+e.Seq)%len(Masters)]]
				at := e.DueAt.Add(time.Minute)
				confirmedBy, confirmedAt = &who, &at
			}
			if _, err := tx.Exec(ctx, `
				insert into service_events (hookah_id, seq, kind, title, due_at, state, claimed_by, claimed_at, confirmed_by, confirmed_at)
				values ($1, $2, $3, $4, $5, $6, $7, $8, $7, $8)`,
				id, e.Seq, e.Kind, e.Title, e.DueAt, state, confirmedBy, confirmedAt); err != nil {
				return fmt.Errorf("insert event %d of hookah %s: %w", e.Seq, hk.label, err)
			}
		}
	}

	// An open shift per master (tech.md §7 v13, P2): the mockup venue is mid-shift, not between them,
	// so routine task pushes reach someone without every push test opening one by hand.
	for _, name := range Masters {
		if _, err := tx.Exec(ctx,
			`insert into shifts (venue_id, staff_id, started_at) values ($1, $2, $3)`,
			res.VenueID, res.Staff[name], now); err != nil {
			return fmt.Errorf("insert shift of %s: %w", name, err)
		}
	}

	// A session and a subscription per master, so the fake sender has someone to deliver to.
	// The endpoints are under .invalid: no real push service ever receives them.
	for i, name := range Masters {
		hash, err := randomHash()
		if err != nil {
			return err
		}
		var sessionID string
		if err := tx.QueryRow(ctx,
			`insert into staff_sessions (staff_id, device_id, user_agent, refresh_token_hash) values ($1, $2, 'seed', $3) returning id`,
			res.Staff[name], fmt.Sprintf("seed-%d", i+1), hash).Scan(&sessionID); err != nil {
			return fmt.Errorf("insert session of %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx,
			`insert into push_subscriptions (session_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)`,
			sessionID, fmt.Sprintf("https://push.invalid/seed/%d", i+1),
			base64.RawURLEncoding.EncodeToString([]byte("seed-p256dh-"+name)),
			base64.RawURLEncoding.EncodeToString([]byte("seed-auth"))); err != nil {
			return fmt.Errorf("insert subscription of %s: %w", name, err)
		}
	}
	return nil
}

func insertHookah(ctx context.Context, tx pgx.Tx, res *Result, plan domain.Plan, planJSON []byte, label string, started time.Time, by string) (string, error) {
	objectID := res.Objects[MainHall][label]
	var id string
	err := tx.QueryRow(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, plan_snapshot, started_by)
		values ($1, $2, $3, 'active', $4, $5, $6, $7) returning id`,
		res.VenueID, res.Halls[MainHall], objectID, started, started.Add(domain.ExpireOffset(plan)), planJSON, by).Scan(&id)
	if err != nil {
		return "", fmt.Errorf("insert hookah on %s: %w", label, err)
	}
	return id, nil
}

func randomHash() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("random session token: %w", err)
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:]), nil
}
