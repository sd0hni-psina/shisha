package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"os"
	"time"

	"shisha/server/internal/auth"
	"shisha/server/internal/staff"
	"shisha/server/internal/store"
)

// runDevToken prints an access token for a seeded staff member. Until slice 1 brings the login,
// it is the only way into GET /me and the WS in development (tech.md §14 v3).
func runDevToken(ctx context.Context, a app, args []string) error {
	fs := flag.NewFlagSet("devtoken", flag.ContinueOnError)
	name := fs.String("staff", "", "display name of the staff member, e.g. Ерлан")
	ttl := fs.Duration("ttl", 12*time.Hour, "token lifetime; longer than ACCESS_TTL so a dev session lasts a working day")
	if err := fs.Parse(args); err != nil {
		return fmt.Errorf("devtoken flags: %w", err)
	}
	if a.cfg.IsProd() {
		return errors.New("devtoken is refused when APP_ENV=prod")
	}
	if *name == "" {
		return errors.New("devtoken: -staff is required")
	}

	pool, err := store.NewPool(ctx, a.cfg.DatabaseURL, poolOptions(a.cfg))
	if err != nil {
		return fmt.Errorf("devtoken: %w", err)
	}
	defer pool.Close()

	repo := staff.NewRepository()
	found, err := repo.FindByDisplayName(ctx, pool, *name)
	if err != nil {
		return fmt.Errorf("devtoken: %w", err)
	}
	if len(found) != 1 {
		return fmt.Errorf("devtoken: want exactly one staff member named %q, found %d", *name, len(found))
	}
	member := found[0]

	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return fmt.Errorf("devtoken: random: %w", err)
	}
	sum := sha256.Sum256(secret)
	sessionID, err := repo.UpsertSession(ctx, pool, member.ID, "devtoken", "devtoken", hex.EncodeToString(sum[:]), time.Now())
	if err != nil {
		return fmt.Errorf("devtoken: %w", err)
	}

	issuer := auth.NewIssuer([]byte(a.cfg.JWTSecret), a.cfg.AccessTTL)
	token, err := issuer.IssueFor(auth.Claims{StaffID: member.ID, VenueID: member.VenueID, Role: member.Role, SessionID: sessionID}, time.Now(), *ttl)
	if err != nil {
		return fmt.Errorf("devtoken: %w", err)
	}
	// Only the token goes to stdout, so `make token` can paste it into VITE_DEV_ACCESS_TOKEN.
	if _, err := fmt.Fprintln(os.Stdout, token); err != nil {
		return fmt.Errorf("devtoken: print: %w", err)
	}
	return nil
}
