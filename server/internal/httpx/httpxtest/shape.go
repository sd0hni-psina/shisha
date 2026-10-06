// Package httpxtest holds helpers for contract tests of HTTP and WS payloads.
package httpxtest

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"
)

// Shape describes a JSON document by its keys and value kinds, recursively, ignoring the values:
// ids and timestamps differ between a fixture and a live response, the contract does not.
// An array is described by its first element; an empty array matches any array.
func Shape(t testing.TB, raw []byte) any {
	t.Helper()
	var v any
	require.NoError(t, json.Unmarshal(raw, &v))
	return shape(v)
}

func shape(v any) any {
	switch x := v.(type) {
	case map[string]any:
		out := map[string]any{}
		for k, val := range x {
			out[k] = shape(val)
		}
		return out
	case []any:
		if len(x) == 0 {
			return []any{}
		}
		return []any{shape(x[0])}
	case nil:
		return "null"
	default:
		return fmt.Sprintf("%T", x)
	}
}

// RequireSameShape fails when got has other keys or value kinds than want.
func RequireSameShape(t testing.TB, want, got []byte) {
	t.Helper()
	require.Equal(t, Shape(t, want), Shape(t, got), "JSON shape differs from the contract fixture")
}
