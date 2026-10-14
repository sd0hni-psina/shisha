package domain_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
)

var refreshRotatedAt = time.Date(2026, 10, 14, 12, 0, 0, 0, time.UTC)

func TestWithinRefreshGrace(t *testing.T) {
	cases := []struct {
		name string
		at   time.Time
		want bool
	}{
		{name: "the instant of rotation itself is inside the window", at: refreshRotatedAt, want: true},
		{name: "a retry well inside 60 seconds is inside the window", at: refreshRotatedAt.Add(30 * time.Second), want: true},
		{name: "a retry at exactly 60 seconds is still inside the window", at: refreshRotatedAt.Add(60 * time.Second), want: true},
		{name: "a retry one second past 60 seconds is outside the window", at: refreshRotatedAt.Add(61 * time.Second), want: false},
		{name: "a retry long after rotation is outside the window", at: refreshRotatedAt.Add(time.Hour), want: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, domain.WithinRefreshGrace(refreshRotatedAt, tc.at))
		})
	}
}
