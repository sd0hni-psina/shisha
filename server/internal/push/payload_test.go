package push_test

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/push"
)

// The payload example of tech.md §10, copied by hand.
const specPayload = `{
  "title": "Стол 15",
  "body": "Стряхните угли",
  "tag": "event-7d1f2c3e-4b5a-4c6d-8e7f-901a2b3c4d5e",
  "renotify": true,
  "data": {
    "event_id": "7d1f2c3e-4b5a-4c6d-8e7f-901a2b3c4d5e", "hookah_id": "3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d",
    "object_id": "0f4b9c2d-1e3a-4b5c-8d6e-7f8091a2b3c4", "hall_id": "2e6a8d14-7b3f-4a9c-8d51-6f0e2b7c9a13",
    "kind": "shake", "due_at": "2026-09-23T18:15:00Z", "deep_link": "/hall/2e6a8d14-7b3f-4a9c-8d51-6f0e2b7c9a13/object/0f4b9c2d-1e3a-4b5c-8d6e-7f8091a2b3c4"
  },
  "actions": [ { "action": "claim", "title": "Беру" }, { "action": "confirm", "title": "Выполнено" } ]
}`

func delivery() push.Delivery {
	return push.Delivery{
		EventID:     "7d1f2c3e-4b5a-4c6d-8e7f-901a2b3c4d5e",
		EventKind:   domain.KindShake,
		EventTitle:  "Стряхните угли",
		DueAt:       time.Date(2026, 9, 23, 18, 15, 0, 0, time.UTC),
		HookahID:    "3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d",
		HallID:      "2e6a8d14-7b3f-4a9c-8d51-6f0e2b7c9a13",
		ObjectID:    "0f4b9c2d-1e3a-4b5c-8d6e-7f8091a2b3c4",
		ObjectLabel: "15",
		ObjectKind:  domain.ObjectTable,
	}
}

// Contract test of the push payload: what the worker builds equals the tech.md §10 example.
func TestPayloadForMatchesTheSpecExample(t *testing.T) {
	got, err := json.Marshal(push.PayloadFor(delivery()))
	require.NoError(t, err)
	require.JSONEq(t, specPayload, string(got))
	httpxtest.RequireSameShape(t, []byte(specPayload), got)
}

func pushFixture(t *testing.T) map[string]json.RawMessage {
	t.Helper()
	raw, err := os.ReadFile("../../../contracts/fixtures/push.json")
	require.NoError(t, err)
	var fx map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &fx))
	return fx
}

// The shared fixture the service worker tests read holds the same payload the worker builds.
func TestPayloadForMatchesTheSharedFixture(t *testing.T) {
	got, err := json.Marshal(push.PayloadFor(delivery()))
	require.NoError(t, err)
	require.JSONEq(t, string(pushFixture(t)["payload"]), string(got))
}

// tech.md §10 v7: the expire event is taken, never confirmed, so its push offers only «Беру».
func TestTheExpirePushOffersOnlyClaim(t *testing.T) {
	d := push.Delivery{
		EventID:     "1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e",
		EventKind:   domain.KindExpire,
		EventTitle:  "Кальян отработал ресурс",
		DueAt:       time.Date(2026, 9, 23, 20, 0, 0, 0, time.UTC),
		HookahID:    "4b3c2d1e-0f9a-4b8c-9d7e-6f5a4b3c2d1e",
		HallID:      "2e6a8d14-7b3f-4a9c-8d51-6f0e2b7c9a13",
		ObjectID:    "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f",
		ObjectLabel: "Б1",
		ObjectKind:  domain.ObjectBarSeat,
	}
	got, err := json.Marshal(push.PayloadFor(d))
	require.NoError(t, err)
	require.JSONEq(t, string(pushFixture(t)["payload_expire"]), string(got))
	require.NoError(t, push.PayloadFor(d).Validate())
}

func TestBarSeatTitleNamesTheBar(t *testing.T) {
	d := delivery()
	d.ObjectKind, d.ObjectLabel = domain.ObjectBarSeat, "Б1"
	require.Equal(t, "Барное место Б1", push.PayloadFor(d).Title)
}

func TestValidateRefusesPayloadsOutsideTheSpec(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(p *push.Payload)
	}{
		{"an empty title", func(p *push.Payload) { p.Title = " " }},
		{"a tag that is not event-<event_id>", func(p *push.Payload) { p.Tag = "event-other" }},
		{"renotify off, which stacks repeats", func(p *push.Payload) { p.Renotify = false }},
		{"an event id that is not a uuid", func(p *push.Payload) { p.Data.EventID = "42"; p.Tag = "event-42" }},
		{"an unknown kind", func(p *push.Payload) { p.Data.Kind = "dance" }},
		{"a deep link to another site", func(p *push.Payload) { p.Data.DeepLink = "//evil.example" }},
		{"an absolute deep link", func(p *push.Payload) { p.Data.DeepLink = "https://evil.example/" }},
		{"no due time", func(p *push.Payload) { p.Data.DueAt = time.Time{} }},
	}
	require.NoError(t, push.PayloadFor(delivery()).Validate())
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := push.PayloadFor(delivery())
			tc.mutate(&p)
			require.ErrorIs(t, p.Validate(), push.ErrInvalidPayload)
		})
	}
}
