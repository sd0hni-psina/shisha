package staff_test

import (
	"bytes"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/httpx"
	"shisha/server/internal/layout"
	"shisha/server/internal/shift"
	"shisha/server/internal/staff"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

const (
	client   = "203.0.113.7:51000"
	neighbor = "198.51.100.9:51000"
	caddy    = "172.18.0.5:40000"
	// gateway is how a request made on the VPS itself reaches api through the published port.
	gateway = "172.18.0.1:40000"
)

type joinReq struct {
	remote    string
	forwarded []string
	code      string
	name      string
	device    string
}

func joinAs(t *testing.T, h http.Handler, r joinReq) *httptest.ResponseRecorder {
	t.Helper()
	if r.name == "" {
		r.name = "Дамир"
	}
	return apitest.Do(t, h, apitest.Request{
		Method: http.MethodPost, Path: "/api/v1/join", Agent: "Mozilla/5.0 (iPhone)",
		RemoteAddr: r.remote, ForwardedFor: r.forwarded,
		Body: staff.JoinInput{Code: r.code, DisplayName: r.name, DeviceID: r.device},
	})
}

// failJoins makes n joins with a wrong code from remote, each from a fresh device.
func failJoins(t *testing.T, h http.Handler, n int, remote string) {
	t.Helper()
	digits := strings.NewReplacer(".", "", ":", "").Replace(remote)
	for i := range n {
		rec := joinAs(t, h, joinReq{remote: remote, code: "0000", device: fmt.Sprintf("dev-%s-%03d", digits, i)})
		apitest.RequireError(t, rec, http.StatusNotFound, "invalid_join_code")
	}
}

func retryAfter(t *testing.T, rec *httptest.ResponseRecorder) float64 {
	t.Helper()
	body := apitest.RequireError(t, rec, http.StatusTooManyRequests, "rate_limited")
	retry, ok := body.Error.Details["retry_after_sec"].(float64)
	require.True(t, ok, "rate_limited carries details.retry_after_sec")
	return retry
}

// tech.md §19 v1.0.1: failed joins from one address hit the limit whatever device_id they send, and
// another address is untouched.
func TestJoinFailuresFromOneAddressHitTheLimitWhateverTheDevice(t *testing.T) {
	env, h := joinAPI(t)
	for i := range 10 {
		rec := joinAs(t, h, joinReq{remote: client, code: "0000", device: fmt.Sprintf("device-a%03d", i)})
		apitest.RequireError(t, rec, http.StatusNotFound, "invalid_join_code")
		env.Clock.Advance(time.Second)
	}

	limited := joinReq{remote: client, code: seed.JoinCode, device: "device-fresh"}
	require.Equal(t, float64(50), retryAfter(t, joinAs(t, h, limited)), "the first failure leaves the minute 60 s after it was made")
	require.Equal(t, float64(50), retryAfter(t, joinAs(t, h, limited)), "a refused request repeated does not push the wait")
	require.Equal(t, 10, count(t, env, `select count(*) from join_attempts`), "a refused request is not recorded")

	rec := joinAs(t, h, joinReq{remote: neighbor, code: "0000", device: "device-b001"})
	apitest.RequireError(t, rec, http.StatusNotFound, "invalid_join_code")

	env.Clock.Advance(50 * time.Second)
	require.Equal(t, http.StatusOK, joinAs(t, h, limited).Code, "the window slides")
}

// tech.md §7 v10: only a wrong code counts, a right one never does, whatever the answer after it.
func TestJoinWithTheRightCodeDoesNotCountAgainstTheAddress(t *testing.T) {
	env, h := joinAPI(t)
	_, err := env.Pool.Exec(t.Context(), `update staff set blocked_at = now() where id = $1`, env.Seed.Staff["Тимур"])
	require.NoError(t, err)

	failJoins(t, h, 9, client)
	for i := range 5 {
		rec := joinAs(t, h, joinReq{remote: client, code: seed.JoinCode, name: fmt.Sprintf("Мастер %d", i), device: fmt.Sprintf("device-ok%03d", i)})
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	}
	apitest.RequireError(t, joinAs(t, h, joinReq{remote: client, code: seed.JoinCode, name: "Тимур", device: "device-blocked"}), http.StatusForbidden, "forbidden")
	apitest.RequireError(t, joinAs(t, h, joinReq{remote: client, code: seed.JoinCode, name: "владелец", device: "device-owner"}), http.StatusBadRequest, "validation_failed")
	apitest.RequireError(t, joinAs(t, h, joinReq{remote: client, code: "48", device: "device-short"}), http.StatusBadRequest, "validation_failed")

	apitest.RequireError(t, joinAs(t, h, joinReq{remote: client, code: "0000", device: "device-tenth"}), http.StatusNotFound, "invalid_join_code")
	retryAfter(t, joinAs(t, h, joinReq{remote: client, code: "0000", device: "device-eleventh"}))
}

// A device refused by its own limit is not a guess either: the address keeps its slot.
func TestADeviceRefusalDoesNotCountAgainstTheAddress(t *testing.T) {
	_, h := joinAPI(t)
	for range 5 {
		apitest.RequireError(t, joinAs(t, h, joinReq{remote: client, code: "0000", device: "device-one"}), http.StatusNotFound, "invalid_join_code")
	}
	for range 5 {
		retryAfter(t, joinAs(t, h, joinReq{remote: client, code: "0000", device: "device-one"}))
	}
	failJoins(t, h, 5, client)
	retryAfter(t, joinAs(t, h, joinReq{remote: client, code: "0000", device: "device-two"}))
}

// tech.md §8 v10: a direct request to api with a forged X-Forwarded-For does not get around the limit,
// whether api trusts nobody or trusts Caddy and the request comes from elsewhere.
func TestAForgedForwardedForDoesNotBypassTheJoinLimit(t *testing.T) {
	t.Run("api trusts nobody", func(t *testing.T) {
		_, h := joinAPI(t)
		for i := range 10 {
			rec := joinAs(t, h, joinReq{remote: client, forwarded: []string{fmt.Sprintf("10.0.0.%d", i)}, code: "0000", device: fmt.Sprintf("device-f%03d", i)})
			apitest.RequireError(t, rec, http.StatusNotFound, "invalid_join_code")
		}
		retryAfter(t, joinAs(t, h, joinReq{remote: client, forwarded: []string{"10.0.0.99"}, code: "0000", device: "device-f999"}))
	})
	t.Run("api trusts Caddy, the request comes from the host", func(t *testing.T) {
		env := apitest.New(t)
		env.Proxy = httpx.NewProxyTrust("172.18.0.5", nil, env.Clock.Now)
		h := env.Router(staff.NewHandler(env.Staff, env.Guard, env.Cookies))
		for i := range 10 {
			rec := joinAs(t, h, joinReq{remote: gateway, forwarded: []string{fmt.Sprintf("10.0.0.%d", i)}, code: "0000", device: fmt.Sprintf("device-g%03d", i)})
			apitest.RequireError(t, rec, http.StatusNotFound, "invalid_join_code")
		}
		retryAfter(t, joinAs(t, h, joinReq{remote: gateway, forwarded: []string{"10.0.0.99"}, code: "0000", device: "device-g999"}))
	})
}

// Behind Caddy the limit counts the client Caddy names, not Caddy itself, and a left part of the header
// that the client wrote does not split it.
func TestJoinBehindTheProxyCountsTheForwardedClient(t *testing.T) {
	env := apitest.New(t)
	env.Proxy = httpx.NewProxyTrust("172.18.0.5", nil, env.Clock.Now)
	h := env.Router(staff.NewHandler(env.Staff, env.Guard, env.Cookies))

	for i := range 10 {
		forged := fmt.Sprintf("10.0.0.%d, 203.0.113.7", i)
		rec := joinAs(t, h, joinReq{remote: caddy, forwarded: []string{forged}, code: "0000", device: fmt.Sprintf("device-c%03d", i)})
		apitest.RequireError(t, rec, http.StatusNotFound, "invalid_join_code")
	}
	retryAfter(t, joinAs(t, h, joinReq{remote: caddy, forwarded: []string{"203.0.113.7"}, code: seed.JoinCode, device: "device-c999"}))

	rec := joinAs(t, h, joinReq{remote: caddy, forwarded: []string{"198.51.100.9"}, code: seed.JoinCode, device: "device-n001"})
	require.Equal(t, http.StatusOK, rec.Code, "another client behind the same Caddy is untouched")
}

// tech.md §7 v10: parallel requests of one address do not slip through the limit together.
func TestJoinAddressLimitHoldsUnderParallelRequests(t *testing.T) {
	env, h := joinAPI(t)
	const n = 20
	statuses := make(chan int, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			statuses <- joinAs(t, h, joinReq{remote: client, code: "0000", device: fmt.Sprintf("device-p%03d", i)}).Code
		}()
	}
	wg.Wait()
	close(statuses)
	got := map[int]int{}
	for s := range statuses {
		got[s]++
	}
	require.Equal(t, map[int]int{http.StatusNotFound: 10, http.StatusTooManyRequests: 10}, got)
	require.Equal(t, 10, count(t, env, `select count(*) from join_attempts`))
}

// tech.md §7 v10: 60 failed joins a minute on the whole server write one warning, then none for a minute.
func TestJoinFailureCeilingWarnsOncePerMinute(t *testing.T) {
	env := apitest.New(t)
	var logs bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logs, nil))
	svc := staff.NewService(env.Pool, staff.NewRepository(), venue.NewRepository(), layout.NewRepository(), shift.NewRepository(), env.Issuer, env.Hub, env.Clock.Now,
		staff.NewJoinLimits(true, logger))
	h := env.Router(staff.NewHandler(svc, env.Guard, env.Cookies))
	warnings := func() int { return strings.Count(logs.String(), `"msg":"join failures over ceiling"`) }

	for i := range 5 {
		failJoins(t, h, 10, fmt.Sprintf("203.0.113.%d:5000", i))
	}
	failJoins(t, h, 9, "203.0.113.5:5000")
	require.Zero(t, warnings(), "59 failures stay below the ceiling")
	failJoins(t, h, 1, "203.0.113.5:5000")
	require.Equal(t, 1, warnings(), "the 60th failure reaches it")
	require.Contains(t, logs.String(), `"level":"WARN"`)
	failJoins(t, h, 10, "203.0.113.6:5000")
	require.Equal(t, 1, warnings(), "one warning a minute")

	env.Clock.Advance(30 * time.Second)
	for i := range 6 {
		failJoins(t, h, 10, fmt.Sprintf("198.51.100.%d:5000", i))
	}
	require.Equal(t, 1, warnings(), "30 s after the warning the ceiling stays quiet")
	env.Clock.Advance(30 * time.Second)
	failJoins(t, h, 1, "198.51.100.6:5000")
	require.Equal(t, 2, warnings(), "a minute after the warning the next failure over the ceiling warns again")

	require.Equal(t, http.StatusOK, joinAs(t, h, joinReq{remote: "192.0.2.50:5000", code: seed.JoinCode, device: "device-calm"}).Code, "the ceiling never refuses a request")
}

// tech.md §14 v10: ADDR_LIMITS=off drops the address limit; the device limit stays.
func TestJoinWithAddressLimitsOff(t *testing.T) {
	env := apitest.New(t)
	svc := staff.NewService(env.Pool, staff.NewRepository(), venue.NewRepository(), layout.NewRepository(), shift.NewRepository(), env.Issuer, env.Hub, env.Clock.Now,
		staff.NewJoinLimits(false, slog.New(slog.DiscardHandler)))
	h := env.Router(staff.NewHandler(svc, env.Guard, env.Cookies))
	failJoins(t, h, 15, client)
	for range 5 {
		apitest.RequireError(t, joinAs(t, h, joinReq{remote: client, code: "0000", device: "device-same"}), http.StatusNotFound, "invalid_join_code")
	}
	retryAfter(t, joinAs(t, h, joinReq{remote: client, code: "0000", device: "device-same"}))
}
