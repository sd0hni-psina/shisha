package staff_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/staff"
	"shisha/server/seed"
)

func joinAPI(t *testing.T) (*apitest.Env, http.Handler) {
	t.Helper()
	env := apitest.New(t)
	return env, env.Router(staff.NewHandler(env.Staff, env.Guard, env.Cookies))
}

func join(t *testing.T, h http.Handler, code, name, device string) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, h, apitest.Request{
		Method: http.MethodPost, Path: "/api/v1/join", Agent: "Mozilla/5.0 (iPhone)",
		Body: staff.JoinInput{Code: code, DisplayName: name, DeviceID: device},
	})
}

func count(t *testing.T, env *apitest.Env, sql string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, env.Pool.QueryRow(t.Context(), sql, args...).Scan(&n))
	return n
}

func TestJoinCreatesAMasterWithASessionAndListsTheHalls(t *testing.T) {
	env, h := joinAPI(t)
	rec := join(t, h, seed.JoinCode, "Дамир", "device-0001")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	got := apitest.Decode[domain.JoinSession](t, rec)
	require.Empty(t, got.Venue.JoinCode, "tech.md §7 v13: a master joining does not see the real code")
	require.Equal(t, []string{seed.MainHall, seed.VIPHall}, []string{got.Halls[0].Name, got.Halls[1].Name})

	claims, err := env.Issuer.Parse(got.AccessToken, env.Clock.Now())
	require.NoError(t, err)
	require.Equal(t, domain.RoleMaster, claims.Role)
	require.Equal(t, env.Seed.VenueID, claims.VenueID)
	require.Equal(t, 1, count(t, env, `select count(*) from staff where display_name = 'Дамир' and role = 'master'`))
	require.Equal(t, 1, count(t, env, `select count(*) from staff_sessions where id = $1 and staff_id = $2 and device_id = 'device-0001' and user_agent = 'Mozilla/5.0 (iPhone)'`, claims.SessionID, claims.StaffID))
	require.Equal(t, 1, count(t, env, `select count(*) from join_attempts where device_id = 'device-0001' and success`))

	cookie := apitest.RefreshCookie(rec)
	require.NotNil(t, cookie)
	require.True(t, cookie.HttpOnly)
	require.True(t, cookie.Secure)
	require.Equal(t, "/api/v1/auth", cookie.Path)
	require.Equal(t, http.SameSiteLaxMode, cookie.SameSite)
}

// Contract test of POST /join against contracts/fixtures/auth.json, which the client decoder reads too.
func TestJoinMatchesTheContractFixture(t *testing.T) {
	_, h := joinAPI(t)
	rec := join(t, h, seed.JoinCode, "Дамир", "device-0001")
	require.Equal(t, http.StatusOK, rec.Code)

	raw, err := os.ReadFile("../../../contracts/fixtures/auth.json")
	require.NoError(t, err)
	var fixture map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &fixture))
	httpxtest.RequireSameShape(t, fixture["join"], rec.Body.Bytes())
}

// tech.md §17 slice 1 tests: join is idempotent per device_id.
func TestJoinTwiceFromOneDeviceKeepsTheMasterAndTheSession(t *testing.T) {
	env, h := joinAPI(t)
	first := join(t, h, seed.JoinCode, "Дамир", "device-0001")
	second := join(t, h, seed.JoinCode, "Дамир", "device-0001")
	require.Equal(t, http.StatusOK, second.Code)

	a, err := env.Issuer.Parse(apitest.Decode[domain.JoinSession](t, first).AccessToken, env.Clock.Now())
	require.NoError(t, err)
	b, err := env.Issuer.Parse(apitest.Decode[domain.JoinSession](t, second).AccessToken, env.Clock.Now())
	require.NoError(t, err)
	require.Equal(t, a.StaffID, b.StaffID)
	require.Equal(t, a.SessionID, b.SessionID)
	require.Equal(t, 1, count(t, env, `select count(*) from staff where display_name = 'Дамир'`))
	require.Equal(t, 1, count(t, env, `select count(*) from staff_sessions where staff_id = $1`, a.StaffID))
	require.NotEqual(t, apitest.RefreshCookie(first).Value, apitest.RefreshCookie(second).Value, "the refresh token rotates")
}

// tech.md §17 slice 1: a second device with the same name makes a second session, not a second master.
func TestJoinFromASecondDeviceAddsASessionToTheSameMaster(t *testing.T) {
	env, h := joinAPI(t)
	rec := join(t, h, seed.JoinCode, "ерлан", "device-0002")
	require.Equal(t, http.StatusOK, rec.Code)

	claims, err := env.Issuer.Parse(apitest.Decode[domain.JoinSession](t, rec).AccessToken, env.Clock.Now())
	require.NoError(t, err)
	require.Equal(t, env.Seed.Staff["Ерлан"], claims.StaffID, "the name matches ignoring case")
	require.Equal(t, 1, count(t, env, `select count(*) from staff where lower(display_name) = 'ерлан'`))
	require.Equal(t, 2, count(t, env, `select count(*) from staff_sessions where staff_id = $1`, claims.StaffID), "the seed session and this one")
}

func TestJoinErrors(t *testing.T) {
	env, h := joinAPI(t)
	_, err := env.Pool.Exec(t.Context(), `update staff set blocked_at = now() where id = $1`, env.Seed.Staff["Тимур"])
	require.NoError(t, err)

	cases := []struct {
		name       string
		code, who  string
		device     string
		wantStatus int
		wantCode   string
		wantField  string
		recorded   bool
	}{
		{"a wrong code is invalid_join_code and counts as an attempt", "0000", "Дамир", "device-0001", http.StatusNotFound, "invalid_join_code", "", true},
		{"a code of three digits is a validation error and no attempt", "481", "Дамир", "device-0002", http.StatusBadRequest, "validation_failed", "code", false},
		{"an empty name is a validation error", seed.JoinCode, "  ", "device-0003", http.StatusBadRequest, "validation_failed", "display_name", false},
		{"a short device id is a validation error", seed.JoinCode, "Дамир", "dev", http.StatusBadRequest, "validation_failed", "device_id", false},
		{"the owner's name is taken: a code never grants more than a master", seed.JoinCode, "владелец", "device-0004", http.StatusBadRequest, "validation_failed", "display_name", true},
		{"a blocked master is forbidden", seed.JoinCode, "Тимур", "device-0005", http.StatusForbidden, "forbidden", "", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := join(t, h, tc.code, tc.who, tc.device)
			body := apitest.RequireError(t, rec, tc.wantStatus, tc.wantCode)
			if tc.wantField != "" {
				fields, ok := body.Error.Details["fields"].(map[string]any)
				require.True(t, ok)
				require.Contains(t, fields, tc.wantField)
			}
			require.Nil(t, apitest.RefreshCookie(rec))
			want := 0
			if tc.recorded {
				want = 1
			}
			require.Equal(t, want, count(t, env, `select count(*) from join_attempts where device_id = $1`, tc.device))
		})
	}
	require.Equal(t, 0, count(t, env, `select count(*) from staff where lower(display_name) = 'владелец' and role = 'master'`))
}

func TestJoinRejectsUnknownFields(t *testing.T) {
	_, h := joinAPI(t)
	rec := apitest.Do(t, h, apitest.Request{
		Method: http.MethodPost, Path: "/api/v1/join",
		RawBody: `{"code":"4815","display_name":"Дамир","device_id":"device-0001","role":"owner"}`,
	})
	apitest.RequireError(t, rec, http.StatusBadRequest, "validation_failed")
}

// tech.md §17 slice 1: the sixth attempt within a minute is rate_limited with retry_after_sec,
// and the device gets in again once that wait is over.
func TestJoinRateLimitAtTheBoundary(t *testing.T) {
	env, h := joinAPI(t)
	for i := range 5 {
		rec := join(t, h, "0000", "Дамир", "device-0001")
		require.Equalf(t, http.StatusNotFound, rec.Code, "attempt %d", i+1)
		env.Clock.Advance(time.Second)
	}

	rec := join(t, h, seed.JoinCode, "Дамир", "device-0001")
	body := apitest.RequireError(t, rec, http.StatusTooManyRequests, "rate_limited")
	require.Equal(t, float64(55), body.Error.Details["retry_after_sec"], "the first attempt leaves the window 60 s after it was made")
	require.Equal(t, 5, count(t, env, `select count(*) from join_attempts where device_id = 'device-0001'`), "a refused attempt is not recorded")

	env.Clock.Advance(54 * time.Second)
	apitest.RequireError(t, join(t, h, seed.JoinCode, "Дамир", "device-0001"), http.StatusTooManyRequests, "rate_limited")
	env.Clock.Advance(time.Second)
	require.Equal(t, http.StatusOK, join(t, h, seed.JoinCode, "Дамир", "device-0001").Code)

	require.Equal(t, http.StatusOK, join(t, h, seed.JoinCode, "Дамир", "device-0002").Code, "the limit is per device")
}

// Parallel requests of one device cannot slip past the limit together.
func TestJoinRateLimitHoldsUnderParallelRequests(t *testing.T) {
	env, h := joinAPI(t)
	const n = 10
	statuses := make(chan int, n)
	var wg sync.WaitGroup
	for range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			statuses <- join(t, h, "0000", "Дамир", "device-0001").Code
		}()
	}
	wg.Wait()
	close(statuses)
	got := map[int]int{}
	for s := range statuses {
		got[s]++
	}
	require.Equal(t, map[int]int{http.StatusNotFound: 5, http.StatusTooManyRequests: 5}, got)
	require.Equal(t, 5, count(t, env, `select count(*) from join_attempts where device_id = 'device-0001'`))
}

// Two devices joining with one new name at once must not create two masters.
func TestParallelJoinsWithOneNameCreateOneMaster(t *testing.T) {
	env, h := joinAPI(t)
	const n = 4
	var wg sync.WaitGroup
	codes := make(chan int, n)
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes <- join(t, h, seed.JoinCode, "Дамир", fmt.Sprintf("device-000%d", i)).Code
		}()
	}
	wg.Wait()
	close(codes)
	for c := range codes {
		require.Equal(t, http.StatusOK, c)
	}
	require.Equal(t, 1, count(t, env, `select count(*) from staff where display_name = 'Дамир'`))
	require.Equal(t, n, count(t, env, `select count(*) from staff_sessions ss join staff s on s.id = ss.staff_id where s.display_name = 'Дамир'`))
}

func TestPatchMeChangesTheThemeAndKeepsIt(t *testing.T) {
	env, h := joinAPI(t)
	token, _ := env.Login(t, "Ерлан", "device-0001")

	rec := apitest.Do(t, h, apitest.Request{Method: http.MethodPatch, Path: "/api/v1/me", Token: token, Body: map[string]string{"theme": "light"}})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, domain.ThemeLight, apitest.Decode[domain.Staff](t, rec).Theme)

	me := apitest.Do(t, h, apitest.Request{Method: http.MethodGet, Path: "/api/v1/me", Token: token})
	require.Equal(t, domain.ThemeLight, apitest.Decode[domain.Me](t, me).Staff.Theme)

	for _, body := range []string{`{}`, `{"theme":null}`} {
		rec := apitest.Do(t, h, apitest.Request{Method: http.MethodPatch, Path: "/api/v1/me", Token: token, RawBody: body})
		require.Equal(t, http.StatusOK, rec.Code)
		require.Equal(t, domain.ThemeLight, apitest.Decode[domain.Staff](t, rec).Theme, "body %s changes nothing", body)
	}
}

func TestPatchMeErrors(t *testing.T) {
	env, h := joinAPI(t)
	token, _ := env.Login(t, "Ерлан", "device-0001")
	blocked, _ := env.Login(t, "Тимур", "device-0002")
	_, err := env.Pool.Exec(t.Context(), `update staff set blocked_at = now() where id = $1`, env.Seed.Staff["Тимур"])
	require.NoError(t, err)

	cases := []struct {
		name       string
		token      string
		body       string
		wantStatus int
		wantCode   string
	}{
		{"a theme outside the list is a validation error", token, `{"theme":"blue"}`, http.StatusBadRequest, "validation_failed"},
		{"an unknown field is a validation error", token, `{"display_name":"Босс"}`, http.StatusBadRequest, "validation_failed"},
		{"no token is unauthorized", "", `{"theme":"light"}`, http.StatusUnauthorized, "unauthorized"},
		{"a blocked master is forbidden", blocked, `{"theme":"light"}`, http.StatusForbidden, "forbidden"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := apitest.Do(t, h, apitest.Request{Method: http.MethodPatch, Path: "/api/v1/me", Token: tc.token, RawBody: tc.body})
			apitest.RequireError(t, rec, tc.wantStatus, tc.wantCode)
		})
	}
}
