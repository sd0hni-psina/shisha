package domain_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"shisha/server/internal/domain"
)

// Limits of tech.md §8 v4.
func TestFieldChecks(t *testing.T) {
	cases := []struct {
		name       string
		check      func(f domain.Fields) string
		wantValue  string
		wantReason string
	}{
		{"a name is trimmed", func(f domain.Fields) string { return f.DisplayName("n", "  Ерлан ") }, "Ерлан", ""},
		{"an empty name is required", func(f domain.Fields) string { return f.DisplayName("n", "   ") }, "", domain.ReasonRequired},
		{"a name of 40 Cyrillic letters fits", func(f domain.Fields) string { return f.DisplayName("n", strings.Repeat("ж", 40)) }, strings.Repeat("ж", 40), ""},
		{"a name of 41 letters is too long", func(f domain.Fields) string { return f.DisplayName("n", strings.Repeat("ж", 41)) }, "", domain.ReasonLength},
		{"a venue name of 80 letters fits", func(f domain.Fields) string { return f.VenueName("n", strings.Repeat("я", 80)) }, strings.Repeat("я", 80), ""},
		{"a venue name of 81 letters is too long", func(f domain.Fields) string { return f.VenueName("n", strings.Repeat("я", 81)) }, "", domain.ReasonLength},
		{"an email is trimmed", func(f domain.Fields) string { return f.Email("n", " owner@example.kz ") }, "owner@example.kz", ""},
		{"an email without @ is malformed", func(f domain.Fields) string { return f.Email("n", "owner.example.kz") }, "", domain.ReasonFormat},
		{"an email starting with @ is malformed", func(f domain.Fields) string { return f.Email("n", "@example.kz") }, "", domain.ReasonFormat},
		{"an email ending with @ is malformed", func(f domain.Fields) string { return f.Email("n", "owner@") }, "", domain.ReasonFormat},
		{"an empty email is required", func(f domain.Fields) string { return f.Email("n", "") }, "", domain.ReasonRequired},
		{"an email over 254 characters is too long", func(f domain.Fields) string { return f.Email("n", strings.Repeat("a", 250)+"@b.kz") }, "", domain.ReasonLength},
		{"a password of 8 characters fits", func(f domain.Fields) string { return f.Password("n", "12345678") }, "12345678", ""},
		{"a password keeps its spaces", func(f domain.Fields) string { return f.Password("n", " 1234567 ") }, " 1234567 ", ""},
		{"a password of 7 characters is too short", func(f domain.Fields) string { return f.Password("n", "1234567") }, "", domain.ReasonLength},
		{"a password of 129 characters is too long", func(f domain.Fields) string { return f.Password("n", strings.Repeat("p", 129)) }, "", domain.ReasonLength},
		{"an empty password is required", func(f domain.Fields) string { return f.Password("n", "") }, "", domain.ReasonRequired},
		{"a code of four digits passes", func(f domain.Fields) string { return f.JoinCode("n", "0481") }, "0481", ""},
		{"a code of three digits is malformed", func(f domain.Fields) string { return f.JoinCode("n", "481") }, "", domain.ReasonFormat},
		{"a code with a letter is malformed", func(f domain.Fields) string { return f.JoinCode("n", "48a5") }, "", domain.ReasonFormat},
		{"a code of non-ASCII digits is malformed", func(f domain.Fields) string { return f.JoinCode("n", "٤٨١٥") }, "", domain.ReasonFormat},
		{"an empty code is required", func(f domain.Fields) string { return f.JoinCode("n", "") }, "", domain.ReasonRequired},
		{"a UUID device id passes", func(f domain.Fields) string { return f.DeviceID("n", "0f4b9c2d-1e3a-4b5c-8d6e-7f8091a2b3c4") }, "0f4b9c2d-1e3a-4b5c-8d6e-7f8091a2b3c4", ""},
		{"a device id of 7 characters is malformed", func(f domain.Fields) string { return f.DeviceID("n", "abcdefg") }, "", domain.ReasonFormat},
		{"a device id of 65 characters is malformed", func(f domain.Fields) string { return f.DeviceID("n", strings.Repeat("a", 65)) }, "", domain.ReasonFormat},
		{"a device id with a space is malformed", func(f domain.Fields) string { return f.DeviceID("n", "abc defgh") }, "", domain.ReasonFormat},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := domain.Fields{}
			got := tc.check(f)
			if tc.wantReason == "" {
				require.Equal(t, tc.wantValue, got)
				require.NoError(t, f.Err())
				return
			}
			require.Equal(t, tc.wantReason, f["n"])
			var ve *domain.ValidationError
			require.True(t, errors.As(f.Err(), &ve))
			require.ErrorIs(t, f.Err(), domain.ErrValidation)
			require.Equal(t, map[string]string{"n": tc.wantReason}, ve.Fields)
		})
	}
}
