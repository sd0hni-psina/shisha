package httpx_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

type errorBody struct {
	Error struct {
		Code    string         `json:"code"`
		Message string         `json:"message"`
		Details map[string]any `json:"details"`
	} `json:"error"`
}

func decodeError(t *testing.T, rec *httptest.ResponseRecorder) errorBody {
	t.Helper()
	require.Equal(t, "application/json; charset=utf-8", rec.Header().Get("Content-Type"))
	var body errorBody
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.NotEmpty(t, body.Error.Message)
	return body
}

// Every row of the closed list in tech.md §8 that a domain error can produce.
func TestWriteErrorMapsDomainErrorsToTheClosedList(t *testing.T) {
	cases := []struct {
		name        string
		err         error
		wantStatus  int
		wantCode    string
		wantDetails map[string]any
	}{
		{"validation carries the failing fields", &domain.ValidationError{Fields: map[string]string{"name": "required"}},
			400, "validation_failed", map[string]any{"fields": map[string]any{"name": "required"}}},
		{"bare validation has no details", fmt.Errorf("wrap: %w", domain.ErrValidation), 400, "validation_failed", nil},
		{"unauthorized", domain.ErrUnauthorized, 401, "unauthorized", nil},
		{"forbidden", domain.ErrForbidden, 403, "forbidden", nil},
		{"not found", fmt.Errorf("get: %w", domain.ErrNotFound), 404, "not_found", nil},
		{"invalid join code is a 404", domain.ErrInvalidJoinCode, 404, "invalid_join_code", nil},
		{"rate limit carries retry_after_sec", &domain.RateLimitError{RetryAfterSec: 42}, 429, "rate_limited",
			map[string]any{"retry_after_sec": float64(42)}},
		{"table occupied", domain.ErrTableOccupied, 409, "table_occupied", nil},
		{"table occupied names the busy object", fmt.Errorf("start: %w", &domain.OccupiedError{TableID: "t15"}), 409, "table_occupied",
			map[string]any{"table_id": "t15"}},
		{"table busy", domain.ErrTableBusy, 409, "table_busy", nil},
		{"partition not serviceable", domain.ErrPartitionNotServiceable, 409, "partition_not_serviceable", nil},
		{"hookah finished", domain.ErrHookahFinished, 409, "hookah_finished", nil},
		{"event not actionable", domain.ErrEventNotActionable, 409, "event_not_actionable", nil},
		{"plan invalid carries the reason and the field", &domain.PlanError{Reason: "grace_range", Field: "grace_sec"}, 422, "plan_invalid",
			map[string]any{"reason": "grace_range", "field": "grace_sec"}},
		{"push subscription invalid", domain.ErrPushSubscriptionInvalid, 422, "push_subscription_invalid", nil},
		{"anything else is internal and hides the cause", errors.New("pq: secret table dropped"), 500, "internal", nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/x", nil)
			httpx.WriteError(rec, req, tc.err)

			require.Equal(t, tc.wantStatus, rec.Code)
			body := decodeError(t, rec)
			require.Equal(t, tc.wantCode, body.Error.Code)
			require.Equal(t, tc.wantDetails, body.Error.Details)
			require.NotContains(t, rec.Body.String(), "secret table")
		})
	}
}

type fakePinger struct{ err error }

func (p fakePinger) Ping(context.Context) error { return p.err }

type registrarFunc func(mux *http.ServeMux)

func (f registrarFunc) Register(mux *http.ServeMux) { f(mux) }

func newRouter(p httpx.Pinger, regs ...httpx.Registrar) http.Handler {
	return httpx.NewRouter(httpx.RouterConfig{
		Logger:     slog.New(slog.DiscardHandler),
		Pinger:     p,
		Registrars: regs,
	})
}

func serve(t *testing.T, h http.Handler, method, path string, header http.Header) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequestWithContext(t.Context(), method, path, nil)
	for k, v := range header {
		req.Header[k] = v
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestHealthz(t *testing.T) {
	t.Run("answers ok while the database pings", func(t *testing.T) {
		rec := serve(t, newRouter(fakePinger{}), http.MethodGet, "/healthz", nil)
		require.Equal(t, http.StatusOK, rec.Code)
		require.JSONEq(t, `{"status":"ok"}`, rec.Body.String())
	})
	t.Run("answers internal when the database is down", func(t *testing.T) {
		rec := serve(t, newRouter(fakePinger{err: errors.New("connection refused")}), http.MethodGet, "/healthz", nil)
		require.Equal(t, http.StatusInternalServerError, rec.Code)
		require.Equal(t, "internal", decodeError(t, rec).Error.Code)
	})
}

type fakeHeartbeat time.Duration

func (f fakeHeartbeat) Age(time.Time) time.Duration { return time.Duration(f) }

// tech.md §8 v11, T28 of docs/audit-v1.md: /healthz turns 503 when a background loop falls behind.
func TestHealthzDegradesOnAStaleHeartbeat(t *testing.T) {
	fixedNow := time.Date(2026, 10, 13, 12, 0, 0, 0, time.UTC)
	router := func(heartbeats map[string]httpx.Heartbeat) http.Handler {
		return httpx.NewRouter(httpx.RouterConfig{
			Logger:     slog.New(slog.DiscardHandler),
			Pinger:     fakePinger{},
			Now:        func() time.Time { return fixedNow },
			Heartbeats: heartbeats,
		})
	}

	t.Run("fresh heartbeats answer ok", func(t *testing.T) {
		rec := serve(t, router(map[string]httpx.Heartbeat{
			"scheduler": fakeHeartbeat(2 * time.Second),
			"push":      fakeHeartbeat(0),
		}), http.MethodGet, "/healthz", nil)
		require.Equal(t, http.StatusOK, rec.Code)
		require.JSONEq(t, `{"status":"ok"}`, rec.Body.String())
	})

	t.Run("one stale heartbeat degrades, the fresh one still reports ok", func(t *testing.T) {
		rec := serve(t, router(map[string]httpx.Heartbeat{
			"scheduler": fakeHeartbeat(11 * time.Second),
			"push":      fakeHeartbeat(time.Second),
		}), http.MethodGet, "/healthz", nil)
		require.Equal(t, http.StatusServiceUnavailable, rec.Code)
		require.JSONEq(t, `{"status":"degraded","checks":{"db":"ok","scheduler":"stale","push":"ok"}}`, rec.Body.String())
	})

	t.Run("a heartbeat exactly at the threshold is still fresh", func(t *testing.T) {
		rec := serve(t, router(map[string]httpx.Heartbeat{"scheduler": fakeHeartbeat(10 * time.Second)}), http.MethodGet, "/healthz", nil)
		require.Equal(t, http.StatusOK, rec.Code)
	})

	t.Run("a down database still wins over heartbeats", func(t *testing.T) {
		h := httpx.NewRouter(httpx.RouterConfig{
			Logger:     slog.New(slog.DiscardHandler),
			Pinger:     fakePinger{err: errors.New("connection refused")},
			Now:        func() time.Time { return fixedNow },
			Heartbeats: map[string]httpx.Heartbeat{"scheduler": fakeHeartbeat(time.Hour)},
		})
		rec := serve(t, h, http.MethodGet, "/healthz", nil)
		require.Equal(t, http.StatusInternalServerError, rec.Code)
		require.Equal(t, "internal", decodeError(t, rec).Error.Code)
	})
}

func TestUnknownRoutesAndWrongMethodsAreNotFound(t *testing.T) {
	h := newRouter(fakePinger{})
	for _, tc := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/nope"},
		{http.MethodPost, "/healthz"},
		{http.MethodDelete, "/"},
	} {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			rec := serve(t, h, tc.method, tc.path, nil)
			require.Equal(t, http.StatusNotFound, rec.Code)
			require.Equal(t, "not_found", decodeError(t, rec).Error.Code)
		})
	}
}

func TestRequestID(t *testing.T) {
	h := newRouter(fakePinger{})
	cases := []struct {
		name     string
		incoming string
		reused   bool
	}{
		{"a well-formed incoming id is reused", "abc-123", true},
		{"a missing id is generated", "", false},
		{"an id with forbidden characters is replaced", "abc\nforged=1", false},
		{"an id longer than 64 characters is replaced", strings.Repeat("a", 65), false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			header := http.Header{}
			if tc.incoming != "" {
				header.Set(httpx.HeaderRequestID, tc.incoming)
			}
			rec := serve(t, h, http.MethodGet, "/healthz", header)
			got := rec.Header().Get(httpx.HeaderRequestID)
			if tc.reused {
				require.Equal(t, tc.incoming, got)
				return
			}
			require.NotEqual(t, tc.incoming, got)
			require.Regexp(t, `^[A-Za-z0-9-]{1,64}$`, got)
		})
	}
}

func TestRecoverTurnsAPanicIntoInternal(t *testing.T) {
	h := newRouter(fakePinger{}, registrarFunc(func(mux *http.ServeMux) {
		mux.HandleFunc("GET /boom", func(http.ResponseWriter, *http.Request) { panic("boom") })
	}))
	rec := serve(t, h, http.MethodGet, "/boom", nil)
	require.Equal(t, http.StatusInternalServerError, rec.Code)
	require.Equal(t, "internal", decodeError(t, rec).Error.Code)
	require.NotEmpty(t, rec.Header().Get(httpx.HeaderRequestID))
}

func TestDecodeJSON(t *testing.T) {
	type payload struct {
		Name string `json:"name"`
	}
	cases := []struct {
		name    string
		body    string
		wantErr bool
	}{
		{"one known object decodes", `{"name":"x"}`, false},
		{"an unknown field fails", `{"name":"x","extra":1}`, true},
		{"two values fail", `{"name":"x"}{"name":"y"}`, true},
		{"malformed json fails", `{"name":`, true},
		{"a body over the limit fails", `{"name":"` + strings.Repeat("a", 1<<20) + `"}`, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/", strings.NewReader(tc.body))
			var dst payload
			err := httpx.DecodeJSON(httptest.NewRecorder(), req, &dst)
			if !tc.wantErr {
				require.NoError(t, err)
				require.Equal(t, "x", dst.Name)
				return
			}
			require.ErrorIs(t, err, domain.ErrValidation)
			var ve *domain.ValidationError
			require.ErrorAs(t, err, &ve)
			require.Contains(t, ve.Fields, "body")
		})
	}
}
