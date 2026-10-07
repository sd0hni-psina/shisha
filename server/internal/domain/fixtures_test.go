package domain_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
)

// The same JSON files drive src/domain tests in the client, so both implementations agree.
const fixturesDir = "../../../contracts/fixtures"

func readFixture(t *testing.T, name string, dst any) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(fixturesDir, name))
	require.NoError(t, err)
	dec := json.NewDecoder(bytesReader(raw))
	dec.DisallowUnknownFields()
	require.NoError(t, dec.Decode(dst), "fixture %s does not match its format", name)
}

type planCase struct {
	Name      string      `json:"name"`
	StartedAt time.Time   `json:"started_at"`
	Plan      domain.Plan `json:"plan"`
	Expected  []struct {
		Seq   int              `json:"seq"`
		Kind  domain.EventKind `json:"kind"`
		Title string           `json:"title"`
		DueAt time.Time        `json:"due_at"`
	} `json:"expected"`
}

func TestMaterializePlanMatchesSharedFixture(t *testing.T) {
	var fx struct {
		Cases []planCase `json:"cases"`
	}
	readFixture(t, "plan_cases.json", &fx)
	require.NotEmpty(t, fx.Cases)

	for _, tc := range fx.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			got := domain.MaterializePlan(tc.Plan, tc.StartedAt)
			require.Len(t, got, len(tc.Expected))
			for i, want := range tc.Expected {
				require.Equal(t, want.Seq, got[i].Seq, "event %d seq", i)
				require.Equal(t, want.Kind, got[i].Kind, "event %d kind", i)
				require.Equal(t, want.Title, got[i].Title, "event %d title", i)
				require.Truef(t, want.DueAt.Equal(got[i].DueAt), "event %d due_at: want %s, got %s", i, want.DueAt, got[i].DueAt)
			}
		})
	}
}

type planInvalidCase struct {
	Name     string      `json:"name"`
	Plan     domain.Plan `json:"plan"`
	Expected *struct {
		Reason string `json:"reason"`
		Field  string `json:"field"`
	} `json:"expected"`
}

// tech.md §7 v8: one reason and one field per broken plan, the same pair src/domain/plan.ts gives.
func TestValidatePlanMatchesSharedFixture(t *testing.T) {
	var fx struct {
		Cases []planInvalidCase `json:"cases"`
	}
	readFixture(t, "plan_invalid_cases.json", &fx)
	require.NotEmpty(t, fx.Cases)

	for _, tc := range fx.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			err := domain.ValidatePlan(tc.Plan)
			if tc.Expected == nil {
				require.NoError(t, err)
				return
			}
			var pe *domain.PlanError
			require.ErrorAs(t, err, &pe)
			require.ErrorIs(t, err, domain.ErrPlanInvalid)
			require.Equal(t, tc.Expected.Reason, pe.Reason)
			require.Equal(t, tc.Expected.Field, pe.Field)
		})
	}
}

type statusCase struct {
	Name          string    `json:"name"`
	Now           time.Time `json:"now"`
	WarnBeforeSec int       `json:"warn_before_sec"`
	GraceSec      int       `json:"grace_sec"`
	Hookah        *struct {
		State  domain.HookahState `json:"state"`
		Events []struct {
			State domain.EventState `json:"state"`
			DueAt time.Time         `json:"due_at"`
		} `json:"events"`
	} `json:"hookah"`
	Expected domain.Status `json:"expected"`
}

func TestTableStatusMatchesSharedFixture(t *testing.T) {
	var fx struct {
		Cases []statusCase `json:"cases"`
	}
	readFixture(t, "status_cases.json", &fx)
	require.NotEmpty(t, fx.Cases)

	for _, tc := range fx.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			in := domain.StatusInput{
				Now:        tc.Now,
				WarnBefore: time.Duration(tc.WarnBeforeSec) * time.Second,
				Grace:      time.Duration(tc.GraceSec) * time.Second,
			}
			if tc.Hookah != nil {
				h := &domain.StatusHookah{State: tc.Hookah.State}
				for _, e := range tc.Hookah.Events {
					h.Events = append(h.Events, domain.StatusEvent{State: e.State, DueAt: e.DueAt})
				}
				in.Hookah = h
			}
			require.Equal(t, tc.Expected, domain.TableStatus(in))
		})
	}
}
