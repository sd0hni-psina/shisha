// Package storetest gives each test its own freshly migrated Postgres database on top of TEST_DATABASE_URL.
package storetest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"shisha/server/internal/store"
)

// EnvURL names the variable with the admin connection. Tests skip when it is empty.
const EnvURL = "TEST_DATABASE_URL"

const (
	setupTimeout   = 60 * time.Second
	cleanupTimeout = 30 * time.Second
	// Many packages run their DB tests at once against one server with max_connections=100.
	// Pools open connections lazily, so the cap only bounds the busiest test.
	poolMaxConns = "5"
)

// New creates a migrated database for this test and returns a pool to it.
// Cleanup closes the pool and drops the database.
func New(t testing.TB) *pgxpool.Pool {
	t.Helper()
	dbURL := NewDatabase(t)

	u, err := url.Parse(dbURL)
	if err != nil {
		t.Fatalf("storetest: parse database url: %v", err)
	}
	q := u.Query()
	q.Set("pool_max_conns", poolMaxConns)
	u.RawQuery = q.Encode()

	ctx, cancel := context.WithTimeout(t.Context(), setupTimeout)
	defer cancel()
	pool, err := store.NewPool(ctx, u.String(), store.PoolOptions{})
	if err != nil {
		t.Fatalf("storetest: open pool: %v", err)
	}
	// Registered after NewDatabase's cleanup, so it runs first: the pool closes before the drop.
	t.Cleanup(pool.Close)
	return pool
}

// NewDatabase creates a migrated database for this test and returns its connection URL.
// Use it when the code under test opens its own connections, such as store.Migrate.
func NewDatabase(t testing.TB) string {
	t.Helper()
	adminURL := os.Getenv(EnvURL)
	if adminURL == "" {
		t.Skipf("storetest: %s is not set", EnvURL)
	}

	name := "t_" + randomHex(t, 8)
	dbURL := withDatabase(t, adminURL, name)

	ctx, cancel := context.WithTimeout(t.Context(), setupTimeout)
	defer cancel()
	execAdmin(ctx, t, adminURL, "create database "+pgx.Identifier{name}.Sanitize())
	t.Cleanup(func() {
		// t.Context is already canceled when cleanups run.
		ctx, cancel := context.WithTimeout(context.Background(), cleanupTimeout)
		defer cancel()
		execAdmin(ctx, t, adminURL, "drop database if exists "+pgx.Identifier{name}.Sanitize()+" with (force)")
	})

	if err := store.Migrate(ctx, dbURL, slog.New(slog.DiscardHandler)); err != nil {
		t.Fatalf("storetest: migrate %s: %v", name, err)
	}
	return dbURL
}

// execAdmin opens a short-lived admin connection per call instead of holding one for the whole test,
// which keeps parallel packages under the server's connection limit.
func execAdmin(ctx context.Context, t testing.TB, adminURL, sql string) {
	t.Helper()
	conn, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		t.Fatalf("storetest: connect admin: %v", err)
	}
	defer func() {
		if err := conn.Close(ctx); err != nil {
			t.Errorf("storetest: close admin connection: %v", err)
		}
	}()
	if _, err := conn.Exec(ctx, sql); err != nil {
		t.Fatalf("storetest: %s: %v", sql, err)
	}
}

func withDatabase(t testing.TB, adminURL, name string) string {
	t.Helper()
	u, err := url.Parse(adminURL)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") {
		t.Fatalf("storetest: %s must be a postgres:// URL", EnvURL)
	}
	u.Path = "/" + name
	return u.String()
}

func randomHex(t testing.TB, n int) string {
	t.Helper()
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		t.Fatalf("storetest: random name: %v", err)
	}
	return hex.EncodeToString(b)
}
