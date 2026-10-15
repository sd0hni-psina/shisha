package push_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/push"
	"shisha/server/internal/staff"
	"shisha/server/seed"
)

func subsAPI(t *testing.T) (*apitest.Env, http.Handler) {
	t.Helper()
	env := apitest.New(t)
	svc := push.NewService(env.Pool, push.NewRepository(), env.Clock.Now)
	return env, env.Router(push.NewHandler("BPublicKey", svc, env.Guard), staff.NewHandler(env.Staff, env.Guard, env.Cookies))
}

func subscription(endpoint string) map[string]any {
	return map[string]any{
		"endpoint":   endpoint,
		"keys":       map[string]string{"p256dh": "BKey-" + endpoint, "auth": "auth-secret"},
		"standalone": true,
	}
}

func subscribe(t *testing.T, h http.Handler, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, h, apitest.Request{Method: http.MethodPost, Path: "/api/v1/push/subscriptions", Token: token, Body: body})
}

type subRow struct {
	ID        string
	SessionID string
	Expired   bool
}

func subByEndpoint(t *testing.T, env *apitest.Env, endpoint string) subRow {
	t.Helper()
	var r subRow
	require.NoError(t, env.Pool.QueryRow(t.Context(),
		`select id, session_id, expired_at is not null from push_subscriptions where endpoint = $1`, endpoint).
		Scan(&r.ID, &r.SessionID, &r.Expired))
	return r
}

func count(t *testing.T, env *apitest.Env, sql string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, env.Pool.QueryRow(t.Context(), sql, args...).Scan(&n))
	return n
}

const endpointA = "https://fcm.googleapis.com/fcm/send/device-a"

// tech.md §17 slice 1 tests: a subscription is idempotent by endpoint.
func TestSubscribeTwiceKeepsOneSubscription(t *testing.T) {
	env, h := subsAPI(t)
	token, session := env.Login(t, "Ерлан", "device-0001")

	require.Equal(t, http.StatusNoContent, subscribe(t, h, token, subscription(endpointA)).Code)
	first := subByEndpoint(t, env, endpointA)
	require.Equal(t, http.StatusNoContent, subscribe(t, h, token, subscription(endpointA)).Code)

	require.Equal(t, first, subByEndpoint(t, env, endpointA))
	require.Equal(t, session, first.SessionID)
	require.False(t, first.Expired)
	require.Equal(t, 1, count(t, env, `select count(*) from push_subscriptions where endpoint = $1`, endpointA))
}

// A new login on the same browser moves the subscription to the new session, and a subscription the
// push service once expired comes back when the device subscribes again.
func TestSubscribeMovesTheEndpointToTheCurrentSessionAndRevivesIt(t *testing.T) {
	env, h := subsAPI(t)
	erlan, _ := env.Login(t, "Ерлан", "device-0001")
	timur, timurSession := env.Login(t, "Тимур", "device-0001")

	require.Equal(t, http.StatusNoContent, subscribe(t, h, erlan, subscription(endpointA)).Code)
	_, err := env.Pool.Exec(t.Context(), `update push_subscriptions set expired_at = now() where endpoint = $1`, endpointA)
	require.NoError(t, err)

	require.Equal(t, http.StatusNoContent, subscribe(t, h, timur, subscription(endpointA)).Code)
	got := subByEndpoint(t, env, endpointA)
	require.Equal(t, timurSession, got.SessionID)
	require.False(t, got.Expired)
}

// tech.md §6: one session holds one live subscription.
func TestANewEndpointRetiresTheSessionsPreviousOne(t *testing.T) {
	env, h := subsAPI(t)
	token, _ := env.Login(t, "Ерлан", "device-0001")
	const endpointB = "https://fcm.googleapis.com/fcm/send/device-a-renewed"

	require.Equal(t, http.StatusNoContent, subscribe(t, h, token, subscription(endpointA)).Code)
	require.Equal(t, http.StatusNoContent, subscribe(t, h, token, subscription(endpointB)).Code)

	require.True(t, subByEndpoint(t, env, endpointA).Expired)
	require.False(t, subByEndpoint(t, env, endpointB).Expired)
}

// tech.md §17 slice 1: a second device with the same name makes a second session and a second
// subscription, not a second master, and pushes then reach both devices.
func TestTwoDevicesOfOneMasterGetTwoSubscriptions(t *testing.T) {
	env, h := subsAPI(t)
	const endpointB = "https://web.push.apple.com/device-b"
	var staffIDs []string
	for i, endpoint := range []string{endpointA, endpointB} {
		rec := apitest.Do(t, h, apitest.Request{Method: http.MethodPost, Path: "/api/v1/join", Body: staff.JoinInput{
			Code: seed.JoinCode, DisplayName: "Дамир", DeviceID: []string{"device-0001", "device-0002"}[i],
		}})
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		token := apitest.Decode[domain.JoinSession](t, rec).AccessToken
		require.Equal(t, http.StatusNoContent, subscribe(t, h, token, subscription(endpoint)).Code)
		claims, err := env.Issuer.Parse(token, env.Clock.Now())
		require.NoError(t, err)
		staffIDs = append(staffIDs, claims.StaffID)
	}
	require.Equal(t, staffIDs[0], staffIDs[1])
	require.Equal(t, 1, count(t, env, `select count(*) from staff where display_name = 'Дамир'`))
	require.Equal(t, 2, count(t, env, `
		select count(*) from push_subscriptions ps join staff_sessions ss on ss.id = ps.session_id
		where ss.staff_id = $1 and ps.expired_at is null`, staffIDs[0]))

	// Routing by shift (tech.md §7 v13, P2) needs Дамир on shift too, same as any master who wants
	// routine task pushes.
	_, err := env.Pool.Exec(t.Context(), `insert into shifts (venue_id, staff_id, started_at) values ($1, $2, $3)`,
		env.Seed.VenueID, staffIDs[0], env.Clock.Now())
	require.NoError(t, err)

	var eventID string
	require.NoError(t, env.Pool.QueryRow(t.Context(),
		`select id from service_events where hookah_id = $1 order by seq limit 1`, env.Seed.Hookahs["7"]).Scan(&eventID))
	queued, err := push.NewRepository().EnqueueForEvent(t.Context(), env.Pool, eventID, env.Seed.VenueID, 1, nil)
	require.NoError(t, err)
	require.Equal(t, 5, queued, "three seeded masters and both devices of the new one, all on shift")
}

func TestSubscribeErrors(t *testing.T) {
	env, h := subsAPI(t)
	token, _ := env.Login(t, "Ерлан", "device-0001")
	blocked, _ := env.Login(t, "Тимур", "device-0002")
	_, err := env.Pool.Exec(t.Context(), `update staff set blocked_at = now() where id = $1`, env.Seed.Staff["Тимур"])
	require.NoError(t, err)

	without := func(key string) map[string]any {
		b := subscription(endpointA)
		delete(b, key)
		return b
	}
	withKeys := func(keys map[string]string) map[string]any {
		b := subscription(endpointA)
		b["keys"] = keys
		return b
	}
	withEndpoint := func(e string) map[string]any { return subscription(e) }

	cases := []struct {
		name       string
		token      string
		body       any
		wantStatus int
		wantCode   string
	}{
		{"a missing endpoint is invalid", token, without("endpoint"), http.StatusUnprocessableEntity, "push_subscription_invalid"},
		{"a plain http endpoint is invalid", token, withEndpoint("http://push.example/x"), http.StatusUnprocessableEntity, "push_subscription_invalid"},
		{"an endpoint that is no URL is invalid", token, withEndpoint("not a url"), http.StatusUnprocessableEntity, "push_subscription_invalid"},
		{"missing keys are invalid", token, without("keys"), http.StatusUnprocessableEntity, "push_subscription_invalid"},
		{"a missing auth key is invalid", token, withKeys(map[string]string{"p256dh": "BKey"}), http.StatusUnprocessableEntity, "push_subscription_invalid"},
		{"a missing p256dh key is invalid", token, withKeys(map[string]string{"auth": "secret"}), http.StatusUnprocessableEntity, "push_subscription_invalid"},
		{"a missing standalone flag is a validation error", token, without("standalone"), http.StatusBadRequest, "validation_failed"},
		{"an unknown field is a validation error", token, map[string]any{"endpoint": endpointA, "keys": map[string]string{"p256dh": "k", "auth": "a"}, "standalone": true, "expirationTime": nil}, http.StatusBadRequest, "validation_failed"},
		{"no token is unauthorized", "", subscription(endpointA), http.StatusUnauthorized, "unauthorized"},
		{"a blocked master is forbidden", blocked, subscription(endpointA), http.StatusForbidden, "forbidden"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			apitest.RequireError(t, subscribe(t, h, tc.token, tc.body), tc.wantStatus, tc.wantCode)
		})
	}
	require.Zero(t, count(t, env, `select count(*) from push_subscriptions where endpoint = $1`, endpointA))
}

func TestUnsubscribeStopsOnlyTheCallersSubscription(t *testing.T) {
	env, h := subsAPI(t)
	erlan, _ := env.Login(t, "Ерлан", "device-0001")
	timur, _ := env.Login(t, "Тимур", "device-0002")
	require.Equal(t, http.StatusNoContent, subscribe(t, h, erlan, subscription(endpointA)).Code)

	unsubscribe := func(token string) int {
		return apitest.Do(t, h, apitest.Request{Method: http.MethodDelete, Path: "/api/v1/push/subscriptions", Token: token,
			Body: map[string]string{"endpoint": endpointA}}).Code
	}
	require.Equal(t, http.StatusNoContent, unsubscribe(timur), "another session's endpoint is a no-op")
	require.False(t, subByEndpoint(t, env, endpointA).Expired)

	require.Equal(t, http.StatusNoContent, unsubscribe(erlan))
	require.True(t, subByEndpoint(t, env, endpointA).Expired)
	require.Equal(t, http.StatusNoContent, unsubscribe(erlan), "a repeat answers the same")
}

func pushState(t *testing.T, h http.Handler, token string) (domain.PushState, *httptest.ResponseRecorder) {
	t.Helper()
	rec := apitest.Do(t, h, apitest.Request{Method: http.MethodGet, Path: "/api/v1/push/subscriptions/current", Token: token})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	return apitest.Decode[domain.PushState](t, rec), rec
}

// sentTo records a delivery of a seeded event to the subscription with this endpoint.
func sentTo(t *testing.T, env *apitest.Env, endpoint string, attempt int, status string, sentAt *time.Time) {
	t.Helper()
	_, err := env.Pool.Exec(t.Context(), `
		insert into push_deliveries (service_event_id, subscription_id, attempt, status, sent_at)
		select (select id from service_events order by due_at limit 1), id, $2, $3, $4
		from push_subscriptions where endpoint = $1`, endpoint, attempt, status, sentAt)
	require.NoError(t, err)
}

// tech.md §8 v7: the profile learns whether this device is subscribed and when the push service last
// took a push for it.
func TestCurrentSubscriptionShowsTheLastSentPushOfThisSession(t *testing.T) {
	const endpointOther = "https://fcm.googleapis.com/fcm/send/device-b"
	env, h := subsAPI(t)
	token, _ := env.Login(t, "Ерлан", "device-0001")
	other, _ := env.Login(t, "Тимур", "device-0002")
	fx := pushFixture(t)

	st, rec := pushState(t, h, token)
	require.Equal(t, domain.PushState{}, st)
	require.JSONEq(t, string(fx["state_empty"]), rec.Body.String())

	require.Equal(t, http.StatusNoContent, subscribe(t, h, token, subscription(endpointA)).Code)
	require.Equal(t, http.StatusNoContent, subscribe(t, h, other, subscription(endpointOther)).Code)
	st, _ = pushState(t, h, token)
	require.Equal(t, domain.PushState{Subscribed: true}, st)

	first := env.Clock.Now().Add(-10 * time.Minute)
	last := env.Clock.Now().Add(-2 * time.Minute)
	later := env.Clock.Now().Add(-time.Minute)
	sentTo(t, env, endpointA, 1, "sent", &first)
	sentTo(t, env, endpointA, 2, "sent", &last)
	sentTo(t, env, endpointA, 3, "failed", nil)
	sentTo(t, env, endpointOther, 1, "sent", &later)

	st, rec = pushState(t, h, token)
	require.True(t, st.Subscribed)
	require.NotNil(t, st.LastSentAt)
	require.True(t, st.LastSentAt.Equal(last), "the latest sent push of this session, not of another device")
	httpxtest.RequireSameShape(t, fx["state"], rec.Body.Bytes())

	// The push service forgot the subscription: the device must subscribe again, the history stays.
	_, err := env.Pool.Exec(t.Context(), `update push_subscriptions set expired_at = now() where endpoint = $1`, endpointA)
	require.NoError(t, err)
	st, _ = pushState(t, h, token)
	require.False(t, st.Subscribed)
	require.True(t, st.LastSentAt.Equal(last))
}

func TestCurrentSubscriptionNeedsASession(t *testing.T) {
	_, h := subsAPI(t)
	rec := apitest.Do(t, h, apitest.Request{Method: http.MethodGet, Path: "/api/v1/push/subscriptions/current"})
	apitest.RequireError(t, rec, http.StatusUnauthorized, "unauthorized")
}
