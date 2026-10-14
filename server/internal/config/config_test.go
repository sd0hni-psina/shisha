package config_test

import (
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/config"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

const prodSecret = "0123456789abcdef0123456789abcdef"

func validProd() map[string]string {
	return map[string]string{
		"APP_ENV":       "prod",
		"PUBLIC_ORIGIN": "https://timer.example.kz",
		"DATABASE_URL":  "postgres://u:p@db:5432/hookah",
		"JWT_SECRET":    prodSecret,
		"COOKIE_DOMAIN": "timer.example.kz",
	}
}

func with(base map[string]string, kv ...string) map[string]string {
	out := map[string]string{}
	for k, v := range base {
		out[k] = v
	}
	for i := 0; i < len(kv); i += 2 {
		out[kv[i]] = kv[i+1]
	}
	return out
}

func TestLoadDefaultsForDevelopment(t *testing.T) {
	cfg, err := config.Load(env(nil))
	require.NoError(t, err)
	require.Equal(t, config.EnvDev, cfg.AppEnv)
	require.Equal(t, ":8080", cfg.HTTPAddr)
	require.Equal(t, 30*time.Minute, cfg.AccessTTL)
	require.Equal(t, 2160*time.Hour, cfg.RefreshTTL)
	require.Equal(t, time.Second, cfg.SchedulerTick)
	require.Equal(t, 5*time.Second, cfg.PushTick)
	require.Equal(t, 24*time.Hour, cfg.CleanupTick)
	require.Equal(t, config.PushFake, cfg.PushProvider)
	require.Equal(t, slog.LevelDebug, cfg.LogLevel)
	require.Contains(t, cfg.DatabaseURL, "localhost:5432/hookah")
	require.False(t, cfg.IsProd())
	require.True(t, cfg.AddrLimits)
	require.Empty(t, cfg.TrustedProxy, "nobody's X-Forwarded-For is trusted by default")
}

// tech.md §14 v10: the address limits are on unless switched off outside production.
func TestAddrLimitsAndTrustedProxy(t *testing.T) {
	cfg, err := config.Load(env(validProd()))
	require.NoError(t, err)
	require.True(t, cfg.AddrLimits, "production keeps them on by default")

	cfg, err = config.Load(env(map[string]string{"APP_ENV": "test", "ADDR_LIMITS": "off", "TRUSTED_PROXY": " caddy "}))
	require.NoError(t, err)
	require.False(t, cfg.AddrLimits)
	require.Equal(t, "caddy", cfg.TrustedProxy)
}

func TestLoad(t *testing.T) {
	cases := []struct {
		name    string
		env     map[string]string
		wantErr []string
	}{
		{name: "a complete production environment loads", env: validProd()},
		{
			name:    "production without public origin, database, secret and cookie domain fails on each",
			env:     map[string]string{"APP_ENV": "prod"},
			wantErr: []string{"PUBLIC_ORIGIN is required", "DATABASE_URL is required", "JWT_SECRET is required", "COOKIE_DOMAIN is required"},
		},
		{
			name:    "production with the development secret fails",
			env:     with(validProd(), "JWT_SECRET", "dev-secret-change-me"),
			wantErr: []string{"must not be the development value"},
		},
		{
			name:    "production with a short secret fails",
			env:     with(validProd(), "JWT_SECRET", "short"),
			wantErr: []string{"at least 32 bytes"},
		},
		{
			name:    "webpush without VAPID keys fails in any environment",
			env:     map[string]string{"PUSH_PROVIDER": "webpush", "VAPID_SUBJECT": ""},
			wantErr: []string{"VAPID_PUBLIC_KEY is required", "VAPID_PRIVATE_KEY is required"},
		},
		{
			name: "webpush with VAPID keys loads",
			env:  map[string]string{"PUSH_PROVIDER": "webpush", "VAPID_PUBLIC_KEY": "pub", "VAPID_PRIVATE_KEY": "priv"},
		},
		{
			name: "webpush with an https subject loads",
			env:  map[string]string{"PUSH_PROVIDER": "webpush", "VAPID_PUBLIC_KEY": "pub", "VAPID_PRIVATE_KEY": "priv", "VAPID_SUBJECT": "https://shisha-timer.duckdns.org"},
		},
		{
			name:    "webpush with a bare email subject fails",
			env:     map[string]string{"PUSH_PROVIDER": "webpush", "VAPID_PUBLIC_KEY": "pub", "VAPID_PRIVATE_KEY": "priv", "VAPID_SUBJECT": "admin@example.kz"},
			wantErr: []string{"VAPID_SUBJECT must start with mailto: or https://"},
		},
		{
			name:    "an unknown push provider fails",
			env:     map[string]string{"PUSH_PROVIDER": "apns"},
			wantErr: []string{"PUSH_PROVIDER must be fake or webpush"},
		},
		{
			name:    "an unknown environment fails",
			env:     map[string]string{"APP_ENV": "staging"},
			wantErr: []string{"APP_ENV must be dev, test or prod"},
		},
		{
			name:    "a malformed duration fails",
			env:     map[string]string{"ACCESS_TTL": "thirty"},
			wantErr: []string{"ACCESS_TTL must be a positive duration"},
		},
		{
			name:    "a zero tick fails",
			env:     map[string]string{"SCHEDULER_TICK": "0s"},
			wantErr: []string{"SCHEDULER_TICK must be a positive duration"},
		},
		{
			name:    "production with the address limits off fails",
			env:     with(validProd(), "ADDR_LIMITS", "off"),
			wantErr: []string{"ADDR_LIMITS=off is not allowed when APP_ENV=prod"},
		},
		{
			name:    "an unknown address limits switch fails",
			env:     map[string]string{"ADDR_LIMITS": "false"},
			wantErr: []string{"ADDR_LIMITS must be on or off"},
		},
		{
			name:    "an unknown log level fails",
			env:     map[string]string{"LOG_LEVEL": "trace"},
			wantErr: []string{"LOG_LEVEL must be"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := config.Load(env(tc.env))
			if len(tc.wantErr) == 0 {
				require.NoError(t, err)
				return
			}
			require.Error(t, err)
			for _, want := range tc.wantErr {
				require.Truef(t, strings.Contains(err.Error(), want), "error %q lacks %q", err, want)
			}
		})
	}
}

func TestProductionDoesNotFallBackToDevelopmentDefaults(t *testing.T) {
	cfg, err := config.Load(env(validProd()))
	require.NoError(t, err)
	require.Equal(t, "https://timer.example.kz", cfg.PublicOrigin)
	require.Equal(t, "postgres://u:p@db:5432/hookah", cfg.DatabaseURL)
	require.True(t, cfg.IsProd())
}

// tech.md §15, T32 of docs/audit-v1.md: an unset LOG_LEVEL must not run prod at debug verbosity,
// but an explicit value, even the dev default, is still honored.
func TestLogLevelDefaultsToInfoInProduction(t *testing.T) {
	cfg, err := config.Load(env(validProd()))
	require.NoError(t, err)
	require.Equal(t, slog.LevelInfo, cfg.LogLevel)

	cfg, err = config.Load(env(with(validProd(), "LOG_LEVEL", "debug")))
	require.NoError(t, err)
	require.Equal(t, slog.LevelDebug, cfg.LogLevel, "an explicit choice is still respected")
}

// tech.md §8 v4: hk_rt is Secure in production and behind https, plain on a local http origin.
func TestSecureCookies(t *testing.T) {
	cases := []struct {
		name string
		env  map[string]string
		want bool
	}{
		{"production is always secure", validProd(), true},
		{"production keeps Secure even with a misconfigured http origin", with(validProd(), "PUBLIC_ORIGIN", "http://timer.example.kz"), true},
		{"dev behind https is secure", map[string]string{"PUBLIC_ORIGIN": "https://dev.example.kz"}, true},
		{"dev on plain http is not", map[string]string{}, false},
		{"test on localhost is not", map[string]string{"APP_ENV": "test", "PUBLIC_ORIGIN": "http://localhost:4173"}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg, err := config.Load(env(tc.env))
			require.NoError(t, err)
			require.Equal(t, tc.want, cfg.SecureCookies())
		})
	}
}
