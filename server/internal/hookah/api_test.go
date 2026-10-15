package hookah_test

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/hookah"
	"shisha/server/internal/httpx"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/layout"
	"shisha/server/internal/push"
	"shisha/server/internal/realtime"
	"shisha/server/internal/scheduler"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

type message struct {
	venueID, hallID, eventType string
	raw                        []byte
	// committed tells whether another connection saw the hookah row of the event at publish time.
	committed bool
}

// bus records what the services publish. It reads the database from its own connection on every
// publish, which proves the message follows the commit.
type bus struct {
	mu   sync.Mutex
	pool *pgxpool.Pool
	t    *testing.T
	msgs []message
}

func (b *bus) Publish(venueID, hallID, eventType string, data any) {
	raw, err := json.Marshal(data)
	require.NoError(b.t, err)
	var ref struct {
		HookahID string `json:"hookah_id"`
		Hookah   struct {
			ID string `json:"id"`
		} `json:"hookah"`
	}
	require.NoError(b.t, json.Unmarshal(raw, &ref))
	id := ref.HookahID
	if id == "" {
		id = ref.Hookah.ID
	}
	var n int
	require.NoError(b.t, b.pool.QueryRow(context.Background(), `select count(*) from hookahs where id = $1`, id).Scan(&n))
	b.mu.Lock()
	defer b.mu.Unlock()
	b.msgs = append(b.msgs, message{venueID: venueID, hallID: hallID, eventType: eventType, raw: raw, committed: n == 1})
}

func (b *bus) take() []message {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := b.msgs
	b.msgs = nil
	return out
}

// presence plays the hub for GET /halls/{id}/state.
type presence map[string][]domain.StaffOnline

func (p presence) StaffOnline(hallID string) []domain.StaffOnline { return p[hallID] }

type fixture struct {
	env      *apitest.Env
	bus      *bus
	presence presence
	h        http.Handler
	sched    *scheduler.Scheduler
	writes   *sync.Mutex
	// claims of the logged-in members by name; every call gets a fresh token, since the tests move the
	// clock past the 30 minute access TTL.
	claims map[string]auth.Claims
	main   string
	vip    string
}

const (
	erlan = "Ерлан"
	timur = "Тимур"
)

func (f *fixture) login(t *testing.T, name string) {
	t.Helper()
	_, session := f.env.Login(t, name, "device-"+name)
	f.claims[name] = auth.Claims{StaffID: f.env.Seed.Staff[name], VenueID: f.env.Seed.VenueID, Role: domain.RoleMaster, SessionID: session}
}

func (f *fixture) service(writes *sync.Mutex) *hookah.Service {
	return hookah.NewService(hookah.Config{
		Pool: f.env.Pool, Hookahs: hookah.NewRepository(), Layout: layout.NewRepository(), Venues: venue.NewRepository(),
		Bus: f.bus, Presence: f.presence, Clock: f.env.Clock.Now, Writes: writes,
	})
}

// process is another API process on the same database: its own service and its own write lock, so
// only the database settles a race between the two.
func (f *fixture) process() http.Handler {
	return f.env.Router(hookah.NewHandler(f.service(&sync.Mutex{}), f.env.Guard))
}

func setup(t *testing.T) *fixture {
	t.Helper()
	env := apitest.New(t)
	f := &fixture{env: env, bus: &bus{pool: env.Pool, t: t}, presence: presence{}, writes: &sync.Mutex{}, claims: map[string]auth.Claims{}}
	f.h = env.Router(hookah.NewHandler(f.service(f.writes), env.Guard))
	f.sched = scheduler.New(scheduler.Config{
		Pool: env.Pool, Hookahs: hookah.NewRepository(), Push: push.NewRepository(), Bus: f.bus,
		Clock: env.Clock.Now, Tick: time.Second, Logger: slog.New(slog.DiscardHandler), Writes: f.writes,
	})
	f.login(t, erlan)
	f.login(t, timur)
	f.main, f.vip = env.Seed.Halls[seed.MainHall], env.Seed.Halls[seed.VIPHall]
	return f
}

func (f *fixture) object(hall, label string) string { return f.env.Seed.Objects[hall][label] }

// call is one request; as names the member it comes from, empty for an anonymous one.
type call struct {
	method, path, as, key string
	body                  any
}

func (f *fixture) send(t *testing.T, h http.Handler, c call) *httptest.ResponseRecorder {
	t.Helper()
	var body strings.Builder
	if c.body != nil {
		require.NoError(t, json.NewEncoder(&body).Encode(c.body))
	}
	req := httptest.NewRequestWithContext(t.Context(), c.method, "/api/v1"+c.path, strings.NewReader(body.String()))
	if c.as != "" {
		token, err := f.env.Issuer.Issue(f.claims[c.as], f.env.Clock.Now())
		require.NoError(t, err)
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if c.key != "" {
		req.Header.Set(hookah.IdempotencyHeader, c.key)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func newKey(i int) string { return fmt.Sprintf("2f1c7a9e-3b4d-4e5f-8a6b-%012d", i) }

func (f *fixture) start(t *testing.T, objectID, key string) *httptest.ResponseRecorder {
	t.Helper()
	return f.send(t, f.h, call{method: http.MethodPost, path: "/objects/" + objectID + "/hookah", as: erlan, key: key})
}

func (f *fixture) started(t *testing.T, objectID, key string) domain.Hookah {
	t.Helper()
	rec := f.start(t, objectID, key)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	return apitest.Decode[domain.Hookah](t, rec)
}

func (f *fixture) transfer(t *testing.T, hookahID string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return f.send(t, f.h, call{method: http.MethodPost, path: "/hookahs/" + hookahID + "/transfer", as: timur, body: body})
}

func (f *fixture) finish(t *testing.T, hookahID string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return f.send(t, f.h, call{method: http.MethodPost, path: "/hookahs/" + hookahID + "/finish", as: timur, body: body})
}

func (f *fixture) count(t *testing.T, sql string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), sql, args...).Scan(&n))
	return n
}

func (f *fixture) liveOn(t *testing.T, objectID string) int {
	t.Helper()
	return f.count(t, `select count(*) from hookahs where table_id = $1 and state in ('active', 'expired')`, objectID)
}

// addTable puts a free table into a hall, like the editor would.
func (f *fixture) addTable(t *testing.T, hallID, label string) string {
	t.Helper()
	var id string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `
		insert into tables (hall_id, kind, label, shape, x, y, w, h) values ($1, 'table', $2, 'rect', 120, 80, 8, 6) returning id`,
		hallID, label).Scan(&id))
	return id
}

func requireFields(t *testing.T, rec *httptest.ResponseRecorder, want map[string]string) {
	t.Helper()
	body := apitest.RequireError(t, rec, http.StatusBadRequest, httpx.CodeValidationFailed)
	raw, err := json.Marshal(body.Error.Details["fields"])
	require.NoError(t, err)
	got := map[string]string{}
	require.NoError(t, json.Unmarshal(raw, &got))
	require.Equal(t, want, got)
}

func readFixture(t *testing.T, name string) map[string]json.RawMessage {
	t.Helper()
	raw, err := os.ReadFile("../../../contracts/fixtures/" + name)
	require.NoError(t, err)
	var fx map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &fx))
	return fx
}

func wsFixture(t *testing.T, eventType string) []byte {
	t.Helper()
	var fx struct {
		Envelopes []struct {
			Envelope struct {
				Type string          `json:"type"`
				Data json.RawMessage `json:"data"`
			} `json:"envelope"`
		} `json:"envelopes"`
	}
	raw, err := os.ReadFile("../../../contracts/fixtures/ws_events.json")
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(raw, &fx))
	for _, e := range fx.Envelopes {
		if e.Envelope.Type == eventType {
			return e.Envelope.Data
		}
	}
	t.Fatalf("ws_events.json has no %s", eventType)
	return nil
}

// about keeps the messages of one hookah: the seeded hookahs tick on the same clock.
func about(msgs []message, hookahID string) []message {
	var out []message
	for _, m := range msgs {
		if strings.Contains(string(m.raw), hookahID) {
			out = append(out, m)
		}
	}
	return out
}

func dueTimes(h domain.Hookah) []time.Time {
	out := make([]time.Time, len(h.Events))
	for i, e := range h.Events {
		out[i] = e.DueAt
	}
	return out
}

// tech.md §17 slice 3: a tap starts the hookah, its counter starts from zero and every event of the plan
// is in the database at once. The room hears about it after the commit.
func TestStartPutsTheWholePlanInTheDatabase(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	f.env.Clock.Advance(1500 * time.Microsecond)

	rec := f.start(t, table15, newKey(1))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	h := apitest.Decode[domain.Hookah](t, rec)
	httpxtest.RequireSameShape(t, readFixture(t, "hookah.json")["started"], rec.Body.Bytes())

	now := f.env.Clock.Now()
	require.Equal(t, table15, h.ObjectID)
	require.Equal(t, f.main, h.HallID)
	require.Equal(t, domain.HookahActive, h.State)
	require.True(t, h.StartedAt.Equal(now), "the counter starts from zero")
	require.True(t, h.ExpiresAt.Equal(now.Add(80*time.Minute)))
	require.Equal(t, "Ерлан", h.StartedByName)
	require.Equal(t, domain.StatusGreen, h.Status)
	require.Equal(t, 60, h.WarnBeforeSec)
	require.Equal(t, 120, h.GraceSec)
	require.Len(t, h.Events, 7)
	for _, e := range h.Events {
		require.Equal(t, domain.EventPending, e.State)
	}
	require.Equal(t, 7, f.count(t, `select count(*) from service_events where hookah_id = $1 and state = 'pending'`, h.ID))
	var snapshot domain.Plan
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select plan_snapshot from hookahs where id = $1`, h.ID).Scan(&snapshot))
	require.Equal(t, domain.DefaultPlan(), snapshot)

	msgs := f.bus.take()
	require.Len(t, msgs, 1)
	m := msgs[0]
	require.Equal(t, realtime.TypeHookahStarted, m.eventType)
	require.Equal(t, f.env.Seed.VenueID, m.venueID)
	require.Equal(t, f.main, m.hallID)
	require.True(t, m.committed, "published after the commit")
	httpxtest.RequireSameShape(t, wsFixture(t, realtime.TypeHookahStarted), m.raw)
	var data realtime.HookahStartedData
	require.NoError(t, json.Unmarshal(m.raw, &data))
	require.Empty(t, data.Hookah.Events, "tech.md §9 v6: the list travels in events")
	require.Len(t, data.Events, 7)
	require.Equal(t, domain.StatusGreen, data.Status)
}

// tech.md §17 slice 3: a retry with the same Idempotency-Key gives the same hookah, never a second one.
func TestRetryWithTheSameKeyGivesTheSameHookah(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	first := f.started(t, table15, newKey(1))
	f.bus.take()

	f.env.Clock.Advance(3 * time.Second)
	for _, key := range []string{newKey(1), strings.ToUpper(newKey(1))} {
		rec := f.start(t, table15, key)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, first, apitest.Decode[domain.Hookah](t, rec))
	}
	require.Equal(t, 1, f.count(t, `select count(*) from hookahs where table_id = $1`, table15))
	require.Equal(t, 7, f.count(t, `select count(*) from service_events where hookah_id = $1`, first.ID))
	require.Empty(t, f.bus.take(), "a retry publishes nothing")

	// The key answers its hookah as it is now, wherever it moved and whatever path the retry names.
	table16 := f.object(seed.MainHall, "16")
	require.Equal(t, http.StatusOK, f.transfer(t, first.ID, map[string]string{"to_object_id": table16}).Code)
	rec := f.start(t, table15, newKey(1))
	require.Equal(t, http.StatusOK, rec.Code)
	require.Equal(t, table16, apitest.Decode[domain.Hookah](t, rec).ObjectID)
	require.Equal(t, 0, f.liveOn(t, table15))
}

// tech.md §17 slice 3: a second start on a busy object answers table_occupied and adds nothing.
func TestStartOnABusyObjectIsTableOccupied(t *testing.T) {
	f := setup(t)
	table7 := f.object(seed.MainHall, "7")
	body := apitest.RequireError(t, f.start(t, table7, newKey(1)), http.StatusConflict, httpx.CodeTableOccupied)
	require.Equal(t, map[string]any{"table_id": table7}, body.Error.Details)
	require.Equal(t, 1, f.liveOn(t, table7))
	require.Empty(t, f.bus.take())

	// The refused key stays unused: once the object is free, it starts a hookah.
	require.Equal(t, http.StatusOK, f.finish(t, f.env.Seed.Hookahs["7"], map[string]string{"reason": "guest_left"}).Code)
	f.started(t, table7, newKey(1))
}

// tech.md §17 slice 3: a partition never takes a hookah.
func TestStartOnAPartitionIsRefused(t *testing.T) {
	f := setup(t)
	wall := f.object(seed.MainHall, "wall-0")
	apitest.RequireError(t, f.start(t, wall, newKey(1)), http.StatusConflict, httpx.CodePartitionNotServiceable)
	require.Equal(t, 0, f.count(t, `select count(*) from hookahs where table_id = $1`, wall))
	require.Empty(t, f.bus.take())
}

// tech.md §17 slice 3: a bar seat has its own hookah, timer and status, like a table.
func TestABarSeatBehavesLikeATable(t *testing.T) {
	f := setup(t)
	bar2 := f.started(t, f.object(seed.MainHall, "Б2"), newKey(1))
	require.Equal(t, domain.StatusGreen, bar2.Status)
	require.Len(t, bar2.Events, 7)
	apitest.RequireError(t, f.start(t, f.object(seed.MainHall, "Б1"), newKey(2)), http.StatusConflict, httpx.CodeTableOccupied)
}

func TestStartNeedsAnIdempotencyKey(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	requireFields(t, f.start(t, table15, ""), map[string]string{domain.FieldIdempotencyKey: domain.ReasonRequired})
	requireFields(t, f.start(t, table15, "retry-1"), map[string]string{domain.FieldIdempotencyKey: domain.ReasonFormat})
	require.Equal(t, 0, f.liveOn(t, table15))
}

// tech.md §7 v13, P8: "2 мин назад" backdates started_at, expires_at and every due_at together, and
// stores the offset for the future report instead of just hiding it in started_at.
func TestStartBackdatesWithOffset(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	now := f.env.Clock.Now()

	rec := f.send(t, f.h, call{method: http.MethodPost, path: "/objects/" + table15 + "/hookah", as: erlan, key: newKey(1),
		body: map[string]any{"started_offset_sec": 360}})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	h := apitest.Decode[domain.Hookah](t, rec)

	require.Equal(t, 360, h.StartedOffsetSec)
	require.True(t, h.StartedAt.Equal(now.Add(-6*time.Minute)), "started_at backdated by the offset")
	require.True(t, h.ExpiresAt.Equal(now.Add(-6*time.Minute).Add(80*time.Minute)))
	require.True(t, h.Events[0].DueAt.Before(now), "the 5-minute check is already a minute due after a 6-minute backdate")

	var stored int
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select started_offset_sec from hookahs where id = $1`, h.ID).Scan(&stored))
	require.Equal(t, 360, stored)
}

// A fresh client with no opinion on the offset, or one not yet updated to send a body at all, still
// starts "Сейчас": tech.md §7 v13 keeps that path idempotent with every slice before this one.
func TestStartWithNoBodyOrAnEmptyOneStartsNow(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	now := f.env.Clock.Now()

	rec := f.send(t, f.h, call{method: http.MethodPost, path: "/objects/" + table15 + "/hookah", as: erlan, key: newKey(1),
		body: map[string]any{}})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	h := apitest.Decode[domain.Hookah](t, rec)
	require.Equal(t, 0, h.StartedOffsetSec)
	require.True(t, h.StartedAt.Equal(now))
}

// tech.md §7 v13: the offset is rejected past the ten minute ceiling, same validation_failed shape as
// every other range check.
func TestStartRefusesAnOffsetPastTheCeiling(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")

	rec := f.send(t, f.h, call{method: http.MethodPost, path: "/objects/" + table15 + "/hookah", as: erlan, key: newKey(1),
		body: map[string]any{"started_offset_sec": 601}})
	requireFields(t, rec, map[string]string{domain.FieldStartedOffsetSec: domain.ReasonRange})
	require.Equal(t, 0, f.liveOn(t, table15))
}

// insertForeignVenue makes a second venue with one table and one live hookah, outside the test's venue.
func insertForeignVenue(t *testing.T, pool *pgxpool.Pool) (tableID, hookahID string) {
	t.Helper()
	ctx := t.Context()
	var account, venueID, hallID, staffID string
	require.NoError(t, pool.QueryRow(ctx, `insert into accounts (email, password_hash, display_name) values ('x@x.kz', 'x', 'X') returning id`).Scan(&account))
	require.NoError(t, pool.QueryRow(ctx, `insert into venues (owner_id, name, join_code, service_plan) values ($1, 'Другая', '0001', '{}') returning id`, account).Scan(&venueID))
	require.NoError(t, pool.QueryRow(ctx, `insert into halls (venue_id, name) values ($1, 'Зал') returning id`, venueID).Scan(&hallID))
	require.NoError(t, pool.QueryRow(ctx, `insert into tables (hall_id, kind, label, shape, x, y, w, h) values ($1, 'table', '1', 'rect', 0, 0, 8, 6) returning id`, hallID).Scan(&tableID))
	require.NoError(t, pool.QueryRow(ctx, `insert into staff (venue_id, display_name, role) values ($1, 'Чужой', 'master') returning id`, venueID).Scan(&staffID))
	require.NoError(t, pool.QueryRow(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, plan_snapshot, started_by)
		values ($1, $2, $3, 'active', now(), now() + interval '80 minutes', '{}', $4) returning id`,
		venueID, hallID, tableID, staffID).Scan(&hookahID))
	return tableID, hookahID
}

func TestObjectsAndHookahsOutsideTheVenueAreNotFound(t *testing.T) {
	f := setup(t)
	foreignTable, foreignHookah := insertForeignVenue(t, f.env.Pool)
	archived := f.object(seed.MainHall, "18")
	_, err := f.env.Pool.Exec(t.Context(), `update tables set archived_at = now() where id = $1`, archived)
	require.NoError(t, err)

	for i, id := range []string{foreignTable, archived, "00000000-0000-4000-8000-000000000000", "bad"} {
		apitest.RequireError(t, f.start(t, id, newKey(i)), http.StatusNotFound, httpx.CodeNotFound)
	}
	apitest.RequireError(t, f.transfer(t, foreignHookah, map[string]string{"to_object_id": f.object(seed.MainHall, "15")}), http.StatusNotFound, httpx.CodeNotFound)
	apitest.RequireError(t, f.finish(t, foreignHookah, map[string]string{"reason": "guest_left"}), http.StatusNotFound, httpx.CodeNotFound)
	apitest.RequireError(t, f.transfer(t, f.env.Seed.Hookahs["7"], map[string]string{"to_object_id": foreignTable}), http.StatusNotFound, httpx.CodeNotFound)
	apitest.RequireError(t, f.transfer(t, f.env.Seed.Hookahs["7"], map[string]string{"to_object_id": archived}), http.StatusNotFound, httpx.CodeNotFound)
	apitest.RequireError(t, f.finish(t, "00000000-0000-4000-8000-000000000000", map[string]string{"reason": "guest_left"}), http.StatusNotFound, httpx.CodeNotFound)
	require.Empty(t, f.bus.take())
}

// tech.md §8 v6: two starts on one object from two processes, different keys: the unique index lets
// exactly one through.
func TestParallelStartsOnOneObjectLetOneThrough(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	handlers := []http.Handler{f.h, f.process(), f.process(), f.process()}
	codes := make(chan int, len(handlers))
	var wg sync.WaitGroup
	for i, h := range handlers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes <- f.send(t, h, call{method: http.MethodPost, path: "/objects/" + table15 + "/hookah", as: erlan, key: newKey(i)}).Code
		}()
	}
	wg.Wait()
	close(codes)
	got := map[int]int{}
	for c := range codes {
		got[c]++
	}
	require.Equal(t, map[int]int{http.StatusCreated: 1, http.StatusConflict: 3}, got)
	require.Equal(t, 1, f.liveOn(t, table15))
}

// Two processes get the same retry at once: one hookah, one 201 and one 200 with the same body.
func TestParallelRetriesOfOneKeyGiveOneHookah(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	handlers := []http.Handler{f.h, f.process()}
	recs := make([]*httptest.ResponseRecorder, len(handlers))
	var wg sync.WaitGroup
	for i, h := range handlers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			recs[i] = f.send(t, h, call{method: http.MethodPost, path: "/objects/" + table15 + "/hookah", as: erlan, key: newKey(1)})
		}()
	}
	wg.Wait()
	codes := []int{recs[0].Code, recs[1].Code}
	require.ElementsMatch(t, []int{http.StatusCreated, http.StatusOK}, codes)
	require.Equal(t, apitest.Decode[domain.Hookah](t, recs[0]).ID, apitest.Decode[domain.Hookah](t, recs[1]).ID)
	require.Equal(t, 1, f.count(t, `select count(*) from hookahs where table_id = $1`, table15))
	require.Len(t, f.bus.take(), 1, "only the start that inserted publishes")
}

// tech.md §17 slice 3: moving from table 15 to table 22 at minute 20 keeps the counter and every future
// deadline, and table 15 is free again.
func TestTransferKeepsTheTimeAndFreesTheSource(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	table22 := f.addTable(t, f.main, "22")
	h := f.started(t, table15, newKey(1))
	f.bus.take()

	f.env.Clock.Advance(20 * time.Minute)
	rec := f.transfer(t, h.ID, map[string]string{"to_object_id": table22})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	httpxtest.RequireSameShape(t, readFixture(t, "hookah.json")["transferred"], rec.Body.Bytes())
	moved := apitest.Decode[domain.Hookah](t, rec)

	require.Equal(t, table22, moved.ObjectID)
	require.True(t, moved.StartedAt.Equal(h.StartedAt), "the counter goes on from the same start")
	require.True(t, moved.ExpiresAt.Equal(h.ExpiresAt))
	require.Equal(t, dueTimes(h), dueTimes(moved), "every deadline stays absolute")
	require.Equal(t, 0, f.liveOn(t, table15))
	require.Equal(t, 1, f.count(t, `
		select count(*) from hookah_transfers
		where hookah_id = $1 and from_table_id = $2 and to_table_id = $3 and moved_by = $4 and moved_at = $5`,
		h.ID, table15, table22, f.env.Seed.Staff["Тимур"], f.env.Clock.Now()))

	msgs := f.bus.take()
	require.Len(t, msgs, 1, "a move inside the hall reaches one room")
	require.Equal(t, f.main, msgs[0].hallID)
	require.True(t, msgs[0].committed)
	httpxtest.RequireSameShape(t, wsFixture(t, realtime.TypeHookahTransferred), msgs[0].raw)
	var data realtime.HookahTransferredData
	require.NoError(t, json.Unmarshal(msgs[0].raw, &data))
	require.Equal(t, realtime.HookahTransferredData{
		HookahID: h.ID, FromObjectID: table15, ToObjectID: table22, MovedBy: f.env.Seed.Staff["Тимур"], Status: moved.Status,
	}, data)

	f.started(t, table15, newKey(2))

	// The scheduler fires the next deadline on the new object, at its old absolute time.
	f.env.Clock.Advance(10 * time.Minute)
	_, err := f.sched.Tick(t.Context(), f.env.Clock.Now())
	require.NoError(t, err)
	for _, m := range f.bus.take() {
		if m.eventType != realtime.TypeServiceDue {
			continue
		}
		var due realtime.ServiceDueData
		require.NoError(t, json.Unmarshal(m.raw, &due))
		if due.HookahID == h.ID && due.Event.Kind == domain.KindReplace {
			require.Equal(t, table22, due.ObjectID)
			require.Equal(t, "22", due.ObjectLabel)
			require.True(t, due.Event.DueAt.Equal(h.StartedAt.Add(30*time.Minute)))
			return
		}
	}
	t.Fatal("the replace of minute 30 did not fire on table 22")
}

// tech.md §9 v3, v6: a move between halls reaches both rooms, each with its own event.
func TestTransferAcrossHallsReachesBothRooms(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.bus.take()
	v1 := f.object(seed.VIPHall, "V1")

	rec := f.transfer(t, h.ID, map[string]string{"to_object_id": v1})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	moved := apitest.Decode[domain.Hookah](t, rec)
	require.Equal(t, f.vip, moved.HallID)

	msgs := f.bus.take()
	require.Len(t, msgs, 2)
	require.ElementsMatch(t, []string{f.main, f.vip}, []string{msgs[0].hallID, msgs[1].hallID})
	require.Equal(t, msgs[0].raw, msgs[1].raw)

	svc := f.service(&sync.Mutex{})
	main, err := svc.HallState(t.Context(), f.env.Seed.VenueID, f.main, f.env.Clock.Now())
	require.NoError(t, err)
	for _, x := range main.Hookahs {
		require.NotEqual(t, h.ID, x.ID, "the hookah left the main hall")
	}
	vip, err := svc.HallState(t.Context(), f.env.Seed.VenueID, f.vip, f.env.Clock.Now())
	require.NoError(t, err)
	require.Len(t, vip.Hookahs, 1)
	require.Equal(t, v1, vip.Hookahs[0].ObjectID)
}

func TestTransferErrors(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.bus.take()
	table7 := f.object(seed.MainHall, "7")

	requireFields(t, f.transfer(t, h.ID, map[string]any{}), map[string]string{domain.FieldToObjectID: domain.ReasonRequired})
	requireFields(t, f.transfer(t, h.ID, map[string]string{"to_object_id": ""}), map[string]string{domain.FieldToObjectID: domain.ReasonRequired})
	apitest.RequireError(t, f.transfer(t, h.ID, map[string]string{"to_object_id": f.object(seed.MainHall, "wall-1")}),
		http.StatusConflict, httpx.CodePartitionNotServiceable)
	body := apitest.RequireError(t, f.transfer(t, h.ID, map[string]string{"to_object_id": table7}), http.StatusConflict, httpx.CodeTableOccupied)
	require.Equal(t, map[string]any{"table_id": table7}, body.Error.Details)
	apitest.RequireError(t, f.transfer(t, h.ID, map[string]string{"to_object_id": "00000000-0000-4000-8000-000000000000"}),
		http.StatusNotFound, httpx.CodeNotFound)
	require.Equal(t, 0, f.count(t, `select count(*) from hookah_transfers`))
	require.Empty(t, f.bus.take())

	// The object it stands on: the answer of a lost request again, nothing written, nothing published.
	rec := f.transfer(t, h.ID, map[string]string{"to_object_id": h.ObjectID})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, h.ObjectID, apitest.Decode[domain.Hookah](t, rec).ObjectID)
	require.Equal(t, 0, f.count(t, `select count(*) from hookah_transfers`))
	require.Empty(t, f.bus.take())

	require.Equal(t, http.StatusOK, f.finish(t, h.ID, map[string]string{"reason": "guest_left"}).Code)
	apitest.RequireError(t, f.transfer(t, h.ID, map[string]string{"to_object_id": f.object(seed.MainHall, "16")}),
		http.StatusConflict, httpx.CodeHookahFinished)
}

// An expired hookah still stands on its object and moves like an active one.
func TestAnExpiredHookahMoves(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.env.Clock.Advance(81 * time.Minute)
	_, err := f.sched.Tick(t.Context(), f.env.Clock.Now())
	require.NoError(t, err)

	rec := f.transfer(t, h.ID, map[string]string{"to_object_id": f.object(seed.MainHall, "16")})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	moved := apitest.Decode[domain.Hookah](t, rec)
	require.Equal(t, domain.HookahExpired, moved.State)
	require.Equal(t, domain.StatusRed, moved.Status)
}

// tech.md §17 slice 3: finishing frees the object and cancels the future; due tasks stay for history.
func TestFinishFreesTheObjectAndCancelsTheFuture(t *testing.T) {
	f := setup(t)
	table15 := f.object(seed.MainHall, "15")
	h := f.started(t, table15, newKey(1))
	f.env.Clock.Advance(6 * time.Minute)
	_, err := f.sched.Tick(t.Context(), f.env.Clock.Now())
	require.NoError(t, err)
	f.bus.take()

	rec := f.finish(t, h.ID, map[string]string{"reason": "guest_left"})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	httpxtest.RequireSameShape(t, readFixture(t, "hookah.json")["finished"], rec.Body.Bytes())
	done := apitest.Decode[domain.Hookah](t, rec)
	require.Equal(t, domain.HookahFinished, done.State)
	require.Equal(t, domain.StatusFree, done.Status)
	require.NotNil(t, done.FinishedAt)
	require.True(t, done.FinishedAt.Equal(f.env.Clock.Now()))
	require.Equal(t, dueTimes(h), dueTimes(done), "finishing moves no deadline")
	states := map[domain.EventState]int{}
	for _, e := range done.Events {
		states[e.State]++
	}
	require.Equal(t, map[domain.EventState]int{domain.EventDue: 1, domain.EventCancelled: 6}, states, "the minute 5 check stays due")
	require.Equal(t, 1, f.count(t, `select count(*) from hookahs where id = $1 and finish_reason = 'guest_left' and finished_by = $2`, h.ID, f.env.Seed.Staff["Тимур"]))
	require.Equal(t, 0, f.liveOn(t, table15))

	msgs := f.bus.take()
	require.Len(t, msgs, 1)
	require.Equal(t, realtime.TypeHookahFinished, msgs[0].eventType)
	require.Equal(t, f.main, msgs[0].hallID)
	httpxtest.RequireSameShape(t, wsFixture(t, realtime.TypeHookahFinished), msgs[0].raw)
	var data realtime.HookahFinishedData
	require.NoError(t, json.Unmarshal(msgs[0].raw, &data))
	require.Equal(t, realtime.HookahFinishedData{HookahID: h.ID, ObjectID: table15, Reason: domain.FinishGuestLeft, FinishedBy: f.env.Seed.Staff["Тимур"]}, data)

	apitest.RequireError(t, f.finish(t, h.ID, map[string]string{"reason": "guest_left"}), http.StatusConflict, httpx.CodeHookahFinished)
	require.Empty(t, f.bus.take())

	// The scheduler leaves a finished hookah alone: nothing fires, nothing turns missed.
	f.env.Clock.Advance(2 * time.Hour)
	_, err = f.sched.Tick(t.Context(), f.env.Clock.Now())
	require.NoError(t, err)
	require.Empty(t, about(f.bus.take(), h.ID), "nothing about a finished hookah")
	require.Equal(t, 1, f.count(t, `select count(*) from service_events where hookah_id = $1 and state = 'due'`, h.ID))

	f.started(t, table15, newKey(2))
}

func TestFinishNeedsAReasonFromTheList(t *testing.T) {
	f := setup(t)
	id := f.env.Seed.Hookahs["7"]
	requireFields(t, f.finish(t, id, map[string]any{}), map[string]string{domain.FieldReason: domain.ReasonRequired})
	requireFields(t, f.finish(t, id, map[string]string{"reason": "bored"}), map[string]string{domain.FieldReason: domain.ReasonFormat})
	require.Equal(t, 1, f.liveOn(t, f.object(seed.MainHall, "7")))
}

// Two masters finish one hookah from two processes: one wins, the other learns it is finished.
func TestParallelFinishesLetOneThrough(t *testing.T) {
	f := setup(t)
	id := f.env.Seed.Hookahs["7"]
	handlers := []http.Handler{f.h, f.process()}
	codes := make(chan int, len(handlers))
	var wg sync.WaitGroup
	for _, h := range handlers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes <- f.send(t, h, call{method: http.MethodPost, path: "/hookahs/" + id + "/finish", as: timur, body: map[string]string{"reason": "replaced"}}).Code
		}()
	}
	wg.Wait()
	close(codes)
	got := map[int]int{}
	for c := range codes {
		got[c]++
	}
	require.Equal(t, map[int]int{http.StatusOK: 1, http.StatusConflict: 1}, got)
	require.Len(t, f.bus.take(), 1)
}

// tech.md §17 slice 3: at minutes 5, 15 and 30 the object turns yellow for every master, at 1:20 the
// hookah expires and turns red. Earlier tasks are confirmed as a master would, so each deadline stands
// alone.
func TestTheObjectTurnsYellowOnScheduleAndRedAtTheEnd(t *testing.T) {
	f := setup(t)
	h := f.started(t, f.object(seed.MainHall, "15"), newKey(1))
	f.bus.take()
	svc := f.service(&sync.Mutex{})
	statusAt := func() domain.Status {
		state, err := svc.HallState(t.Context(), f.env.Seed.VenueID, f.main, f.env.Clock.Now())
		require.NoError(t, err)
		for _, x := range state.Hookahs {
			if x.ID == h.ID {
				return x.Status
			}
		}
		t.Fatal("hookah missing from the snapshot")
		return ""
	}
	at := func(d time.Duration) {
		f.env.Clock.Advance(h.StartedAt.Add(d).Sub(f.env.Clock.Now()))
	}
	confirmDue := func() {
		_, err := f.env.Pool.Exec(t.Context(), `
			update service_events set state = 'confirmed', confirmed_by = $2, confirmed_at = $3
			where hookah_id = $1 and state = 'due'`, h.ID, f.env.Seed.Staff["Ерлан"], f.env.Clock.Now())
		require.NoError(t, err)
	}

	for _, minute := range []int{5, 15, 30} {
		at(time.Duration(minute)*time.Minute - 61*time.Second)
		require.Equal(t, domain.StatusGreen, statusAt(), "a minute and a second before minute %d", minute)
		at(time.Duration(minute)*time.Minute - 60*time.Second)
		require.Equal(t, domain.StatusYellow, statusAt(), "warn_before_sec ahead of minute %d", minute)

		at(time.Duration(minute) * time.Minute)
		_, err := f.sched.Tick(t.Context(), f.env.Clock.Now())
		require.NoError(t, err)
		msgs := about(f.bus.take(), h.ID)
		require.Len(t, msgs, 1, "minute %d", minute)
		require.Equal(t, realtime.TypeServiceDue, msgs[0].eventType)
		var due realtime.ServiceDueData
		require.NoError(t, json.Unmarshal(msgs[0].raw, &due))
		require.Equal(t, h.ID, due.HookahID)
		require.Equal(t, domain.StatusYellow, due.Status, "minute %d", minute)
		require.Equal(t, domain.StatusYellow, statusAt())

		at(time.Duration(minute)*time.Minute + 2*time.Minute)
		require.Equal(t, domain.StatusRed, statusAt(), "past grace_sec at minute %d", minute)
		confirmDue()
	}

	_, err := f.env.Pool.Exec(t.Context(), `
		update service_events set state = 'confirmed' where hookah_id = $1 and kind <> 'expire'`, h.ID)
	require.NoError(t, err)
	at(80 * time.Minute)
	_, err = f.sched.Tick(t.Context(), f.env.Clock.Now())
	require.NoError(t, err)
	var expired []message
	for _, m := range about(f.bus.take(), h.ID) {
		if m.eventType == realtime.TypeHookahExpired {
			expired = append(expired, m)
		}
	}
	require.Len(t, expired, 1)
	var data realtime.HookahExpiredData
	require.NoError(t, json.Unmarshal(expired[0].raw, &data))
	require.Equal(t, h.ID, data.HookahID)
	require.Equal(t, domain.StatusRed, data.Status)
	require.Equal(t, domain.StatusRed, statusAt(), "red holds until a master finishes it")
	at(3 * time.Hour)
	require.Equal(t, domain.StatusRed, statusAt())
}

// GET /halls/{id}/state is the snapshot of state.snapshot with the members the hub sees.
func TestHallStateEndpoint(t *testing.T) {
	f := setup(t)
	f.presence[f.main] = []domain.StaffOnline{{ID: f.env.Seed.Staff["Ерлан"], DisplayName: "Ерлан"}}

	rec := f.send(t, f.h, call{method: http.MethodGet, path: "/halls/" + f.main + "/state", as: timur})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	httpxtest.RequireSameShape(t, wsFixture(t, realtime.TypeStateSnapshot), rec.Body.Bytes())
	state := apitest.Decode[domain.HallState](t, rec)
	require.True(t, state.ServerTime.Equal(f.env.Clock.Now()))
	require.Equal(t, f.presence[f.main], state.StaffOnline)
	require.Len(t, state.Hookahs, 2)
	require.Len(t, state.Objects, 24)

	_, foreignHookah := insertForeignVenue(t, f.env.Pool)
	var foreignHall string
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), `select hall_id from hookahs where id = $1`, foreignHookah).Scan(&foreignHall))
	apitest.RequireError(t, f.send(t, f.h, call{method: http.MethodGet, path: "/halls/" + foreignHall + "/state", as: timur}),
		http.StatusNotFound, httpx.CodeNotFound)
}

func TestHookahRoutesNeedASession(t *testing.T) {
	f := setup(t)
	for _, c := range []call{
		{method: http.MethodPost, path: "/objects/" + f.object(seed.MainHall, "15") + "/hookah", key: newKey(1)},
		{method: http.MethodPost, path: "/hookahs/" + f.env.Seed.Hookahs["7"] + "/transfer", body: map[string]string{"to_object_id": f.object(seed.MainHall, "15")}},
		{method: http.MethodPost, path: "/hookahs/" + f.env.Seed.Hookahs["7"] + "/finish", body: map[string]string{"reason": "guest_left"}},
		{method: http.MethodGet, path: "/halls/" + f.main + "/state"},
	} {
		apitest.RequireError(t, f.send(t, f.h, c), http.StatusUnauthorized, httpx.CodeUnauthorized)
	}
}

// Every role serves hookahs: the owner starts one like a master does.
func TestTheOwnerStartsAHookahToo(t *testing.T) {
	f := setup(t)
	f.login(t, seed.Owner)
	rec := f.send(t, f.h, call{method: http.MethodPost, path: "/objects/" + f.object(seed.MainHall, "15") + "/hookah", as: seed.Owner, key: newKey(1)})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	require.Equal(t, seed.Owner, apitest.Decode[domain.Hookah](t, rec).StartedByName)
}
