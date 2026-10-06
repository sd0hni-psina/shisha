package main

import (
	"context"
	"flag"
	"fmt"

	"shisha/server/internal/store"
)

// runMigrate applies pending migrations; the deploy step and CI call it before serving (tech.md §14).
func runMigrate(ctx context.Context, a app, args []string) error {
	fs := flag.NewFlagSet("migrate", flag.ContinueOnError)
	if err := fs.Parse(args); err != nil {
		return fmt.Errorf("migrate flags: %w", err)
	}
	if err := store.Migrate(ctx, a.cfg.DatabaseURL, a.logger); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	return nil
}
