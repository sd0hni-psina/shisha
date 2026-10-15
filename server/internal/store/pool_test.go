package store_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/store"
	"shisha/server/internal/store/storetest"
)

// tech.md §14 v12 (T13): one stuck query or lock wait must not freeze the scheduler's shared mutex
// for every venue forever, so the pool carries connection-level timeouts, not per-statement ones.
func TestPoolOptionsSetConnectionLevelTimeouts(t *testing.T) {
	dbURL := storetest.NewDatabase(t)
	pool, err := store.NewPool(t.Context(), dbURL, store.PoolOptions{
		MaxConns: 7, StatementTimeout: 5 * time.Second, LockTimeout: 2 * time.Second, IdleTxTimeout: 30 * time.Second,
	})
	require.NoError(t, err)
	t.Cleanup(pool.Close)

	require.EqualValues(t, 7, pool.Config().MaxConns)

	var statementTimeout, lockTimeout, idleTxTimeout string
	require.NoError(t, pool.QueryRow(t.Context(), "show statement_timeout").Scan(&statementTimeout))
	require.NoError(t, pool.QueryRow(t.Context(), "show lock_timeout").Scan(&lockTimeout))
	require.NoError(t, pool.QueryRow(t.Context(), "show idle_in_transaction_session_timeout").Scan(&idleTxTimeout))
	require.Equal(t, "5s", statementTimeout)
	require.Equal(t, "2s", lockTimeout)
	require.Equal(t, "30s", idleTxTimeout)
}

// A zero PoolOptions must not clobber settings the database URL itself carries, such as the test
// helper's own pool_max_conns: storetest.New relies on that.
func TestZeroPoolOptionsLeavesDefaultsAlone(t *testing.T) {
	dbURL := storetest.NewDatabase(t)
	pool, err := store.NewPool(t.Context(), dbURL, store.PoolOptions{})
	require.NoError(t, err)
	t.Cleanup(pool.Close)

	var statementTimeout string
	require.NoError(t, pool.QueryRow(t.Context(), "show statement_timeout").Scan(&statementTimeout))
	require.Equal(t, "0", statementTimeout, "no timeout configured means Postgres' own default of off")
}
