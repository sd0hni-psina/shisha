package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"sort"
	"time"

	"shisha/server/internal/store"
	"shisha/server/seed"
)

// runSeed fills the database with the mockup venue (tech.md §14 "Сид").
func runSeed(ctx context.Context, a app, args []string) error {
	fs := flag.NewFlagSet("seed", flag.ContinueOnError)
	reset := fs.Bool("reset", false, "truncate every table before seeding")
	if err := fs.Parse(args); err != nil {
		return fmt.Errorf("seed flags: %w", err)
	}
	if a.cfg.IsProd() {
		// The seed owner password and join code live in the public repository (tech.md §14 v11, T1 of
		// docs/audit-v1.md): prod gets its data through migrate and a real register, never this.
		return errors.New("seed: refused when APP_ENV=prod")
	}
	pool, err := store.NewPool(ctx, a.cfg.DatabaseURL, poolOptions(a.cfg))
	if err != nil {
		return fmt.Errorf("seed: %w", err)
	}
	defer pool.Close()

	res, err := seed.Run(ctx, pool, seed.Options{Reset: *reset, Now: time.Now()})
	if err != nil {
		return err
	}
	names := make([]string, 0, len(res.Staff))
	for name := range res.Staff {
		names = append(names, name)
	}
	sort.Strings(names)
	_, err = fmt.Fprintf(os.Stdout, "seeded venue %s, join code %s, halls %d, staff %v, owner login %s\n",
		res.VenueID, seed.JoinCode, len(res.Halls), names, seed.OwnerEmail)
	if err != nil {
		return fmt.Errorf("seed: print summary: %w", err)
	}
	return nil
}
