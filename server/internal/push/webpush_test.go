package push_test

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/push"
)

// browserKeys makes the keys a browser would put into PushSubscription.toJSON().
func browserKeys(t *testing.T) push.Subscription {
	t.Helper()
	priv, err := ecdh.P256().GenerateKey(rand.Reader)
	require.NoError(t, err)
	auth := make([]byte, 16)
	_, err = rand.Read(auth)
	require.NoError(t, err)
	return push.Subscription{
		P256dh: base64.RawURLEncoding.EncodeToString(priv.PublicKey().Bytes()),
		Auth:   base64.RawURLEncoding.EncodeToString(auth),
	}
}

// A local push service stands in for FCM or Apple; the real one is reached only from the test VPS.
func TestWebPushSenderTalksVAPIDToThePushService(t *testing.T) {
	vapidPrivate, vapidPublic, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)

	for _, status := range []int{http.StatusCreated, http.StatusGone, http.StatusTooManyRequests} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			var got *http.Request
			var body []byte
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				got = r
				b, err := io.ReadAll(r.Body)
				require.NoError(t, err)
				body = b
				w.WriteHeader(status)
			}))
			t.Cleanup(srv.Close)

			sub := browserKeys(t)
			sub.Endpoint = srv.URL + "/push/abc"
			sender := push.NewWebPushSender(vapidPublic, vapidPrivate, "mailto:admin@example.kz", slog.New(slog.DiscardHandler)).WithClient(srv.Client())
			res, err := sender.Send(t.Context(), sub, push.PayloadFor(delivery()))
			require.NoError(t, err)
			require.Equal(t, status, res.HTTPStatus)

			require.Equal(t, http.MethodPost, got.Method)
			require.True(t, strings.HasPrefix(got.Header.Get("Authorization"), "vapid t="), "VAPID authorization header")
			require.Equal(t, "aes128gcm", got.Header.Get("Content-Encoding"), "payload is encrypted, not plain JSON")
			require.Equal(t, "high", got.Header.Get("Urgency"))
			require.Equal(t, "300", got.Header.Get("TTL"))
			require.NotContains(t, string(body), "Стряхните угли")
		})
	}
}

// vapidSubject reads the sub claim of the VAPID JWT in "vapid t=<jwt>, k=<key>".
func vapidSubject(t *testing.T, header string) string {
	t.Helper()
	token := strings.TrimPrefix(strings.SplitN(header, ",", 2)[0], "vapid t=")
	parts := strings.Split(token, ".")
	require.Len(t, parts, 3)
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	require.NoError(t, err)
	var claims struct {
		Sub string `json:"sub"`
	}
	require.NoError(t, json.Unmarshal(raw, &claims))
	return claims.Sub
}

// tech.md §14 v7: webpush-go prefixes mailto: to any subject that does not start with https:, so the
// sender hands it the address alone; Apple rejects the doubled mailto:mailto:.
func TestWebPushSenderSendsTheVAPIDSubjectOnce(t *testing.T) {
	vapidPrivate, vapidPublic, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	for subject, want := range map[string]string{
		"mailto:admin@example.kz":          "mailto:admin@example.kz",
		"https://shisha-timer.duckdns.org": "https://shisha-timer.duckdns.org",
	} {
		t.Run(subject, func(t *testing.T) {
			var auth string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				auth = r.Header.Get("Authorization")
				w.WriteHeader(http.StatusCreated)
			}))
			t.Cleanup(srv.Close)
			sub := browserKeys(t)
			sub.Endpoint = srv.URL + "/push/abc"
			sender := push.NewWebPushSender(vapidPublic, vapidPrivate, subject, slog.New(slog.DiscardHandler)).WithClient(srv.Client())
			_, err := sender.Send(t.Context(), sub, push.PayloadFor(delivery()))
			require.NoError(t, err)
			require.Equal(t, want, vapidSubject(t, auth))
		})
	}
}
