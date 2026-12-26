package domain_test

import (
	"encoding/json"
	"sort"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
)

func keysOf(t *testing.T, v any) []string {
	t.Helper()
	raw, err := json.Marshal(v)
	require.NoError(t, err)
	var m map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &m))
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func sorted(keys ...string) []string {
	sort.Strings(keys)
	return keys
}

// Key sets copied from tech.md §11. A renamed or missing field fails here before it reaches a client.
func TestWireTypesHaveTheKeysOfTheSpec(t *testing.T) {
	cases := []struct {
		name string
		v    any
		want []string
	}{
		{"Staff", domain.Staff{}, sorted("id", "venue_id", "display_name", "role", "theme", "blocked", "confirmed", "merged_into", "merged_into_name", "on_shift", "shift_started_at")},
		{"Venue", domain.Venue{}, sorted("id", "name", "join_code", "timezone")},
		{"Hall", domain.Hall{}, sorted("id", "venue_id", "name", "field_w", "field_h", "sort_order")},
		{"Me", domain.Me{}, sorted("staff", "venue", "halls")},
		{"HallObject", domain.HallObject{}, sorted("id", "hall_id", "kind", "label", "shape", "x", "y", "w", "h", "rotation", "seats")},
		{"ServiceEvent", domain.ServiceEvent{}, sorted("id", "hookah_id", "seq", "kind", "title", "due_at", "state",
			"claimed_by", "claimed_by_name", "claimed_at", "confirmed_by", "confirmed_by_name", "confirmed_at", "confirmed_early")},
		{"Hookah", domain.Hookah{}, sorted("id", "object_id", "hall_id", "state", "started_at", "expires_at", "finished_at",
			"started_by", "started_by_name", "started_offset_sec", "status", "warn_before_sec", "grace_sec", "events")},
		{"TransferInput", domain.TransferInput{}, sorted("to_object_id")},
		{"FinishInput", domain.FinishInput{}, sorted("reason")},
		{"HallState", domain.HallState{}, sorted("server_time", "hall", "plan", "objects", "hookahs", "staff_online")},
		{"Plan", domain.Plan{}, sorted("version", "steps", "warn_before_sec", "grace_sec", "missed_after_sec", "escalate_after_sec", "push_repeat_sec", "push_max_attempts")},
		{"AccountSession", domain.AccountSession{}, sorted("access_token", "venue")},
		{"JoinSession", domain.JoinSession{}, sorted("access_token", "venue", "halls")},
		{"AccessToken", domain.AccessToken{}, sorted("access_token")},
		{"JoinCode", domain.JoinCode{}, sorted("join_code")},
		{"PushSubscriptionInput", domain.PushSubscriptionInput{}, sorted("endpoint", "keys", "standalone")},
		{"PushState", domain.PushState{}, sorted("subscribed", "last_sent_at")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, keysOf(t, tc.v))
		})
	}
}

func TestJoinSessionEncodesNoHallsAsAnEmptyList(t *testing.T) {
	raw, err := json.Marshal(domain.JoinSession{})
	require.NoError(t, err)
	require.Contains(t, string(raw), `"halls":[]`)
}

func TestEmptyListsEncodeAsArraysAndNullableFieldsAsNull(t *testing.T) {
	raw, err := json.Marshal(domain.HallState{ServerTime: time.Unix(0, 0).UTC(), Hookahs: []domain.Hookah{{}}})
	require.NoError(t, err)
	var m map[string]any
	require.NoError(t, json.Unmarshal(raw, &m))
	require.Equal(t, []any{}, m["objects"])
	require.Equal(t, []any{}, m["staff_online"])
	hookahs, ok := m["hookahs"].([]any)
	require.True(t, ok)
	hookah, ok := hookahs[0].(map[string]any)
	require.True(t, ok)
	require.Equal(t, []any{}, hookah["events"])
	require.Contains(t, hookah, "finished_at")
	require.Nil(t, hookah["finished_at"])

	raw, err = json.Marshal(domain.Me{})
	require.NoError(t, err)
	require.Contains(t, string(raw), `"halls":[]`)
}

func TestPlanStepOmitsAbsentRepeat(t *testing.T) {
	require.Equal(t, sorted("kind", "title", "offset_sec"), keysOf(t, domain.PlanStep{}))
}
