package hookah_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/realtime"
	"shisha/server/seed"
)

func (f *fixture) claim(t *testing.T, eventID, as string) *httptest.ResponseRecorder {
	t.Helper()
	return f.send(t, f.h, call{method: http.MethodPost, path: "/service-events/" + eventID + "/claim", as: as})
}

func (f *fixture) confirm(t *testing.T, eventID, as string) *httptest.ResponseRecorder {
	t.Helper()
	return f.send(t, f.h, call{method: http.MethodPost, path: "/service-events/" + eventID + "/confirm", as: as})
}

// eventAt is the event of h due at minute m of its life.
func eventAt(t *testing.T, h domain.Hookah, m int) domain.ServiceEvent {
	t.Helper()
	for _, e := range h.Events {
		if e.DueAt.Equal(h.StartedAt.Add(time.Duration(m) * time.Minute)) {
			return e
		}
	}
	t.Fatalf("no event at minute %d", m)
	return domain.ServiceEvent{}
}

// at moves the clock to minute m of h and runs one scheduler tick.
func (f *fixture) at(t *testing.T, h domain.Hookah, d time.Duration) {
	t.Helper()
	f.env.Clock.Advance(h.StartedAt.Add(d).Sub(f.env.Clock.Now()))
	_, err := f.sched.Tick(t.Context(), f.env.Clock.Now())
	require.NoError(t, err)
}

func (f *fixture) reread(t *testing.T, h domain.Hookah) domain.Hookah {
	t.Helper()
	state, err := f.service(&sync.Mutex{}).HallState(t.Context(), f.env.Seed.VenueID, h.HallID, f.env.Clock.Now())
	require.NoError(t, err)
	for _, x := range state.Hookahs {
		if x.ID == h.ID {
			return x
		}
	}
	t.Fatal("hookah missing from the snapshot")
	return domain.Hookah{}
}

func decodeEvent(t *testing.T, rec *httptest.ResponseRecorder) domain.ServiceEvent {
	t.Helper()
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	return apitest.Decode[domain.ServiceEvent](t, rec)
}

// tech.md §17 slice 4: «Беру» sets claimed_by, and the second master gets the name over WS.
func TestClaimNamesTheTakerForEveryMaster(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 15*time.Minute)
	f.bus.take()
	shake := eventAt(t, h, 15)

	rec := f.claim(t, shake.ID, timur)
	got := decodeEvent(t, rec)
	httpxtest.RequireSameShape(t, readFixture(t, "service_event.json")["claimed"], rec.Body.Bytes())
	timurID := f.env.Seed.Staff[timur]
	require.Equal(t, shake.ID, got.ID)
	require.Equal(t, domain.EventDue, got.State, "a claim changes no state")
	require.Equal(t, &timurID, got.ClaimedBy)
	require.Equal(t, timur, *got.ClaimedByName)
	require.True(t, got.ClaimedAt.Equal(f.env.Clock.Now()))
	require.True(t, got.DueAt.Equal(shake.DueAt))

	msgs := f.bus.take()
	require.Len(t, msgs, 1)
	m := msgs[0]
	require.Equal(t, realtime.TypeServiceClaimed, m.eventType)
	require.Equal(t, f.main, m.hallID)
	require.True(t, m.committed)
	httpxtest.RequireSameShape(t, wsFixture(t, realtime.TypeServiceClaimed), m.raw)
	var data realtime.ServiceClaimedData
	require.NoError(t, json.Unmarshal(m.raw, &data))
	require.Equal(t, realtime.ServiceClaimedData{EventID: shake.ID, HookahID: h.ID, ClaimedBy: timurID, ClaimedByName: timur, ClaimedAt: *got.ClaimedAt}, data)

	require.Equal(t, domain.StatusYellow, f.reread(t, h).Status, "claimed_by does not change the color")
}

// tech.md §7 v7: the first taker stays; a second claim, by another master or the same one, answers the
// event as it is and tells nobody.
func TestTheFirstTakerStays(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 5*time.Minute)
	check := eventAt(t, h, 5)
	decodeEvent(t, f.claim(t, check.ID, timur))
	f.bus.take()

	for _, as := range []string{erlan, timur} {
		got := decodeEvent(t, f.claim(t, check.ID, as))
		require.Equal(t, timur, *got.ClaimedByName)
	}
	require.Empty(t, f.bus.take())
	require.Equal(t, 1, f.count(t, `select count(*) from service_events where id = $1 and claimed_by = $2`, check.ID, f.env.Seed.Staff[timur]))
}

// A master may take a task that is only coming up, as the strip shows it a minute ahead.
func TestAPendingEventIsTaken(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.bus.take()
	got := decodeEvent(t, f.claim(t, eventAt(t, h, 5).ID, erlan))
	require.Equal(t, domain.EventPending, got.State)
	require.Equal(t, erlan, *got.ClaimedByName)
	require.Len(t, f.bus.take(), 1)
}

// tech.md §7 v7: a confirmed event answers as it is; missed and cancelled ones are not actionable.
func TestClaimOnASettledEvent(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 15*time.Minute)
	decodeEvent(t, f.confirm(t, eventAt(t, h, 15).ID, erlan))
	f.at(t, h, 15*time.Minute+10*time.Minute)
	f.bus.take()

	got := decodeEvent(t, f.claim(t, eventAt(t, h, 15).ID, timur))
	require.Equal(t, domain.EventConfirmed, got.State)
	require.Nil(t, got.ClaimedBy, "a done task takes no taker")
	apitest.RequireError(t, f.claim(t, eventAt(t, h, 5).ID, timur), http.StatusConflict, httpx.CodeEventNotActionable)
	require.Empty(t, f.bus.take())

	rec := f.finish(t, h.ID, map[string]string{"reason": "guest_left"})
	require.Equal(t, http.StatusOK, rec.Code)
	f.bus.take()
	apitest.RequireError(t, f.claim(t, eventAt(t, h, 30).ID, timur), http.StatusConflict, httpx.CodeHookahFinished)
	require.Empty(t, f.bus.take())
}

// tech.md §17 slice 4: confirming clears the task for the second master and never moves the next
// deadline; the hookah keeps its lifetime (moved here from slice 3, tech.md §17 v6).
func TestConfirmClearsTheTaskAndMovesNoDeadline(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 15*time.Minute+30*time.Second)
	shake := eventAt(t, h, 15)
	decodeEvent(t, f.claim(t, shake.ID, erlan))
	f.bus.take()

	rec := f.confirm(t, shake.ID, timur)
	got := decodeEvent(t, rec)
	httpxtest.RequireSameShape(t, readFixture(t, "service_event.json")["confirmed"], rec.Body.Bytes())
	timurID := f.env.Seed.Staff[timur]
	require.Equal(t, domain.EventConfirmed, got.State)
	require.Equal(t, &timurID, got.ConfirmedBy)
	require.Equal(t, timur, *got.ConfirmedByName)
	require.True(t, got.ConfirmedAt.Equal(f.env.Clock.Now()))
	require.False(t, got.ConfirmedEarly)
	require.Equal(t, erlan, *got.ClaimedByName, "any master confirms, the taker stays")

	msgs := f.bus.take()
	require.Len(t, msgs, 1)
	m := msgs[0]
	require.Equal(t, realtime.TypeServiceConfirmed, m.eventType)
	require.Equal(t, f.main, m.hallID)
	require.True(t, m.committed)
	httpxtest.RequireSameShape(t, wsFixture(t, realtime.TypeServiceConfirmed), m.raw)
	var data realtime.ServiceConfirmedData
	require.NoError(t, json.Unmarshal(m.raw, &data))
	require.Equal(t, realtime.ServiceConfirmedData{
		EventID: shake.ID, HookahID: h.ID, ConfirmedBy: timurID, ConfirmedByName: timur,
		ConfirmedAt: *got.ConfirmedAt, ConfirmedEarly: false, Status: domain.StatusGreen,
	}, data)

	after := f.reread(t, h)
	require.Equal(t, domain.StatusGreen, after.Status, "the task is gone for everyone")
	require.Equal(t, dueTimes(h), dueTimes(after), "confirming moves no deadline")
	require.True(t, after.StartedAt.Equal(h.StartedAt))
	require.True(t, after.ExpiresAt.Equal(h.ExpiresAt))

	// The next task comes at its own minute, not 30 minutes after the confirmation.
	f.at(t, h, 30*time.Minute-time.Second)
	require.Empty(t, about(f.bus.take(), h.ID))
	f.at(t, h, 30*time.Minute)
	fired := about(f.bus.take(), h.ID)
	require.Len(t, fired, 1)
	require.Equal(t, realtime.TypeServiceDue, fired[0].eventType)
}

// tech.md §7 v7: a pending event confirms early only when it is the nearest of its kind; the expire
// event never confirms.
func TestEarlyConfirmation(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 6*time.Minute)
	decodeEvent(t, f.confirm(t, eventAt(t, h, 5).ID, erlan))
	f.env.Clock.Advance(7 * time.Minute)
	f.bus.take()

	apitest.RequireError(t, f.confirm(t, eventAt(t, h, 45).ID, erlan), http.StatusConflict, httpx.CodeEventNotActionable)
	apitest.RequireError(t, f.confirm(t, eventAt(t, h, 80).ID, erlan), http.StatusConflict, httpx.CodeEventNotActionable)
	require.Empty(t, f.bus.take())

	rec := f.confirm(t, eventAt(t, h, 15).ID, erlan)
	got := decodeEvent(t, rec)
	require.Equal(t, domain.EventConfirmed, got.State)
	require.True(t, got.ConfirmedEarly)
	msgs := f.bus.take()
	require.Len(t, msgs, 1)
	var data realtime.ServiceConfirmedData
	require.NoError(t, json.Unmarshal(msgs[0].raw, &data))
	require.True(t, data.ConfirmedEarly)

	bowl := decodeEvent(t, f.confirm(t, eventAt(t, h, 60).ID, erlan))
	httpxtest.RequireSameShape(t, readFixture(t, "service_event.json")["confirmed_early"], []byte(mustJSON(t, bowl)))
	require.True(t, bowl.ConfirmedEarly)

	// The shake at 45 is the nearest pending shake now.
	require.True(t, decodeEvent(t, f.confirm(t, eventAt(t, h, 45).ID, erlan)).ConfirmedEarly)

	// An early confirmed event never fires: its minute passes without a task.
	f.bus.take()
	f.at(t, h, 15*time.Minute)
	require.Empty(t, about(f.bus.take(), h.ID))
	require.Equal(t, dueTimes(h), dueTimes(f.reread(t, h)))
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	require.NoError(t, err)
	return string(b)
}

// tech.md §7 v7: the second confirmation of one event, a retry or the loser of a race, answers the same
// event and tells nobody.
func TestARepeatedConfirmationAnswersTheSame(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 5*time.Minute)
	f.bus.take()
	check := eventAt(t, h, 5)

	first := decodeEvent(t, f.confirm(t, check.ID, erlan))
	f.env.Clock.Advance(3 * time.Second)
	second := decodeEvent(t, f.confirm(t, check.ID, timur))
	require.Equal(t, first, second)
	require.Equal(t, erlan, *second.ConfirmedByName)
	require.Len(t, f.bus.take(), 1, "one confirmation, one event")
}

// tech.md §17 slice 4: two masters confirm at once from two processes; both see success and the
// database holds one confirmed_by.
func TestParallelConfirmationsBothSucceedWithOneConfirmer(t *testing.T) {
	for round := range 3 {
		f := setup(t)
		h := f.started(t, f.object(seed.MainHall, "15"), newKey(round))
		f.at(t, h, 5*time.Minute)
		f.bus.take()
		check := eventAt(t, h, 5)

		handlers := map[string]http.Handler{erlan: f.h, timur: f.process()}
		recs := map[string]*httptest.ResponseRecorder{}
		var mu sync.Mutex
		var wg sync.WaitGroup
		for as, handler := range handlers {
			wg.Add(1)
			go func() {
				defer wg.Done()
				rec := f.send(t, handler, call{method: http.MethodPost, path: "/service-events/" + check.ID + "/confirm", as: as})
				mu.Lock()
				recs[as] = rec
				mu.Unlock()
			}()
		}
		wg.Wait()
		a, b := decodeEvent(t, recs[erlan]), decodeEvent(t, recs[timur])
		require.Equal(t, a, b, "both see the same confirmed event")
		require.Equal(t, domain.EventConfirmed, a.State)
		require.Equal(t, 1, f.count(t, `select count(*) from service_events where id = $1 and confirmed_by is not null`, check.ID))
		require.Len(t, f.bus.take(), 1)
	}
}

// tech.md §7 v7: the expire event of an expired hookah may be taken, never confirmed: the answer is a
// finish or a replacement.
func TestTheExpireTaskIsTakenButNotConfirmed(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 80*time.Minute)
	f.bus.take()
	expire := eventAt(t, h, 80)

	apitest.RequireError(t, f.confirm(t, expire.ID, erlan), http.StatusConflict, httpx.CodeEventNotActionable)
	got := decodeEvent(t, f.claim(t, expire.ID, erlan))
	require.Equal(t, erlan, *got.ClaimedByName)
	require.Equal(t, domain.StatusRed, f.reread(t, h).Status)
}

func TestConfirmOnAMissedOrCancelledEvent(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 15*time.Minute)
	f.bus.take()
	apitest.RequireError(t, f.confirm(t, eventAt(t, h, 5).ID, erlan), http.StatusConflict, httpx.CodeEventNotActionable)

	require.Equal(t, http.StatusOK, f.finish(t, h.ID, map[string]string{"reason": "guest_left"}).Code)
	f.bus.take()
	apitest.RequireError(t, f.confirm(t, eventAt(t, h, 15).ID, erlan), http.StatusConflict, httpx.CodeHookahFinished)
	apitest.RequireError(t, f.confirm(t, eventAt(t, h, 30).ID, erlan), http.StatusConflict, httpx.CodeHookahFinished)
	require.Empty(t, f.bus.take())
}

func TestEventsOutsideTheVenueAreNotFound(t *testing.T) {
	f := setup(t)
	_, foreignHookah := insertForeignVenue(t, f.env.Pool)
	var foreignEvent string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `
		insert into service_events (hookah_id, seq, kind, title, due_at, state)
		values ($1, 1, 'check', 'Проверьте', now(), 'due') returning id`, foreignHookah).Scan(&foreignEvent))

	for _, id := range []string{foreignEvent, "00000000-0000-4000-8000-000000000000", "bad"} {
		apitest.RequireError(t, f.claim(t, id, erlan), http.StatusNotFound, httpx.CodeNotFound)
		apitest.RequireError(t, f.confirm(t, id, erlan), http.StatusNotFound, httpx.CodeNotFound)
	}
	require.Empty(t, f.bus.take())
}

func TestTaskRoutesNeedASession(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	for _, action := range []string{"claim", "confirm"} {
		rec := f.send(t, f.h, call{method: http.MethodPost, path: "/service-events/" + eventAt(t, h, 5).ID + "/" + action})
		apitest.RequireError(t, rec, http.StatusUnauthorized, httpx.CodeUnauthorized)
	}
}

// Every role serves tasks: the owner confirms like a master does.
func TestTheOwnerConfirmsToo(t *testing.T) {
	f := setup(t)
	f.login(t, seed.Owner)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 5*time.Minute)
	got := decodeEvent(t, f.confirm(t, eventAt(t, h, 5).ID, seed.Owner))
	require.Equal(t, seed.Owner, *got.ConfirmedByName)
}

// tech.md §17 slice 4: an unconfirmed task pushes again after push_repeat_sec; once a master confirms it,
// neither he nor anybody else gets another round.
func TestTheMasterWhoConfirmedGetsNoRepeats(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.at(t, h, 5*time.Minute)
	check := eventAt(t, h, 5)
	rounds := func() int {
		return f.count(t, `select count(distinct attempt) from push_deliveries where service_event_id = $1`, check.ID)
	}
	require.Equal(t, 1, rounds())
	f.at(t, h, 7*time.Minute)
	require.Equal(t, 2, rounds(), "the first repeat after push_repeat_sec")

	decodeEvent(t, f.confirm(t, check.ID, timur))
	f.at(t, h, 9*time.Minute)
	f.at(t, h, 11*time.Minute)
	require.Equal(t, 2, rounds(), "no round after the confirmation")
}
