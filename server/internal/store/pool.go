// Package store owns the Postgres connection pool, transactions and schema migrations.
package store

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PoolOptions tunes the pool beyond what the URL carries (tech.md §14 v12, T13). A zero value of any
// field leaves pgxpool's own default in place.
type PoolOptions struct {
	MaxConns         int32
	StatementTimeout time.Duration
	LockTimeout      time.Duration
	IdleTxTimeout    time.Duration
}

// NewPool connects to databaseURL and pings it, so a wrong URL fails at startup instead of on the first request.
func NewPool(ctx context.Context, databaseURL string, opts PoolOptions) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	if opts.MaxConns > 0 {
		cfg.MaxConns = opts.MaxConns
	}
	// tech.md §6 stores every timestamp in UTC. pgx scans timestamptz into the host's local zone by default,
	// which would make JSON timestamps depend on the machine the server runs on.
	cfg.ConnConfig.RuntimeParams["timezone"] = "UTC"
	// A connection-level default, not a per-statement SET: one stuck query or lock wait on a venue's
	// transaction must not hold the scheduler's single mutex (tech.md §7 v12) forever.
	if ms := opts.StatementTimeout.Milliseconds(); ms > 0 {
		cfg.ConnConfig.RuntimeParams["statement_timeout"] = fmt.Sprintf("%d", ms)
	}
	if ms := opts.LockTimeout.Milliseconds(); ms > 0 {
		cfg.ConnConfig.RuntimeParams["lock_timeout"] = fmt.Sprintf("%d", ms)
	}
	if ms := opts.IdleTxTimeout.Milliseconds(); ms > 0 {
		cfg.ConnConfig.RuntimeParams["idle_in_transaction_session_timeout"] = fmt.Sprintf("%d", ms)
	}
	cfg.AfterConnect = func(_ context.Context, conn *pgx.Conn) error {
		conn.TypeMap().RegisterType(&pgtype.Type{
			Name:  "timestamptz",
			OID:   pgtype.TimestamptzOID,
			Codec: &pgtype.TimestamptzCodec{ScanLocation: time.UTC},
		})
		return nil
	}

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("create pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	return pool, nil
}
