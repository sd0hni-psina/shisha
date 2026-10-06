package layout_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/layout"
	"shisha/server/internal/realtime"
	"shisha/server/seed"
)

type published struct {
	venueID, hallID, eventType string
	data                       realtime.LayoutUpdatedData
	raw                        []byte
	// liveInDB is the live object count of the hall read on another connection at publish time.
	liveInDB int
}

// recordingBus is the Broadcaster of these tests. It counts the hall's objects from its own connection
// when a message is published, which proves the message follows the commit.
type recordingBus struct {
	mu   sync.Mutex
	pool *pgxpool.Pool
	t    *testing.T
	msgs []published
}

func (b *recordingBus) Publish(venueID, hallID, eventType string, data any) {
	raw, err := json.Marshal(data)
	require.NoError(b.t, err)
	p := published{venueID: venueID, hallID: hallID, eventType: eventType, raw: raw}
	require.NoError(b.t, json.Unmarshal(raw, &p.data))
	require.NoError(b.t, b.pool.QueryRow(context.Background(),
		`select count(*) from tables where hall_id = $1 and archived_at is null`, hallID).Scan(&p.liveInDB))
	b.mu.Lock()
	defer b.mu.Unlock()
	b.msgs = append(b.msgs, p)
}

func (b *recordingBus) take() []published {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := b.msgs
	b.msgs = nil
	return out
}

type fixture struct {
	env   *apitest.Env
	h     http.Handler
	bus   *recordingBus
	owner string
	admin string
	main  string
	vip   string
}

func setup(t *testing.T) *fixture {
	t.Helper()
	env := apitest.New(t)
	bus := &recordingBus{pool: env.Pool, t: t}
	svc := layout.NewService(env.Pool, layout.NewRepository(), bus, env.Clock.Now)
	_, err := env.Pool.Exec(t.Context(), `update staff set role = 'admin' where id = $1`, env.Seed.Staff["Айгерим"])
	require.NoError(t, err)
	owner, _ := env.Login(t, seed.Owner, "device-owner")
	admin, _ := env.Login(t, "Айгерим", "device-admin")
	return &fixture{
		env: env, h: env.Router(layout.NewHandler(svc, env.Guard)), bus: bus, owner: owner, admin: admin,
		main: env.Seed.Halls[seed.MainHall], vip: env.Seed.Halls[seed.VIPHall],
	}
}

func (f *fixture) do(t *testing.T, method, path string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, f.h, apitest.Request{Method: method, Path: "/api/v1" + path, Body: body, Token: f.owner})
}

func (f *fixture) object(hall, label string) string { return f.env.Seed.Objects[hall][label] }

func (f *fixture) count(t *testing.T, sql string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, f.env.Pool.QueryRow(t.Context(), sql, args...).Scan(&n))
	return n
}

func (f *fixture) live(t *testing.T, hallID string) []domain.HallObject {
	t.Helper()
	objects, err := layout.NewRepository().ListObjects(t.Context(), f.env.Pool, hallID)
	require.NoError(t, err)
	return objects
}

func object(kind domain.ObjectKind, label string, x, y, w, h int) map[string]any {
	seats := map[domain.ObjectKind]int{domain.ObjectTable: 4, domain.ObjectBarSeat: 1, domain.ObjectPartition: 0}[kind]
	return map[string]any{"kind": kind, "label": label, "shape": "rect", "x": x, "y": y, "w": w, "h": h, "rotation": 0, "seats": seats}
}

func requireFields(t *testing.T, rec *httptest.ResponseRecorder, want map[string]string) {
	t.Helper()
	body := apitest.RequireError(t, rec, http.StatusBadRequest, httpx.CodeValidationFailed)
	got := map[string]string{}
	raw, err := json.Marshal(body.Error.Details["fields"])
	require.NoError(t, err)
	require.NoError(t, json.Unmarshal(raw, &got))
	require.Equal(t, want, got)
}

// tech.md §17 slice 2: the admin creates a 160×100 hall with 22 tables, 3 bar seats and 3 partitions,
// arranges them and finds everything after a restart. Every change reaches the room after its commit.
func TestAdminBuildsAHallAndItIsStored(t *testing.T) {
	f := setup(t)
	rec := apitest.Do(t, f.h, apitest.Request{Method: http.MethodPost, Path: "/api/v1/halls", Token: f.admin,
		Body: map[string]any{"name": "Терраса", "field_w": 160, "field_h": 100, "sort_order": 2}})
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	hall := apitest.Decode[domain.Hall](t, rec)
	require.Equal(t, domain.Hall{ID: hall.ID, VenueID: f.env.Seed.VenueID, Name: "Терраса", FieldW: 160, FieldH: 100, SortOrder: 2}, hall)
	require.Empty(t, f.bus.take(), "nobody is in the room of a new hall")

	var created []domain.HallObject
	add := func(body map[string]any) {
		rec := apitest.Do(t, f.h, apitest.Request{Method: http.MethodPost, Path: "/api/v1/halls/" + hall.ID + "/objects", Token: f.admin, Body: body})
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		created = append(created, apitest.Decode[domain.HallObject](t, rec))
	}
	for i := 1; i <= 22; i++ {
		add(object(domain.ObjectTable, fmt.Sprint(i), 0, 0, 8, 6))
	}
	for i := 1; i <= 3; i++ {
		add(object(domain.ObjectBarSeat, fmt.Sprintf("Б%d", i), 0, 0, 16, 8))
	}
	for range 3 {
		add(object(domain.ObjectPartition, "", 0, 0, 2, 30))
	}
	events := f.bus.take()
	require.Len(t, events, 28, "one layout.updated per created object")
	for i, e := range events {
		require.Equal(t, realtime.TypeLayoutUpdated, e.eventType)
		require.Equal(t, hall.ID, e.hallID)
		require.Len(t, e.data.Objects, i+1, "the event carries every live object")
		require.Equal(t, i+1, e.liveInDB, "the event follows the commit")
	}

	// Arrange everything with one batch, as the editor does after dragging.
	var batch []map[string]any
	for i, o := range created {
		batch = append(batch, map[string]any{"id": o.ID, "x": (i % 10) * 15, "y": (i / 10) * 30, "w": o.W, "h": o.H, "rotation": (i % 4) * 15})
	}
	rec = apitest.Do(t, f.h, apitest.Request{Method: http.MethodPut, Path: "/api/v1/halls/" + hall.ID + "/layout", Token: f.admin, Body: map[string]any{"objects": batch}})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	placed := apitest.Decode[[]domain.HallObject](t, rec)
	require.Len(t, placed, 28)
	for i, o := range placed {
		require.Equal(t, created[i].ID, o.ID, "answers in request order")
		require.Equal(t, (i%10)*15, o.X)
		require.Equal(t, (i%4)*15, o.Rotation)
	}
	events = f.bus.take()
	require.Len(t, events, 1, "one batch, one event")
	require.Len(t, events[0].data.Objects, 28)

	stored := f.live(t, hall.ID)
	require.Len(t, stored, 28)
	byID := map[string]domain.HallObject{}
	for _, o := range stored {
		byID[o.ID] = o
	}
	for _, o := range placed {
		require.Equal(t, o, byID[o.ID], "a fresh read finds the arrangement")
	}
}

// tech.md §17 slice 2: two labels in one hall never repeat; a partition needs none.
func TestLabelsDoNotRepeatWithinAHall(t *testing.T) {
	f := setup(t)
	cases := []struct {
		name   string
		hall   string
		body   map[string]any
		status int
	}{
		{"a table with a taken label is refused", f.main, object(domain.ObjectTable, "7", 100, 80, 8, 6), http.StatusBadRequest},
		{"a bar seat cannot take a table label", f.main, object(domain.ObjectBarSeat, "15", 100, 80, 8, 6), http.StatusBadRequest},
		{"a table cannot take a bar seat label", f.main, object(domain.ObjectTable, "Б1", 100, 80, 8, 6), http.StatusBadRequest},
		{"the same label in another hall is fine", f.vip, object(domain.ObjectTable, "7", 40, 40, 8, 6), http.StatusCreated},
		{"a partition needs no label", f.main, object(domain.ObjectPartition, "", 100, 80, 20, 2), http.StatusCreated},
		{"partitions do not compete for labels", f.main, object(domain.ObjectPartition, "", 100, 90, 20, 2), http.StatusCreated},
		{"a free label is taken", f.main, object(domain.ObjectTable, "19", 100, 70, 8, 6), http.StatusCreated},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := f.do(t, http.MethodPost, "/halls/"+tc.hall+"/objects", tc.body)
			if tc.status == http.StatusBadRequest {
				requireFields(t, rec, map[string]string{"label": "taken"})
				return
			}
			require.Equal(t, tc.status, rec.Code, rec.Body.String())
		})
	}

	rec := f.do(t, http.MethodPatch, "/objects/"+f.object(seed.MainHall, "1"), map[string]any{"label": "2"})
	requireFields(t, rec, map[string]string{"label": "taken"})
}

// Parallel requests for one label: the unique index lets exactly one through.
func TestParallelCreatesOfOneLabelLetOneThrough(t *testing.T) {
	f := setup(t)
	codes := make(chan int, 4)
	var wg sync.WaitGroup
	for i := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := f.do(t, http.MethodPost, "/halls/"+f.main+"/objects", object(domain.ObjectTable, "40", 100+i*10, 80, 8, 6))
			codes <- rec.Code
		}()
	}
	wg.Wait()
	close(codes)
	got := map[int]int{}
	for c := range codes {
		got[c]++
	}
	require.Equal(t, map[int]int{http.StatusCreated: 1, http.StatusBadRequest: 3}, got)
}

// tech.md §17 slice 2 tests: label uniqueness through archive and restore. Restore is a new object
// with the old label; archiving twice is safe.
func TestArchivedLabelIsFreeAgain(t *testing.T) {
	f := setup(t)
	id := f.object(seed.MainHall, "1")

	rec := f.do(t, http.MethodDelete, "/objects/"+id, nil)
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
	events := f.bus.take()
	require.Len(t, events, 1)
	for _, o := range events[0].data.Objects {
		require.NotEqual(t, id, o.ID, "the archived object leaves the list")
	}

	rec = f.do(t, http.MethodDelete, "/objects/"+id, nil)
	require.Equal(t, http.StatusNoContent, rec.Code, "a repeated delete succeeds")
	require.Empty(t, f.bus.take(), "and changes nothing")

	apitest.RequireError(t, f.do(t, http.MethodPatch, "/objects/"+id, map[string]any{"x": 10}), http.StatusNotFound, httpx.CodeNotFound)
	apitest.RequireError(t, f.do(t, http.MethodPut, "/halls/"+f.main+"/layout",
		map[string]any{"objects": []map[string]any{{"id": id, "x": 1, "y": 1, "w": 8, "h": 6, "rotation": 0}}}), http.StatusNotFound, httpx.CodeNotFound)

	rec = f.do(t, http.MethodPost, "/halls/"+f.main+"/objects", object(domain.ObjectTable, "1", 8, 24, 8, 6))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	require.NotEqual(t, id, apitest.Decode[domain.HallObject](t, rec).ID)
	require.Equal(t, 1, f.count(t, `select count(*) from tables where hall_id = $1 and label = '1' and archived_at is null`, f.main))
}

// tech.md §17 slice 2: an object with a live hookah is not archived; a hall with one is not deleted.
func TestLiveHookahKeepsItsObjectAndHall(t *testing.T) {
	f := setup(t)
	for _, label := range []string{"7", "Б1"} {
		rec := f.do(t, http.MethodDelete, "/objects/"+f.object(seed.MainHall, label), nil)
		apitest.RequireError(t, rec, http.StatusConflict, httpx.CodeTableBusy)
	}
	apitest.RequireError(t, f.do(t, http.MethodDelete, "/halls/"+f.main, nil), http.StatusConflict, httpx.CodeTableBusy)
	require.Equal(t, 0, f.count(t, `select count(*) from tables where archived_at is not null`))
	require.Equal(t, 2, f.count(t, `select count(*) from halls`))
	require.Empty(t, f.bus.take())

	_, err := f.env.Pool.Exec(t.Context(), `update hookahs set state = 'finished', finished_at = now() where table_id = $1`, f.object(seed.MainHall, "7"))
	require.NoError(t, err)
	require.Equal(t, http.StatusNoContent, f.do(t, http.MethodDelete, "/objects/"+f.object(seed.MainHall, "7"), nil).Code,
		"a finished hookah does not hold the object")
}

// tech.md §8 v5: a hall without live hookahs goes with its objects and their history, including the
// transfer record of a hookah that left it for another hall.
func TestDeleteHallTakesItsHistory(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	v1, v2 := f.object(seed.VIPHall, "V1"), f.object(seed.VIPHall, "V2")
	moved := f.env.Seed.Hookahs["7"]
	_, err := f.env.Pool.Exec(ctx, `
		insert into hookah_transfers (hookah_id, from_table_id, to_table_id, moved_by)
		values ($1, $2, $3, $4)`, moved, v1, f.object(seed.MainHall, "7"), f.env.Seed.Staff["Ерлан"])
	require.NoError(t, err)
	_, err = f.env.Pool.Exec(ctx, `
		insert into hookahs (venue_id, hall_id, table_id, state, started_at, expires_at, finished_at, finish_reason, plan_snapshot, started_by)
		select venue_id, $1, $2, 'finished', now(), now(), now(), 'guest_left', plan_snapshot, started_by from hookahs where id = $3`,
		f.vip, v2, moved)
	require.NoError(t, err)
	_, err = f.env.Pool.Exec(ctx, `update tables set archived_at = now() where id = $1`, f.object(seed.VIPHall, "V3"))
	require.NoError(t, err)

	require.Equal(t, http.StatusNoContent, f.do(t, http.MethodDelete, "/halls/"+f.vip, nil).Code)
	require.Equal(t, 0, f.count(t, `select count(*) from halls where id = $1`, f.vip))
	require.Equal(t, 0, f.count(t, `select count(*) from tables where hall_id = $1`, f.vip), "archived objects go too")
	require.Equal(t, 0, f.count(t, `select count(*) from hookahs where hall_id = $1`, f.vip))
	require.Equal(t, 0, f.count(t, `select count(*) from hookah_transfers`))
	require.Equal(t, 1, f.count(t, `select count(*) from hookahs where id = $1 and state = 'active'`, moved), "the hookah that left lives on")
	require.Empty(t, f.bus.take(), "a deleted hall has no event")

	apitest.RequireError(t, f.do(t, http.MethodDelete, "/halls/"+f.vip, nil), http.StatusNotFound, httpx.CodeNotFound)
}

// tech.md §17 slice 2: a master gets forbidden on every layout endpoint; no token is unauthorized.
func TestOnlyOwnerAndAdminEditTheLayout(t *testing.T) {
	f := setup(t)
	master, _ := f.env.Login(t, "Ерлан", "device-master")
	obj := f.object(seed.MainHall, "1")
	requests := []struct {
		method, path string
		body         any
	}{
		{http.MethodPost, "/halls", map[string]any{"name": "Новый", "field_w": 160, "field_h": 100, "sort_order": 3}},
		{http.MethodPatch, "/halls/" + f.main, map[string]any{"name": "Другой"}},
		{http.MethodDelete, "/halls/" + f.vip, nil},
		{http.MethodPost, "/halls/" + f.main + "/objects", object(domain.ObjectTable, "30", 100, 80, 8, 6)},
		{http.MethodPatch, "/objects/" + obj, map[string]any{"x": 9}},
		{http.MethodDelete, "/objects/" + obj, nil},
		{http.MethodPut, "/halls/" + f.main + "/layout", map[string]any{"objects": []map[string]any{{"id": obj, "x": 9, "y": 24, "w": 8, "h": 6, "rotation": 0}}}},
	}
	for _, r := range requests {
		t.Run(r.method+" "+r.path+" as a master", func(t *testing.T) {
			rec := apitest.Do(t, f.h, apitest.Request{Method: r.method, Path: "/api/v1" + r.path, Body: r.body, Token: master})
			apitest.RequireError(t, rec, http.StatusForbidden, httpx.CodeForbidden)
			rec = apitest.Do(t, f.h, apitest.Request{Method: r.method, Path: "/api/v1" + r.path, Body: r.body})
			apitest.RequireError(t, rec, http.StatusUnauthorized, httpx.CodeUnauthorized)
		})
	}
	require.Empty(t, f.bus.take())
	require.Equal(t, 2, f.count(t, `select count(*) from halls`))
	require.Equal(t, 0, f.count(t, `select count(*) from tables where archived_at is not null`))
}

// tech.md §17 slice 2 tests: the batch is checked and written in one transaction.
func TestLayoutBatchIsAllOrNothing(t *testing.T) {
	f := setup(t)
	one, two := f.object(seed.MainHall, "1"), f.object(seed.MainHall, "2")
	before := f.live(t, f.main)
	put := func(objects ...map[string]any) *httptest.ResponseRecorder {
		return f.do(t, http.MethodPut, "/halls/"+f.main+"/layout", map[string]any{"objects": objects})
	}
	geo := func(id string, x int) map[string]any {
		return map[string]any{"id": id, "x": x, "y": 24, "w": 8, "h": 6, "rotation": 0}
	}

	requireFields(t, put(geo(one, 10), geo(two, 153)), map[string]string{"objects[1].x": "range"})
	requireFields(t, put(geo(one, 10), geo(one, 12)), map[string]string{"objects[1].id": "taken"})
	requireFields(t, f.do(t, http.MethodPut, "/halls/"+f.main+"/layout", map[string]any{}), map[string]string{"objects": "required"})
	apitest.RequireError(t, put(geo(one, 10), geo(f.object(seed.VIPHall, "V1"), 12)), http.StatusNotFound, httpx.CodeNotFound)
	apitest.RequireError(t, put(geo(one, 10), geo("not-a-uuid", 12)), http.StatusNotFound, httpx.CodeNotFound)
	apitest.RequireError(t, put(geo(one, 10), geo("00000000-0000-4000-8000-000000000000", 12)), http.StatusNotFound, httpx.CodeNotFound)
	require.Equal(t, before, f.live(t, f.main), "no failed batch moved anything")
	require.Empty(t, f.bus.take())

	rec := f.do(t, http.MethodPut, "/halls/"+f.main+"/layout", map[string]any{"objects": []any{}})
	require.Equal(t, http.StatusOK, rec.Code)
	require.JSONEq(t, `[]`, rec.Body.String())
	require.Empty(t, f.bus.take(), "an empty batch changes nothing")
}

// tech.md §17 slice 2 tests: coordinates and sizes are validated against the field.
func TestCoordinatesAndSizesAreChecked(t *testing.T) {
	f := setup(t)
	path := "/halls/" + f.main + "/objects"
	with := func(edit func(map[string]any)) map[string]any {
		o := object(domain.ObjectTable, "50", 100, 80, 8, 6)
		edit(o)
		return o
	}
	cases := []struct {
		name string
		body map[string]any
		want map[string]string
	}{
		{"past the right edge", with(func(o map[string]any) { o["x"] = 153 }), map[string]string{"x": "range"}},
		{"past the bottom edge", with(func(o map[string]any) { o["y"] = 95 }), map[string]string{"y": "range"}},
		{"a negative coordinate", with(func(o map[string]any) { o["x"] = -1 }), map[string]string{"x": "range"}},
		{"too small and too large", with(func(o map[string]any) { o["w"], o["h"] = 0, 61 }), map[string]string{"w": "range", "h": "range"}},
		{"a full turn", with(func(o map[string]any) { o["rotation"] = 360 }), map[string]string{"rotation": "range"}},
		{"too many seats", with(func(o map[string]any) { o["seats"] = 31 }), map[string]string{"seats": "range"}},
		{"a long label", with(func(o map[string]any) { o["label"] = "123456789" }), map[string]string{"label": "length"}},
		{"a blank table label", with(func(o map[string]any) { o["label"] = " " }), map[string]string{"label": "required"}},
		{"an unknown kind", with(func(o map[string]any) { o["kind"] = "sofa" }), map[string]string{"kind": "format"}},
		{"a missing field", with(func(o map[string]any) { delete(o, "seats") }), map[string]string{"seats": "required"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			requireFields(t, f.do(t, http.MethodPost, path, tc.body), tc.want)
		})
	}

	rec := f.do(t, http.MethodPost, path, with(func(o map[string]any) { o["x"], o["y"] = 152, 94 }))
	require.Equal(t, http.StatusCreated, rec.Code, "the far corner fits: %s", rec.Body.String())
	requireFields(t, f.do(t, http.MethodPatch, "/objects/"+f.object(seed.MainHall, "1"), map[string]any{"w": 61}), map[string]string{"w": "range"})
}

// tech.md §8 v5: the kind is fixed at creation; an empty patch changes nothing and sends nothing.
func TestPatchObject(t *testing.T) {
	f := setup(t)
	id := f.object(seed.MainHall, "12")

	rec := f.do(t, http.MethodPatch, "/objects/"+id, map[string]any{"kind": "partition"})
	requireFields(t, rec, map[string]string{"body": `json: unknown field "kind"`})

	rec = f.do(t, http.MethodPatch, "/objects/"+id, map[string]any{})
	require.Equal(t, http.StatusOK, rec.Code)
	same := apitest.Decode[domain.HallObject](t, rec)
	require.Equal(t, "12", same.Label)
	require.Equal(t, 45, same.Rotation)
	require.Empty(t, f.bus.take())

	rec = f.do(t, http.MethodPatch, "/objects/"+id, map[string]any{"label": " 12a ", "shape": "circle", "seats": 6, "rotation": 90})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	got := apitest.Decode[domain.HallObject](t, rec)
	want := same
	want.Label, want.Shape, want.Seats, want.Rotation = "12a", domain.ShapeCircle, 6, 90
	require.Equal(t, want, got)
	events := f.bus.take()
	require.Len(t, events, 1)
	require.Contains(t, events[0].data.Objects, got)
}

// tech.md §8 v5: the field cannot shrink past a live object; a change reaches the room with the hall.
func TestPatchHall(t *testing.T) {
	f := setup(t)
	requireFields(t, f.do(t, http.MethodPatch, "/halls/"+f.vip, map[string]any{"field_w": 41, "field_h": 51}),
		map[string]string{"field_w": "range", "field_h": "range"})
	requireFields(t, f.do(t, http.MethodPatch, "/halls/"+f.vip, map[string]any{"name": "Зал у окна"}), map[string]string{"name": "taken"})

	rec := f.do(t, http.MethodPatch, "/halls/"+f.vip, map[string]any{"name": " VIP-зал ", "field_w": 42, "field_h": 52})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	hall := apitest.Decode[domain.Hall](t, rec)
	require.Equal(t, domain.Hall{ID: f.vip, VenueID: f.env.Seed.VenueID, Name: "VIP-зал", FieldW: 42, FieldH: 52, SortOrder: 1}, hall)
	events := f.bus.take()
	require.Len(t, events, 1)
	require.Equal(t, hall, events[0].data.Hall)
	require.Len(t, events[0].data.Objects, 4)

	rec = f.do(t, http.MethodPatch, "/halls/"+f.vip, map[string]any{})
	require.Equal(t, http.StatusOK, rec.Code)
	require.Equal(t, hall, apitest.Decode[domain.Hall](t, rec))
	require.Empty(t, f.bus.take())
}

func TestHallNamesAreUniqueInTheVenue(t *testing.T) {
	f := setup(t)
	rec := f.do(t, http.MethodPost, "/halls", map[string]any{"name": " VIP ", "field_w": 160, "field_h": 100, "sort_order": 3})
	requireFields(t, rec, map[string]string{"name": "taken"})
	rec = f.do(t, http.MethodPost, "/halls", map[string]any{"name": "", "field_w": 39, "field_h": 100})
	requireFields(t, rec, map[string]string{"name": "required", "field_w": "range", "sort_order": "required"})
}

// Halls and objects of another venue are not found, and so are malformed ids.
func TestAnotherVenueIsOutOfReach(t *testing.T) {
	f := setup(t)
	ctx := t.Context()
	var hall, obj string
	require.NoError(t, f.env.Pool.QueryRow(ctx, `
		with v as (
		  insert into venues (owner_id, name, join_code, service_plan)
		  select owner_id, 'Чужая', '1111', service_plan from venues where id = $1 returning id
		)
		insert into halls (venue_id, name) select id, 'Чужой зал' from v returning id`, f.env.Seed.VenueID).Scan(&hall))
	require.NoError(t, f.env.Pool.QueryRow(ctx, `
		insert into tables (hall_id, kind, label, shape, x, y, w, h) values ($1, 'table', '1', 'rect', 1, 1, 8, 6) returning id`, hall).Scan(&obj))

	for _, r := range []struct {
		method, path string
		body         any
	}{
		{http.MethodPatch, "/halls/" + hall, map[string]any{"name": "Мой"}},
		{http.MethodDelete, "/halls/" + hall, nil},
		{http.MethodPost, "/halls/" + hall + "/objects", object(domain.ObjectTable, "2", 10, 10, 8, 6)},
		{http.MethodPatch, "/objects/" + obj, map[string]any{"x": 2}},
		{http.MethodDelete, "/objects/" + obj, nil},
		{http.MethodPut, "/halls/" + hall + "/layout", map[string]any{"objects": []map[string]any{{"id": obj, "x": 2, "y": 1, "w": 8, "h": 6, "rotation": 0}}}},
		{http.MethodPatch, "/objects/not-a-uuid", map[string]any{"x": 2}},
		{http.MethodDelete, "/halls/not-a-uuid", nil},
	} {
		t.Run(r.method+" "+r.path, func(t *testing.T) {
			apitest.RequireError(t, f.do(t, r.method, r.path, r.body), http.StatusNotFound, httpx.CodeNotFound)
		})
	}
	require.Equal(t, 1, f.count(t, `select count(*) from halls where id = $1 and name = 'Чужой зал'`, hall))
	require.Equal(t, 1, f.count(t, `select count(*) from tables where id = $1 and x = 1 and archived_at is null`, obj))
}

// Contract test against contracts/fixtures: the answers of the layout endpoints and the layout.updated
// payload have the shape the client decoders read.
func TestLayoutAnswersMatchTheContractFixtures(t *testing.T) {
	f := setup(t)
	raw, err := os.ReadFile("../../../contracts/fixtures/layout.json")
	require.NoError(t, err)
	var fx map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &fx))

	rec := f.do(t, http.MethodPost, "/halls", map[string]any{"name": "Терраса", "field_w": 160, "field_h": 100, "sort_order": 2})
	require.Equal(t, http.StatusCreated, rec.Code)
	httpxtest.RequireSameShape(t, fx["hall"], rec.Body.Bytes())

	rec = f.do(t, http.MethodPost, "/halls/"+f.main+"/objects", object(domain.ObjectTable, "19", 80, 76, 8, 6))
	require.Equal(t, http.StatusCreated, rec.Code)
	httpxtest.RequireSameShape(t, fx["object"], rec.Body.Bytes())

	rec = f.do(t, http.MethodPut, "/halls/"+f.main+"/layout", map[string]any{"objects": []map[string]any{
		{"id": f.object(seed.MainHall, "7"), "x": 42, "y": 42, "w": 10, "h": 6, "rotation": 30},
	}})
	require.Equal(t, http.StatusOK, rec.Code)
	httpxtest.RequireSameShape(t, fx["layout"], rec.Body.Bytes())

	events := f.bus.take()
	require.NotEmpty(t, events)
	wsRaw, err := os.ReadFile("../../../contracts/fixtures/ws_events.json")
	require.NoError(t, err)
	var ws struct {
		Envelopes []struct {
			Envelope struct {
				Type string          `json:"type"`
				Data json.RawMessage `json:"data"`
			} `json:"envelope"`
		} `json:"envelopes"`
	}
	require.NoError(t, json.Unmarshal(wsRaw, &ws))
	for _, e := range ws.Envelopes {
		if e.Envelope.Type == realtime.TypeLayoutUpdated {
			for _, p := range events {
				httpxtest.RequireSameShape(t, e.Envelope.Data, p.raw)
			}
			return
		}
	}
	t.Fatal("ws_events.json has no layout.updated")
}
