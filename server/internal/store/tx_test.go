package store_test

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/store"
	"shisha/server/internal/store/storetest"
)

func TestWithTx(t *testing.T) {
	errBoom := errors.New("boom")

	cases := []struct {
		name      string
		fn        func(ctx context.Context, tx pgx.Tx) error
		wantRows  int
		wantErr   error
		wantPanic bool
	}{
		{
			name:     "a nil result commits the writes",
			fn:       insertRow,
			wantRows: 1,
		},
		{
			name: "an error rolls the writes back and comes back unwrapped",
			fn: func(ctx context.Context, tx pgx.Tx) error {
				if err := insertRow(ctx, tx); err != nil {
					return err
				}
				return errBoom
			},
			wantErr: errBoom,
		},
		{
			name: "a panic rolls the writes back and propagates",
			fn: func(ctx context.Context, tx pgx.Tx) error {
				if err := insertRow(ctx, tx); err != nil {
					return err
				}
				panic("boom")
			},
			wantPanic: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pool := storetest.New(t)
			ctx := t.Context()
			_, err := pool.Exec(ctx, `create table probe (n int)`)
			require.NoError(t, err)

			run := func() error {
				return store.WithTx(ctx, pool, func(tx pgx.Tx) error { return tc.fn(ctx, tx) })
			}
			switch {
			case tc.wantPanic:
				require.Panics(t, func() {
					err := run()
					t.Errorf("WithTx returned %v instead of panicking", err)
				})
			case tc.wantErr != nil:
				require.ErrorIs(t, run(), tc.wantErr)
			default:
				require.NoError(t, run())
			}

			var n int
			require.NoError(t, pool.QueryRow(ctx, `select count(*) from probe`).Scan(&n))
			require.Equal(t, tc.wantRows, n)
		})
	}
}

func insertRow(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `insert into probe values (1)`)
	return err
}
