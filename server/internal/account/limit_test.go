package account_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/account"
	"shisha/server/internal/apitest"
)

const (
	owner    = "aslan@example.kz"
	password = "секрет-пароль"
	home     = "203.0.113.7:51000"
)

// addr gives the i-th address of a test network, so a test can spread requests over many clients.
func addr(i int) string { return fmt.Sprintf("198.51.100.%d:5000", i) }

func loginFrom(t *testing.T, h http.Handler, remote, email, pass string, forwarded ...string) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, h, apitest.Request{
		Method: http.MethodPost, Path: "/api/v1/auth/login", Agent: "test-agent",
		RemoteAddr: remote, ForwardedFor: forwarded,
		Body: account.LoginInput{Email: email, Password: pass},
	})
}

func registerFrom(t *testing.T, h http.Handler, remote, email string) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, h, apitest.Request{
		Method: http.MethodPost, Path: "/api/v1/auth/register", Agent: "test-agent", RemoteAddr: remote,
		Body: account.RegisterInput{Email: email, Password: password, DisplayName: "Аслан", VenueName: "Дым на Сатпаева"},
	})
}

func limitedFor(t *testing.T, rec *httptest.ResponseRecorder) float64 {
	t.Helper()
	body := apitest.RequireError(t, rec, http.StatusTooManyRequests, "rate_limited")
	retry, ok := body.Error.Details["retry_after_sec"].(float64)
	require.True(t, ok, "rate_limited carries details.retry_after_sec")
	return retry
}

// tech.md §8 v10: every login of one address counts, the right password too, since each costs a hash.
func TestLoginIsLimitedPerAddress(t *testing.T) {
	env, h := authAPI(t)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(1), owner).Code)

	for i := range 10 {
		require.Equalf(t, http.StatusOK, loginFrom(t, h, home, owner, password).Code, "login %d", i+1)
		env.Clock.Advance(time.Second)
	}
	require.Equal(t, float64(50), limitedFor(t, loginFrom(t, h, home, owner, password)))
	require.Equal(t, float64(50), limitedFor(t, loginFrom(t, h, home, owner, password)), "a refused login repeated does not push the wait")
	require.Equal(t, http.StatusOK, loginFrom(t, h, addr(2), owner, password).Code, "another address is untouched")

	env.Clock.Advance(50 * time.Second)
	require.Equal(t, http.StatusOK, loginFrom(t, h, home, owner, password).Code, "the window slides")
}

// tech.md §8 v10: five wrong passwords for one email from anywhere close it for the minute, the right
// password included; another email is untouched.
func TestLoginFailuresAreLimitedPerEmail(t *testing.T) {
	_, h := authAPI(t)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(1), owner).Code)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(1), "other@example.kz").Code)

	for i := range 5 {
		apitest.RequireError(t, loginFrom(t, h, addr(10+i), owner, "не-тот-пароль"), http.StatusUnauthorized, "unauthorized")
	}
	require.Equal(t, float64(60), limitedFor(t, loginFrom(t, h, addr(20), owner, password)))
	require.Equal(t, http.StatusOK, loginFrom(t, h, addr(20), "other@example.kz", password).Code)
}

// The key is the email trimmed and lowered, so another spelling of the same address is the same key.
func TestLoginEmailLimitIgnoresCaseAndSpaces(t *testing.T) {
	_, h := authAPI(t)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(1), owner).Code)
	spellings := []string{owner, " Aslan@Example.kz", "ASLAN@EXAMPLE.KZ ", "aslan@EXAMPLE.kz", "Aslan@example.KZ"}
	for i, email := range spellings {
		apitest.RequireError(t, loginFrom(t, h, addr(10+i), email, "не-тот-пароль"), http.StatusUnauthorized, "unauthorized")
	}
	limitedFor(t, loginFrom(t, h, addr(20), owner, password))
}

// An unknown email is limited exactly like a known one: the limit does not reveal which accounts exist.
func TestLoginEmailLimitDoesNotRevealTheAccount(t *testing.T) {
	_, h := authAPI(t)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(1), owner).Code)
	for i := range 5 {
		apitest.RequireError(t, loginFrom(t, h, addr(10+i), owner, "не-тот-пароль"), http.StatusUnauthorized, "unauthorized")
		apitest.RequireError(t, loginFrom(t, h, addr(30+i), "nobody@example.kz", "не-тот-пароль"), http.StatusUnauthorized, "unauthorized")
	}
	known := loginFrom(t, h, addr(20), owner, "не-тот-пароль")
	unknown := loginFrom(t, h, addr(40), "nobody@example.kz", "не-тот-пароль")
	require.Equal(t, limitedFor(t, known), limitedFor(t, unknown))
	require.JSONEq(t, known.Body.String(), unknown.Body.String())
}

// A login with the right password does not count against the email.
func TestSuccessfulLoginsDoNotCountAgainstTheEmail(t *testing.T) {
	_, h := authAPI(t)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(1), owner).Code)
	for i := range 4 {
		apitest.RequireError(t, loginFrom(t, h, addr(10+i), owner, "не-тот-пароль"), http.StatusUnauthorized, "unauthorized")
	}
	for i := range 8 {
		require.Equalf(t, http.StatusOK, loginFrom(t, h, addr(20+i), owner, password).Code, "login %d", i+1)
	}
	apitest.RequireError(t, loginFrom(t, h, addr(30), owner, "не-тот-пароль"), http.StatusUnauthorized, "unauthorized")
	limitedFor(t, loginFrom(t, h, addr(31), owner, password))
}

// An invalid body is no attempt: it neither hashes nor counts.
func TestALoginWithoutAPasswordDoesNotCount(t *testing.T) {
	_, h := authAPI(t)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(1), owner).Code)
	for range 12 {
		apitest.RequireError(t, loginFrom(t, h, home, owner, ""), http.StatusBadRequest, "validation_failed")
	}
	require.Equal(t, http.StatusOK, loginFrom(t, h, home, owner, password).Code)
}

// tech.md §8 v10: a direct request with a forged X-Forwarded-For counts against its connection.
func TestAForgedForwardedForDoesNotBypassTheLoginLimit(t *testing.T) {
	_, h := authAPI(t)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(1), owner).Code)
	for i := range 10 {
		require.Equal(t, http.StatusOK, loginFrom(t, h, home, owner, password, fmt.Sprintf("10.0.0.%d", i)).Code)
	}
	limitedFor(t, loginFrom(t, h, home, owner, password, "10.0.0.99"))
}

// tech.md §8 v10: five registrations an hour per address, a taken email counts, an invalid body does not.
func TestRegisterIsLimitedPerAddress(t *testing.T) {
	env, h := authAPI(t)
	for range 3 {
		apitest.RequireError(t, registerFrom(t, h, home, "not-an-email"), http.StatusBadRequest, "validation_failed")
	}
	for i := range 4 {
		require.Equal(t, http.StatusCreated, registerFrom(t, h, home, fmt.Sprintf("owner%d@example.kz", i)).Code)
		env.Clock.Advance(time.Minute)
	}
	apitest.RequireError(t, registerFrom(t, h, home, "owner0@example.kz"), http.StatusBadRequest, "validation_failed")

	require.Equal(t, float64(3600-4*60), limitedFor(t, registerFrom(t, h, home, "owner9@example.kz")))
	require.Equal(t, 4, count(t, env, `select count(*) from accounts where email ~ '^owner[0-9]+@'`), "a refused registration creates nothing")
	require.Equal(t, http.StatusCreated, registerFrom(t, h, addr(2), "owner9@example.kz").Code, "another address is untouched")

	env.Clock.Advance(time.Hour)
	require.Equal(t, http.StatusCreated, registerFrom(t, h, home, "owner10@example.kz").Code)
}
