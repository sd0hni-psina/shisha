package venue_test

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"

	"shisha/server/internal/apitest"
	"shisha/server/internal/domain"
	"shisha/server/internal/store"
	"shisha/server/internal/venue"
	"shisha/server/seed"
)

// codes replays the given codes in order, as a stand-in for the random draw.
func codes(list ...string) func() (string, error) {
	return func() (string, error) {
		if len(list) == 0 {
			return "", errors.New("no more codes")
		}
		c := list[0]
		list = list[1:]
		return c, nil
	}
}

func ownerAccount(t *testing.T, env *apitest.Env) string {
	t.Helper()
	var id string
	require.NoError(t, env.Pool.QueryRow(t.Context(), `select owner_id from venues where id = $1`, env.Seed.VenueID).Scan(&id))
	return id
}

// tech.md §7 v4: a code another venue holds is skipped, the venue gets the default plan.
func TestCreateSkipsATakenCodeAndUsesTheDefaultPlan(t *testing.T) {
	env := apitest.New(t)
	svc := venue.NewService(env.Pool, venue.NewRepository(), env.Clock.Now)
	svc.SetCodes(codes(seed.JoinCode, "0042"))

	var created domain.Venue
	err := store.WithTx(t.Context(), env.Pool, func(tx pgx.Tx) error {
		var err error
		created, err = svc.Create(t.Context(), tx, ownerAccount(t, env), "Вторая точка")
		return err
	})
	require.NoError(t, err)
	require.Equal(t, "0042", created.JoinCode, "leading zeros are kept")
	require.Equal(t, "Asia/Atyrau", created.Timezone)

	plan, err := venue.NewRepository().GetPlan(t.Context(), env.Pool, created.ID)
	require.NoError(t, err)
	require.Equal(t, domain.DefaultPlan(), plan)
}

func TestCreateGivesUpWhenEveryDrawCollides(t *testing.T) {
	env := apitest.New(t)
	svc := venue.NewService(env.Pool, venue.NewRepository(), env.Clock.Now)
	taken := make([]string, 25)
	for i := range taken {
		taken[i] = seed.JoinCode
	}
	svc.SetCodes(codes(taken...))
	err := store.WithTx(t.Context(), env.Pool, func(tx pgx.Tx) error {
		_, err := svc.Create(t.Context(), tx, ownerAccount(t, env), "Вторая точка")
		return err
	})
	require.Error(t, err)
}

func rotateAPI(t *testing.T, draws ...string) (*apitest.Env, http.Handler) {
	t.Helper()
	env := apitest.New(t)
	svc := venue.NewService(env.Pool, venue.NewRepository(), env.Clock.Now)
	if len(draws) > 0 {
		svc.SetCodes(codes(draws...))
	}
	return env, env.Router(venue.NewHandler(svc, env.Guard))
}

func rotate(t *testing.T, env *apitest.Env, h http.Handler, who string) *httptest.ResponseRecorder {
	t.Helper()
	token, _ := env.Login(t, who, "device-rotate")
	return apitest.Do(t, h, apitest.Request{Method: http.MethodPost, Path: "/api/v1/venues/current/rotate-code", Token: token})
}

// tech.md §7 v4: the owner gets a new code; the current code and codes of other venues are skipped,
// and the old code stops working at once.
func TestOwnerRotatesTheJoinCode(t *testing.T) {
	env, h := rotateAPI(t, seed.JoinCode, "1111", "7302")
	_, err := env.Pool.Exec(t.Context(), `
		insert into venues (owner_id, name, join_code, service_plan)
		select owner_id, 'Чужая', '1111', service_plan from venues where id = $1`, env.Seed.VenueID)
	require.NoError(t, err)

	rec := rotate(t, env, h, seed.Owner)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, domain.JoinCode{JoinCode: "7302"}, apitest.Decode[domain.JoinCode](t, rec))

	repo := venue.NewRepository()
	_, err = repo.GetByJoinCode(t.Context(), env.Pool, seed.JoinCode)
	require.ErrorIs(t, err, domain.ErrNotFound)
	v, err := repo.GetByJoinCode(t.Context(), env.Pool, "7302")
	require.NoError(t, err)
	require.Equal(t, env.Seed.VenueID, v.ID)
}

func TestOnlyTheOwnerRotatesTheCode(t *testing.T) {
	env, h := rotateAPI(t)
	_, err := env.Pool.Exec(t.Context(), `update staff set role = 'admin' where id = $1`, env.Seed.Staff["Айгерим"])
	require.NoError(t, err)

	for _, who := range []string{"Ерлан", "Айгерим"} {
		t.Run(who+" is forbidden", func(t *testing.T) {
			apitest.RequireError(t, rotate(t, env, h, who), http.StatusForbidden, "forbidden")
		})
	}
	v, err := venue.NewRepository().GetByID(t.Context(), env.Pool, env.Seed.VenueID)
	require.NoError(t, err)
	require.Equal(t, seed.JoinCode, v.JoinCode)

	rec := apitest.Do(t, h, apitest.Request{Method: http.MethodPost, Path: "/api/v1/venues/current/rotate-code"})
	apitest.RequireError(t, rec, http.StatusUnauthorized, "unauthorized")
}
