// Command api is the single server binary: HTTP API, WS hub, scheduler and push worker,
// plus operational subcommands (tech.md §5 v3).
package main

import (
	"context"
	"fmt"
	"log/slog"
	"math"
	"os"
	"os/signal"
	"sort"
	"strings"
	"syscall"

	"shisha/server/internal/config"
	"shisha/server/internal/store"
)

// app carries what every subcommand needs.
type app struct {
	cfg    config.Config
	logger *slog.Logger
}

// poolOptions carries the DB tuning of tech.md §14 v12 (T13) to every subcommand that opens a pool.
func poolOptions(cfg config.Config) store.PoolOptions {
	maxConns := cfg.DBPoolSize
	if maxConns > math.MaxInt32 {
		// DB_POOL_SIZE only ever needs to be a handful of connections; a value this large is a
		// misconfiguration, not a real pool size, so it clamps instead of wrapping negative.
		maxConns = math.MaxInt32
	}
	return store.PoolOptions{
		MaxConns:         int32(maxConns),
		StatementTimeout: cfg.DBStatementTimeout,
		LockTimeout:      cfg.DBLockTimeout,
		IdleTxTimeout:    cfg.DBIdleTxTimeout,
	}
}

type command func(ctx context.Context, a app, args []string) error

func commands() map[string]command {
	return map[string]command{
		"serve":    runServe,
		"migrate":  runMigrate,
		"seed":     runSeed,
		"devtoken": runDevToken,
		"pushtest": runPushTest,
	}
}

func main() {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		// The only panic allowed in the server (tech.md §15): without a valid config nothing can run.
		panic(err)
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))

	name, args := "serve", os.Args[1:]
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		name, args = args[0], args[1:]
	}
	cmds := commands()
	cmd, ok := cmds[name]
	if !ok {
		fmt.Fprintf(os.Stderr, "unknown command %q\nusage: api [%s] [flags]\n", name, strings.Join(names(cmds), "|"))
		os.Exit(2)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err = cmd(ctx, app{cfg: cfg, logger: logger}, args)
	stop()
	if err != nil {
		logger.Error("command failed", "command", name, "err", err)
		os.Exit(1)
	}
}

func names(cmds map[string]command) []string {
	out := make([]string, 0, len(cmds))
	for n := range cmds {
		out = append(out, n)
	}
	sort.Strings(out)
	return out
}
