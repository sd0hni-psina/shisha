package venue_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx/httpxtest"
	"shisha/server/internal/layout"
	"shisha/server/internal/realtime"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

type planMsg struct {
	venueID, hallID, eventType string
	raw                        []byte
	// savedPlan is venues.service_plan read on another connection at publish time.
	savedPlan []byte
}

// planBus records plan.updated and reads the stored plan from its own connection when a message is
// published, which proves the message follows the commit.
type planBus struct {
	mu   sync.Mutex
	pool *pgxpool.Pool
	t    *testing.T
	msgs []planMsg
}

func (b *planBus) Publish(venueID, hallID, eventType string, data any) {
	raw, err := json.Marshal(data)
	require.NoError(b.t, err)
	m := planMsg{venueID: venueID, hallID: hallID, eventType: eventType, raw: raw}
	require.NoError(b.t, b.pool.QueryRow(context.Background(), `select service_plan from venues where id = $1`, venueID).Scan(&m.savedPlan))
	b.mu.Lock()
	defer b.mu.Unlock()
	b.msgs = append(b.msgs, m)
}

func (b *planBus) take() []planMsg {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := b.msgs
	b.msgs = nil
	return out
}

type planFixture struct {
	env                  *apitest.Env
	h                    http.Handler
	bus                  *planBus
	owner, admin, master string
}

func setupPlan(t *testing.T) *planFixture {
	t.Helper()
	env := apitest.New(t)
	bus := &planBus{pool: env.Pool, t: t}
	svc := venue.NewService(venue.Config{Pool: env.Pool, Venues: venue.NewRepository(), Halls: layout.NewRepository(), Bus: bus, Clock: env.Clock.Now})
	_, err := env.Pool.Exec(t.Context(), `update staff set role = 'admin' where id = $1`, env.Seed.Staff["Айгерим"])
	require.NoError(t, err)
	owner, _ := env.Login(t, seed.Owner, "device-owner")
	admin, _ := env.Login(t, "Айгерим", "device-admin")
	master, _ := env.Login(t, "Ерлан", "device-master")
	return &planFixture{env: env, h: env.Router(venue.NewHandler(svc, env.Guard)), bus: bus, owner: owner, admin: admin, master: master}
}

func (f *planFixture) do(t *testing.T, method, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return apitest.Do(t, f.h, apitest.Request{Method: method, Path: "/api/v1/venues/current/service-plan", Body: body, Token: token})
}

func (f *planFixture) stored(t *testing.T) domain.Plan {
	t.Helper()
	p, err := venue.NewRepository().GetPlan(t.Context(), f.env.Pool, f.env.Seed.VenueID)
	require.NoError(t, err)
	return p
}

// twelveMinuteShakes is the change of the slice 5 acceptance criterion: shake every 12 minutes, not 15.
func twelveMinuteShakes() domain.Plan {
	p := domain.DefaultPlan()
	r := 720
	p.Steps[1].OffsetSec = 720
	p.Steps[1].RepeatEverySec = &r
	return p
}

func TestOwnerAndAdminReadThePlanAndAMasterIsRefused(t *testing.T) {
	f := setupPlan(t)
	for _, token := range []string{f.owner, f.admin} {
		rec := f.do(t, http.MethodGet, token, nil)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, domain.DefaultPlan(), apitest.Decode[domain.Plan](t, rec))
	}
	apitest.RequireError(t, f.do(t, http.MethodGet, f.master, nil), http.StatusForbidden, "forbidden")
}

func TestSavingThePlanStoresItAndTellsEveryHallAfterTheCommit(t *testing.T) {
	f := setupPlan(t)
	want := twelveMinuteShakes()

	rec := f.do(t, http.MethodPut, f.admin, want)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, want, apitest.Decode[domain.Plan](t, rec))
	require.Equal(t, want, f.stored(t))

	msgs := f.bus.take()
	halls := map[string]bool{}
	for _, m := range msgs {
		require.Equal(t, realtime.TypePlanUpdated, m.eventType)
		require.Equal(t, f.env.Seed.VenueID, m.venueID)
		var data realtime.PlanUpdatedData
		require.NoError(t, json.Unmarshal(m.raw, &data))
		require.Equal(t, want, data.Plan)
		var saved domain.Plan
		require.NoError(t, json.Unmarshal(m.savedPlan, &saved))
		require.Equal(t, want, saved, "plan.updated left before the commit")
		halls[m.hallID] = true
	}
	require.Equal(t, map[string]bool{f.env.Seed.Halls[seed.MainHall]: true, f.env.Seed.Halls[seed.VIPHall]: true}, halls,
		"one plan.updated per hall room of the venue")
	require.Len(t, msgs, 2)
}

func TestSavingTheSamePlanTwiceGivesTheSamePlan(t *testing.T) {
	f := setupPlan(t)
	want := twelveMinuteShakes()
	for range 2 {
		rec := f.do(t, http.MethodPut, f.owner, want)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, want, apitest.Decode[domain.Plan](t, rec))
	}
	require.Equal(t, want, f.stored(t))
	require.Len(t, f.bus.take(), 4, "each save publishes to both halls, the repeat too")
}

func TestSavingTrimsTitlesAndDropsANullRepeat(t *testing.T) {
	f := setupPlan(t)
	body := map[string]any{
		"version": 1,
		"steps": []map[string]any{
			{"kind": "check", "title": "  Проверьте кальян  ", "offset_sec": 300, "repeat_every_sec": nil},
			{"kind": "expire", "title": "Кальян отработал ресурс", "offset_sec": 4800},
		},
		"warn_before_sec": 60, "grace_sec": 120, "missed_after_sec": 600, "escalate_after_sec": 180, "push_repeat_sec": 120, "push_max_attempts": 3,
	}
	rec := f.do(t, http.MethodPut, f.owner, body)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.NotContains(t, rec.Body.String(), "repeat_every_sec")
	got := apitest.Decode[domain.Plan](t, rec)
	require.Equal(t, "Проверьте кальян", got.Steps[0].Title)
	require.Equal(t, got, f.stored(t))
}

func TestSavingAPlanOutsideTheLimitsNamesTheReasonAndTheField(t *testing.T) {
	f := setupPlan(t)
	cases := []struct {
		name          string
		mutate        func(p *domain.Plan)
		reason, field string
	}{
		{"missed after more than an hour", func(p *domain.Plan) { p.MissedAfterSec = 3601 }, "missed_after_range", "missed_after_sec"},
		{"a push repeat of zero", func(p *domain.Plan) { p.PushRepeatSec = 0 }, "push_repeat_range", "push_repeat_sec"},
		{"a blank title", func(p *domain.Plan) { p.Steps[2].Title = "  " }, "step_title_length", "steps[2].title"},
		{"a step after the expire", func(p *domain.Plan) { p.Steps[3].OffsetSec = 5000 }, "expire_not_last", "steps[3].offset_sec"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := domain.DefaultPlan()
			tc.mutate(&p)
			body := apitest.RequireError(t, f.do(t, http.MethodPut, f.owner, p), http.StatusUnprocessableEntity, "plan_invalid")
			require.Equal(t, map[string]any{"reason": tc.reason, "field": tc.field}, body.Error.Details)
		})
	}
	require.Equal(t, domain.DefaultPlan(), f.stored(t), "a refused plan changes nothing")
	require.Empty(t, f.bus.take(), "a refused plan publishes nothing")
}

func TestSavingRefusesAnotherVersionAndUnknownFieldsAsValidation(t *testing.T) {
	f := setupPlan(t)
	p := domain.DefaultPlan()
	p.Version = 2
	p.GraceSec = 1 // also broken, but the version is checked first
	body := apitest.RequireError(t, f.do(t, http.MethodPut, f.owner, p), http.StatusBadRequest, "validation_failed")
	require.Equal(t, map[string]any{"fields": map[string]any{"version": "format"}}, body.Error.Details)

	raw := `{"version":1,"steps":[{"kind":"expire","title":"Конец","offset_sec":4800,"color":"red"}],` +
		`"warn_before_sec":60,"grace_sec":120,"missed_after_sec":600,"push_repeat_sec":120,"push_max_attempts":3}`
	rec := apitest.Do(t, f.h, apitest.Request{Method: http.MethodPut, Path: "/api/v1/venues/current/service-plan", RawBody: raw, Token: f.owner})
	body = apitest.RequireError(t, rec, http.StatusBadRequest, "validation_failed")
	require.Contains(t, body.Error.Details["fields"], "body")
	require.Empty(t, f.bus.take())
}

func TestAMasterCannotSaveThePlan(t *testing.T) {
	f := setupPlan(t)
	apitest.RequireError(t, f.do(t, http.MethodPut, f.master, twelveMinuteShakes()), http.StatusForbidden, "forbidden")
	require.Equal(t, domain.DefaultPlan(), f.stored(t))
	require.Empty(t, f.bus.take())
}

// Contract test against contracts/fixtures: the plan answers, the plan_invalid body and the
// plan.updated payload have the shape the client decoders read.
func TestPlanAnswersMatchTheContractFixtures(t *testing.T) {
	f := setupPlan(t)
	raw, err := os.ReadFile("../../../contracts/fixtures/settings.json")
	require.NoError(t, err)
	var fx map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &fx))

	rec := f.do(t, http.MethodGet, f.owner, nil)
	require.Equal(t, http.StatusOK, rec.Code)
	httpxtest.RequireSameShape(t, fx["plan"], rec.Body.Bytes())

	rec = f.do(t, http.MethodPut, f.owner, twelveMinuteShakes())
	require.Equal(t, http.StatusOK, rec.Code)
	httpxtest.RequireSameShape(t, fx["plan"], rec.Body.Bytes())

	broken := domain.DefaultPlan()
	broken.MissedAfterSec = 3601
	rec = f.do(t, http.MethodPut, f.owner, broken)
	require.Equal(t, http.StatusUnprocessableEntity, rec.Code)
	httpxtest.RequireSameShape(t, fx["plan_invalid"], rec.Body.Bytes())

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
	msgs := f.bus.take()
	require.NotEmpty(t, msgs)
	for _, e := range ws.Envelopes {
		if e.Envelope.Type == realtime.TypePlanUpdated {
			for _, m := range msgs {
				httpxtest.RequireSameShape(t, e.Envelope.Data, m.raw)
			}
			return
		}
	}
	t.Fatal("ws_events.json has no plan.updated")
}
