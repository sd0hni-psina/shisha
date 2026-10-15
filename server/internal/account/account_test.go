package account_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/account"
	"shisha/server/internal/apitest"
	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/staff"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

func authAPI(t *testing.T) (*apitest.Env, http.Handler) {
	t.Helper()
	env := apitest.New(t)
	svc := account.NewService(account.Config{
		Pool:      env.Pool,
		Accounts:  account.NewRepository(),
		StaffRepo: staff.NewRepository(),
		Staff:     env.Staff,
		VenueRepo: venue.NewRepository(),
		Venues:    env.Venues,
		// A low count keeps -race fast; the format still carries it, so login reads it back.
		Hasher:     auth.NewPasswordHasher(1000),
		Issuer:     env.Issuer,
		RefreshTTL: apitest.RefreshTTL,
		Clock:      env.Clock.Now,
		Limits:     account.NewLimits(true),
	})
	return env, env.Router(account.NewHandler(svc, env.Cookies), staff.NewHandler(env.Staff, env.Guard, env.Cookies))
}

func post(t *testing.T, h http.Handler, path string, body any, cookie string) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, h, apitest.Request{Method: http.MethodPost, Path: path, Body: body, Cookie: cookie, Agent: "test-agent"})
}

func register(t *testing.T, h http.Handler, email string) *httptest.ResponseRecorder {
	t.Helper()
	return post(t, h, "/api/v1/auth/register", account.RegisterInput{
		Email: email, Password: "секрет-пароль", DisplayName: "Аслан", VenueName: "Дым на Сатпаева",
	}, "")
}

func fixture(t *testing.T, key string) json.RawMessage {
	t.Helper()
	raw, err := os.ReadFile("../../../contracts/fixtures/auth.json")
	require.NoError(t, err)
	var all map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &all))
	return all[key]
}

func count(t *testing.T, env *apitest.Env, sql string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, env.Pool.QueryRow(t.Context(), sql, args...).Scan(&n))
	return n
}

func getMe(t *testing.T, h http.Handler, token string) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, h, apitest.Request{Method: http.MethodGet, Path: "/api/v1/me", Token: token})
}

// tech.md §17 slice 1: the owner registers and gets a venue with the default plan.
func TestRegisterCreatesTheVenueTheOwnerAndASession(t *testing.T) {
	env, h := authAPI(t)
	rec := register(t, h, " aslan@example.kz ")
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	httpxtest.RequireSameShape(t, fixture(t, "register"), rec.Body.Bytes())

	got := apitest.Decode[domain.AccountSession](t, rec)
	require.Equal(t, "Дым на Сатпаева", got.Venue.Name)
	require.Regexp(t, `^[0-9]{4}$`, got.Venue.JoinCode)
	require.NotEqual(t, seed.JoinCode, got.Venue.JoinCode)
	plan, err := venue.NewRepository().GetPlan(t.Context(), env.Pool, got.Venue.ID)
	require.NoError(t, err)
	require.Equal(t, domain.DefaultPlan(), plan)

	var hash string
	require.NoError(t, env.Pool.QueryRow(t.Context(), `select password_hash from accounts where email = 'aslan@example.kz'`).Scan(&hash))
	require.True(t, strings.HasPrefix(hash, "pbkdf2-sha256$"))
	require.NotContains(t, hash, "секрет")

	me := getMe(t, h, got.AccessToken)
	require.Equal(t, http.StatusOK, me.Code)
	body := apitest.Decode[domain.Me](t, me)
	require.Equal(t, domain.RoleOwner, body.Staff.Role)
	require.Equal(t, "Аслан", body.Staff.DisplayName)
	require.Equal(t, got.Venue.ID, body.Venue.ID)
	require.Equal(t, 1, count(t, env, `select count(*) from staff where venue_id = $1 and account_id is not null`, got.Venue.ID))

	cookie := apitest.RefreshCookie(rec)
	require.NotNil(t, cookie)
	require.True(t, cookie.HttpOnly && cookie.Secure)
	require.Equal(t, "/api/v1/auth", cookie.Path)
	require.Equal(t, int((2160 * time.Hour).Seconds()), cookie.MaxAge)
}

func TestRegisterErrors(t *testing.T) {
	env, h := authAPI(t)
	require.Equal(t, http.StatusCreated, register(t, h, "aslan@example.kz").Code)

	cases := []struct {
		name      string
		body      account.RegisterInput
		wantField string
		wantWhy   string
	}{
		{"a taken email is a validation error, whatever its case", account.RegisterInput{Email: "ASLAN@example.kz", Password: "секрет-пароль", DisplayName: "А", VenueName: "Б"}, "email", domain.ReasonTaken},
		{"the seeded owner's email is taken too", account.RegisterInput{Email: "owner@example.kz", Password: "секрет-пароль", DisplayName: "А", VenueName: "Б"}, "email", domain.ReasonTaken},
		{"a short password is a validation error", account.RegisterInput{Email: "new@example.kz", Password: "1234567", DisplayName: "А", VenueName: "Б"}, "password", domain.ReasonLength},
		{"a missing venue name is a validation error", account.RegisterInput{Email: "new@example.kz", Password: "секрет-пароль", DisplayName: "А"}, "venue_name", domain.ReasonRequired},
		{"an email without @ is a validation error", account.RegisterInput{Email: "new.example.kz", Password: "секрет-пароль", DisplayName: "А", VenueName: "Б"}, "email", domain.ReasonFormat},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := post(t, h, "/api/v1/auth/register", tc.body, "")
			body := apitest.RequireError(t, rec, http.StatusBadRequest, "validation_failed")
			fields, ok := body.Error.Details["fields"].(map[string]any)
			require.True(t, ok)
			require.Equal(t, tc.wantWhy, fields[tc.wantField])
			require.Nil(t, apitest.RefreshCookie(rec))
		})
	}
	require.Equal(t, 2, count(t, env, `select count(*) from venues`), "no half-made venue is left behind")
}

func TestLoginOpensASessionForTheOwner(t *testing.T) {
	_, h := authAPI(t)
	created := apitest.Decode[domain.AccountSession](t, register(t, h, "aslan@example.kz"))

	rec := post(t, h, "/api/v1/auth/login", account.LoginInput{Email: "Aslan@Example.kz", Password: "секрет-пароль"}, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	httpxtest.RequireSameShape(t, fixture(t, "login"), rec.Body.Bytes())
	got := apitest.Decode[domain.AccountSession](t, rec)
	require.Equal(t, created.Venue, got.Venue)
	require.NotNil(t, apitest.RefreshCookie(rec))
	require.Equal(t, http.StatusOK, getMe(t, h, got.AccessToken).Code)
}

// The seed's owner logs in with the documented password (tech.md §14 v4).
func TestTheSeededOwnerLogsIn(t *testing.T) {
	_, h := authAPI(t)
	rec := post(t, h, "/api/v1/auth/login", account.LoginInput{Email: seed.OwnerEmail, Password: seed.OwnerPassword}, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, seed.JoinCode, apitest.Decode[domain.AccountSession](t, rec).Venue.JoinCode)
}

func TestLoginErrors(t *testing.T) {
	env, h := authAPI(t)
	require.Equal(t, http.StatusCreated, register(t, h, "aslan@example.kz").Code)
	blockedEmail := "blocked@example.kz"
	require.Equal(t, http.StatusCreated, register(t, h, blockedEmail).Code)
	_, err := env.Pool.Exec(t.Context(), `
		update staff set blocked_at = now()
		where account_id = (select id from accounts where email = $1)`, blockedEmail)
	require.NoError(t, err)

	wrong := post(t, h, "/api/v1/auth/login", account.LoginInput{Email: "aslan@example.kz", Password: "не-тот-пароль"}, "")
	unknown := post(t, h, "/api/v1/auth/login", account.LoginInput{Email: "nobody@example.kz", Password: "не-тот-пароль"}, "")
	apitest.RequireError(t, wrong, http.StatusUnauthorized, "unauthorized")
	apitest.RequireError(t, unknown, http.StatusUnauthorized, "unauthorized")
	require.JSONEq(t, wrong.Body.String(), unknown.Body.String(), "a wrong password and an unknown email look alike")

	apitest.RequireError(t, post(t, h, "/api/v1/auth/login", account.LoginInput{Email: blockedEmail, Password: "секрет-пароль"}, ""), http.StatusForbidden, "forbidden")
	apitest.RequireError(t, post(t, h, "/api/v1/auth/login", account.LoginInput{Email: "aslan@example.kz"}, ""), http.StatusBadRequest, "validation_failed")
}

func refresh(t *testing.T, h http.Handler, cookie string) *httptest.ResponseRecorder {
	t.Helper()
	return post(t, h, "/api/v1/auth/refresh", nil, cookie)
}

// tech.md §17 slice 1: an expired access token is renewed by the cookie, and the old refresh
// token stops working after the rotation.
func TestRefreshRotatesTheCookie(t *testing.T) {
	env, h := authAPI(t)
	created := register(t, h, "aslan@example.kz")
	first := apitest.RefreshCookie(created).Value

	env.Clock.Advance(31 * time.Minute)
	apitest.RequireError(t, getMe(t, h, apitest.Decode[domain.AccountSession](t, created).AccessToken), http.StatusUnauthorized, "unauthorized")

	rec := refresh(t, h, first)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	httpxtest.RequireSameShape(t, fixture(t, "refresh"), rec.Body.Bytes())
	second := apitest.RefreshCookie(rec)
	require.NotNil(t, second)
	require.NotEqual(t, first, second.Value)
	require.True(t, second.HttpOnly && second.Secure)
	require.Equal(t, http.StatusOK, getMe(t, h, apitest.Decode[domain.AccessToken](t, rec).AccessToken).Code)

	env.Clock.Advance(domain.RefreshGraceWindow + time.Second)
	old := refresh(t, h, first)
	apitest.RequireError(t, old, http.StatusUnauthorized, "unauthorized")
	cleared := apitest.RefreshCookie(old)
	require.NotNil(t, cleared, "a dead cookie is dropped")
	require.Negative(t, cleared.MaxAge)

	require.Equal(t, http.StatusOK, refresh(t, h, second.Value).Code, "the new cookie works")
}

// tech.md §8 v12, T14: a response to /auth/refresh lost on bad hall Wi-Fi must not log the master
// out. A retry with the just-superseded cookie inside the 60 second grace window gets a fresh
// rotation, not 401; the same retry outside the window does get 401.
func TestRefreshRetryWithinGraceWindowSucceeds(t *testing.T) {
	env, h := authAPI(t)
	created := register(t, h, "aslan@example.kz")
	first := apitest.RefreshCookie(created).Value

	rec := refresh(t, h, first)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	second := apitest.RefreshCookie(rec)
	require.NotNil(t, second)

	// The response to the first refresh never reached the client: it retries with the same old cookie.
	retry := refresh(t, h, first)
	require.Equal(t, http.StatusOK, retry.Code, retry.Body.String())
	fresh := apitest.RefreshCookie(retry)
	require.NotNil(t, fresh)
	require.NotEqual(t, first, fresh.Value)
	require.NotEqual(t, second.Value, fresh.Value, "the retry gets its own fresh rotation, not a replay")
	require.Equal(t, http.StatusOK, getMe(t, h, apitest.Decode[domain.AccessToken](t, retry).AccessToken).Code)

	env.Clock.Advance(domain.RefreshGraceWindow + time.Second)
	apitest.RequireError(t, refresh(t, h, first), http.StatusUnauthorized, "unauthorized")
	require.Equal(t, http.StatusOK, refresh(t, h, fresh.Value).Code, "the latest cookie still works")
}

func TestRefreshErrors(t *testing.T) {
	env, h := authAPI(t)
	cookieOf := func(email string) string {
		t.Helper()
		return apitest.RefreshCookie(register(t, h, email)).Value
	}
	revoked := cookieOf("revoked@example.kz")
	_, err := env.Pool.Exec(t.Context(), `update staff_sessions set revoked_at = now() where refresh_token_hash = $1`, auth.HashRefreshToken(revoked))
	require.NoError(t, err)
	blocked := cookieOf("blocked@example.kz")
	_, err = env.Pool.Exec(t.Context(), `
		update staff set blocked_at = now()
		where id = (select staff_id from staff_sessions where refresh_token_hash = $1)`, auth.HashRefreshToken(blocked))
	require.NoError(t, err)
	stale := cookieOf("stale@example.kz")

	apitest.RequireError(t, refresh(t, h, ""), http.StatusUnauthorized, "unauthorized")
	apitest.RequireError(t, refresh(t, h, "made-up-token"), http.StatusUnauthorized, "unauthorized")
	apitest.RequireError(t, refresh(t, h, revoked), http.StatusUnauthorized, "unauthorized")
	apitest.RequireError(t, refresh(t, h, blocked), http.StatusForbidden, "forbidden")

	env.Clock.Advance(apitest.RefreshTTL + time.Minute)
	apitest.RequireError(t, refresh(t, h, stale), http.StatusUnauthorized, "unauthorized")
}

// Several refreshes racing with one cookie: the row lock serializes them, so the first to commit
// rotates normally and the second finds its presented hash as the brand new prev_refresh_hash and
// succeeds too, inside the grace window of tech.md §8 v12 (T14). From the third request on, the
// presented hash matches neither column any more: exactly two win, the rest get unauthorized.
func TestParallelRefreshesWithOneCookieRotateTwice(t *testing.T) {
	_, h := authAPI(t)
	cookie := apitest.RefreshCookie(register(t, h, "aslan@example.kz")).Value
	const n = 6
	codes := make(chan int, n)
	var wg sync.WaitGroup
	for range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes <- refresh(t, h, cookie).Code
		}()
	}
	wg.Wait()
	close(codes)
	got := map[int]int{}
	for c := range codes {
		got[c]++
	}
	require.Equal(t, map[int]int{http.StatusOK: 2, http.StatusUnauthorized: n - 2}, got)
}

func TestLogoutRevokesTheSessionAndDropsTheCookie(t *testing.T) {
	env, h := authAPI(t)
	created := register(t, h, "aslan@example.kz")
	cookie := apitest.RefreshCookie(created).Value
	token := apitest.Decode[domain.AccountSession](t, created).AccessToken

	rec := post(t, h, "/api/v1/auth/logout", nil, cookie)
	require.Equal(t, http.StatusNoContent, rec.Code)
	cleared := apitest.RefreshCookie(rec)
	require.NotNil(t, cleared)
	require.Negative(t, cleared.MaxAge)
	require.Equal(t, 1, count(t, env, `select count(*) from staff_sessions where refresh_token_hash = $1 and revoked_at is not null`, auth.HashRefreshToken(cookie)))

	apitest.RequireError(t, refresh(t, h, cookie), http.StatusUnauthorized, "unauthorized")
	apitest.RequireError(t, getMe(t, h, token), http.StatusUnauthorized, "unauthorized")

	again := post(t, h, "/api/v1/auth/logout", nil, "")
	require.Equal(t, http.StatusNoContent, again.Code, "logout without a cookie is a no-op")
}
