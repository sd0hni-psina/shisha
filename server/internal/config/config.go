// Package config reads the environment of tech.md §14 into a typed Config.
package config

import (
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"
)

// Environments.
const (
	EnvDev  = "dev"
	EnvTest = "test"
	EnvProd = "prod"
)

// Push providers.
const (
	PushFake    = "fake"
	PushWebPush = "webpush"
)

// devJWTSecret is the .env.example value. Production must never run with it.
const devJWTSecret = "dev-secret-change-me"

// minProdSecretLen is the HS256 key size: a shorter secret weakens the signature.
const minProdSecretLen = 32

type Config struct {
	AppEnv        string
	HTTPAddr      string
	PublicOrigin  string
	DatabaseURL   string
	JWTSecret     string
	AccessTTL     time.Duration
	RefreshTTL    time.Duration
	CookieDomain  string
	SchedulerTick time.Duration
	PushTick      time.Duration
	CleanupTick   time.Duration
	// PushWorkers is the size of the send pool of the push worker (tech.md §7 v12, T12): a slow or
	// silent endpoint only blocks its own goroutine, not the rest of the batch.
	PushWorkers int
	// DBPoolSize is pgxpool's MaxConns (tech.md §14 v12, T13).
	DBPoolSize int
	// DBStatementTimeout, DBLockTimeout and DBIdleTxTimeout are connection-level Postgres timeouts
	// (tech.md §7 v12, §14 v12, T13): one stuck query or lock wait must not freeze every venue's
	// scheduler and mutations forever.
	DBStatementTimeout time.Duration
	DBLockTimeout      time.Duration
	DBIdleTxTimeout    time.Duration
	PushProvider       string
	VAPIDPublicKey     string
	VAPIDPrivateKey    string
	VAPIDSubject       string
	LogLevel           slog.Level
	// TrustedProxy is the IP or host name whose X-Forwarded-For names the client (tech.md §8 v10).
	TrustedProxy string
	// AddrLimits switches the limits per client address (tech.md §7 v10); only Playwright turns them off.
	AddrLimits bool
}

// IsProd reports whether the strict production rules apply.
func (c Config) IsProd() bool { return c.AppEnv == EnvProd }

// SecureCookies reports whether hk_rt carries Secure (tech.md §8 v4): always in production, and in
// dev or test only behind https, since browsers may drop a Secure cookie set over plain http.
func (c Config) SecureCookies() bool {
	return c.IsProd() || strings.HasPrefix(c.PublicOrigin, "https://")
}

// Development defaults mirror .env.example, except PUBLIC_ORIGIN, which points at the Vite dev server.
// Production never falls back to them for required keys and rejects the dev secret.
var devDefaults = map[string]string{ //nolint:gosec // local development credentials from .env.example, refused in prod
	"HTTP_ADDR":            ":8080",
	"PUBLIC_ORIGIN":        "http://localhost:5173",
	"DATABASE_URL":         "postgres://hookah:hookah@localhost:5432/hookah?sslmode=disable",
	"JWT_SECRET":           devJWTSecret,
	"ACCESS_TTL":           "30m",
	"REFRESH_TTL":          "2160h",
	"COOKIE_DOMAIN":        "localhost",
	"SCHEDULER_TICK":       "1s",
	"PUSH_TICK":            "5s",
	"CLEANUP_TICK":         "24h",
	"PUSH_WORKERS":         "12",
	"DB_POOL_SIZE":         "10",
	"DB_STATEMENT_TIMEOUT": "5s",
	"DB_LOCK_TIMEOUT":      "2s",
	"DB_IDLE_TX_TIMEOUT":   "30s",
	"PUSH_PROVIDER":        PushFake,
	"VAPID_SUBJECT":        "mailto:admin@example.kz",
	"LOG_LEVEL":            "debug",
	"ADDR_LIMITS":          "on",
}

// requiredInProd get no defaults in production: a silent localhost default there is worse than a crash.
var requiredInProd = []string{"PUBLIC_ORIGIN", "DATABASE_URL", "JWT_SECRET", "COOKIE_DOMAIN"}

// prodDefaults override devDefaults in production for keys that are not required but should not
// silently inherit a development value there (tech.md §15, T32 of docs/audit-v1.md): an unset
// LOG_LEVEL in prod should not run at the dev-only debug verbosity.
var prodDefaults = map[string]string{
	"LOG_LEVEL": "info",
}

// Load reads the configuration and reports every problem at once.
func Load(getenv func(string) string) (Config, error) {
	var errs []error
	appEnv := strings.TrimSpace(getenv("APP_ENV"))
	if appEnv == "" {
		appEnv = EnvDev
	}
	if appEnv != EnvDev && appEnv != EnvTest && appEnv != EnvProd {
		errs = append(errs, fmt.Errorf("APP_ENV must be dev, test or prod, got %q", appEnv))
	}
	prod := appEnv == EnvProd

	get := func(key string) string {
		v := strings.TrimSpace(getenv(key))
		if v != "" {
			return v
		}
		if prod {
			if contains(requiredInProd, key) {
				return ""
			}
			if d, ok := prodDefaults[key]; ok {
				return d
			}
		}
		return devDefaults[key]
	}
	duration := func(key string) time.Duration {
		raw := get(key)
		d, err := time.ParseDuration(raw)
		if err != nil || d <= 0 {
			errs = append(errs, fmt.Errorf("%s must be a positive duration like 30m, got %q", key, raw))
			return 0
		}
		return d
	}
	positiveInt := func(key string) int {
		raw := get(key)
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			errs = append(errs, fmt.Errorf("%s must be a positive integer, got %q", key, raw))
			return 0
		}
		return n
	}

	cfg := Config{
		AppEnv:             appEnv,
		HTTPAddr:           get("HTTP_ADDR"),
		PublicOrigin:       get("PUBLIC_ORIGIN"),
		DatabaseURL:        get("DATABASE_URL"),
		JWTSecret:          get("JWT_SECRET"),
		AccessTTL:          duration("ACCESS_TTL"),
		RefreshTTL:         duration("REFRESH_TTL"),
		CookieDomain:       get("COOKIE_DOMAIN"),
		SchedulerTick:      duration("SCHEDULER_TICK"),
		PushTick:           duration("PUSH_TICK"),
		CleanupTick:        duration("CLEANUP_TICK"),
		PushWorkers:        positiveInt("PUSH_WORKERS"),
		DBPoolSize:         positiveInt("DB_POOL_SIZE"),
		DBStatementTimeout: duration("DB_STATEMENT_TIMEOUT"),
		DBLockTimeout:      duration("DB_LOCK_TIMEOUT"),
		DBIdleTxTimeout:    duration("DB_IDLE_TX_TIMEOUT"),
		PushProvider:       get("PUSH_PROVIDER"),
		VAPIDPublicKey:     get("VAPID_PUBLIC_KEY"),
		VAPIDPrivateKey:    get("VAPID_PRIVATE_KEY"),
		VAPIDSubject:       get("VAPID_SUBJECT"),
		TrustedProxy:       get("TRUSTED_PROXY"),
	}

	switch raw := get("ADDR_LIMITS"); raw {
	case "on":
		cfg.AddrLimits = true
	case "off":
		// Without them a script guesses a join code in minutes (tech.md §7 v10).
		if prod {
			errs = append(errs, errors.New("ADDR_LIMITS=off is not allowed when APP_ENV=prod"))
		}
	default:
		errs = append(errs, fmt.Errorf("ADDR_LIMITS must be on or off, got %q", raw))
	}

	if prod {
		for _, key := range requiredInProd {
			if get(key) == "" {
				errs = append(errs, fmt.Errorf("%s is required when APP_ENV=prod", key))
			}
		}
		if cfg.JWTSecret == devJWTSecret {
			errs = append(errs, errors.New("JWT_SECRET must not be the development value when APP_ENV=prod"))
		} else if cfg.JWTSecret != "" && len(cfg.JWTSecret) < minProdSecretLen {
			errs = append(errs, fmt.Errorf("JWT_SECRET must be at least %d bytes when APP_ENV=prod", minProdSecretLen))
		}
	}

	switch cfg.PushProvider {
	case PushFake:
	case PushWebPush:
		for key, v := range map[string]string{
			"VAPID_PUBLIC_KEY":  cfg.VAPIDPublicKey,
			"VAPID_PRIVATE_KEY": cfg.VAPIDPrivateKey,
			"VAPID_SUBJECT":     cfg.VAPIDSubject,
		} {
			if v == "" {
				errs = append(errs, fmt.Errorf("%s is required when PUSH_PROVIDER=webpush", key))
			}
		}
		// RFC 8292 wants a mailto: or https: URI; a bare address would reach webpush-go as is and a
		// typo would only show up as pushes Apple refuses (tech.md §14 v7).
		if s := cfg.VAPIDSubject; s != "" && !strings.HasPrefix(s, "mailto:") && !strings.HasPrefix(s, "https://") {
			errs = append(errs, fmt.Errorf("VAPID_SUBJECT must start with mailto: or https://, got %q", s))
		}
	default:
		errs = append(errs, fmt.Errorf("PUSH_PROVIDER must be fake or webpush, got %q", cfg.PushProvider))
	}

	level, err := parseLevel(get("LOG_LEVEL"))
	if err != nil {
		errs = append(errs, err)
	}
	cfg.LogLevel = level

	if len(errs) > 0 {
		return Config{}, fmt.Errorf("invalid config: %w", errors.Join(errs...))
	}
	return cfg, nil
}

func parseLevel(raw string) (slog.Level, error) {
	switch raw {
	case "debug":
		return slog.LevelDebug, nil
	case "info":
		return slog.LevelInfo, nil
	case "warn":
		return slog.LevelWarn, nil
	case "error":
		return slog.LevelError, nil
	}
	return slog.LevelInfo, fmt.Errorf("LOG_LEVEL must be debug, info, warn or error, got %q", raw)
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
