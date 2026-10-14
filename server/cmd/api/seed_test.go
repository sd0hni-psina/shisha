package main

import (
	"log/slog"
	"testing"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/config"
)

// tech.md §14 v11, T1 of docs/audit-v1.md: the seed owner password and join code live in the public
// repository, so the command must refuse prod whether or not -reset is passed.
func TestSeedRefusesProdEvenWithoutReset(t *testing.T) {
	a := app{cfg: config.Config{AppEnv: config.EnvProd}, logger: slog.New(slog.DiscardHandler)}
	err := runSeed(t.Context(), a, nil)
	require.ErrorContains(t, err, "APP_ENV=prod")

	err = runSeed(t.Context(), a, []string{"-reset"})
	require.ErrorContains(t, err, "APP_ENV=prod")
}
