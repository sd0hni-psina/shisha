package domain_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"pgregory.net/rapid"

	"shisha/server/internal/domain"
)

func ptr[T any](v T) *T { return &v }

// fieldsOf returns details.fields of a validation error, nil for no error.
func fieldsOf(t *testing.T, err error) map[string]string {
	t.Helper()
	if err == nil {
		return nil
	}
	ve := &domain.ValidationError{}
	require.ErrorAs(t, err, &ve)
	require.ErrorIs(t, err, domain.ErrValidation)
	return ve.Fields
}

var hall160 = domain.Hall{ID: "hall-1", VenueID: "venue-1", Name: "Зал у окна", FieldW: 160, FieldH: 100}

func hallInput(name string, w, h, sort int) domain.HallInput {
	return domain.HallInput{Name: &name, FieldW: &w, FieldH: &h, SortOrder: &sort}
}

// tech.md §17 slice 2: the admin creates a 160×100 hall; §8 v5 limits.
func TestNewHall(t *testing.T) {
	cases := []struct {
		name string
		in   domain.HallInput
		want map[string]string
	}{
		{"a 160×100 hall passes", hallInput("Зал у окна", 160, 100, 0), nil},
		{"the smallest field passes", hallInput("Мини", 40, 40, 999), nil},
		{"the largest field passes", hallInput("Большой", 400, 400, 0), nil},
		{"a blank name is required", hallInput("   ", 160, 100, 0), map[string]string{"name": "required"}},
		{"a name of 41 letters is too long", hallInput(strings.Repeat("з", 41), 160, 100, 0), map[string]string{"name": "length"}},
		{"a field of 39 is out of range", hallInput("Зал", 39, 401, 0), map[string]string{"field_w": "range", "field_h": "range"}},
		{"a sort order of 1000 is out of range", hallInput("Зал", 160, 100, 1000), map[string]string{"sort_order": "range"}},
		{"a negative sort order is out of range", hallInput("Зал", 160, 100, -1), map[string]string{"sort_order": "range"}},
		{"every field is required", domain.HallInput{}, map[string]string{"name": "required", "field_w": "required", "field_h": "required", "sort_order": "required"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, err := domain.NewHall("venue-1", tc.in)
			require.Equal(t, tc.want, fieldsOf(t, err))
			if tc.want == nil {
				require.Equal(t, "venue-1", h.VenueID)
				require.Equal(t, strings.TrimSpace(*tc.in.Name), h.Name)
			}
		})
	}
}

func TestNewHallTrimsTheName(t *testing.T) {
	h, err := domain.NewHall("venue-1", hallInput("  VIP  ", 60, 60, 1))
	require.NoError(t, err)
	require.Equal(t, domain.Hall{VenueID: "venue-1", Name: "VIP", FieldW: 60, FieldH: 60, SortOrder: 1}, h)
}

func TestPatchHallChangesOnlyTheGivenFields(t *testing.T) {
	h, err := domain.PatchHall(hall160, domain.HallInput{FieldH: ptr(120)})
	require.NoError(t, err)
	want := hall160
	want.FieldH = 120
	require.Equal(t, want, h)

	_, err = domain.PatchHall(hall160, domain.HallInput{Name: ptr(" "), FieldW: ptr(401)})
	require.Equal(t, map[string]string{"name": "required", "field_w": "range"}, fieldsOf(t, err))

	require.True(t, domain.HallInput{}.Empty())
	require.False(t, domain.HallInput{SortOrder: ptr(0)}.Empty())
}

// tech.md §8 v5: shrinking the field must not leave a live object outside.
func TestCheckFieldHolds(t *testing.T) {
	objects := []domain.HallObject{
		{Label: "1", X: 150, Y: 10, W: 10, H: 6},
		{Label: "2", X: 10, Y: 90, W: 8, H: 10},
	}
	require.NoError(t, domain.CheckFieldHolds(hall160, objects), "objects touching the edge fit")

	smaller := hall160
	smaller.FieldW, smaller.FieldH = 159, 99
	require.Equal(t, map[string]string{"field_w": "range", "field_h": "range"}, fieldsOf(t, domain.CheckFieldHolds(smaller, objects)))

	require.NoError(t, domain.CheckFieldHolds(smaller, nil), "an empty hall shrinks freely")
}

func tableInput(label string, x, y, w, h int) domain.ObjectInput {
	return domain.ObjectInput{
		Kind: ptr(domain.ObjectTable), Label: &label, Shape: ptr(domain.ShapeRect),
		X: &x, Y: &y, W: &w, H: &h, Rotation: ptr(0), Seats: ptr(4),
	}
}

// tech.md §8 v5 object rules; §17 slice 2: a partition needs no label.
func TestNewObject(t *testing.T) {
	partition := tableInput("", 98, 34, 2, 60)
	partition.Kind = ptr(domain.ObjectPartition)
	partition.Seats = ptr(0)
	bar := tableInput("Б1", 6, 6, 16, 8)
	bar.Kind = ptr(domain.ObjectBarSeat)
	rotated := tableInput("12", 152, 92, 8, 8)
	rotated.Rotation = ptr(45)
	with := func(in domain.ObjectInput, edit func(*domain.ObjectInput)) domain.ObjectInput {
		edit(&in)
		return in
	}

	cases := []struct {
		name string
		in   domain.ObjectInput
		want map[string]string
	}{
		{"a table inside the field passes", tableInput("15", 20, 30, 8, 6), nil},
		{"a bar seat passes", bar, nil},
		{"a partition without a label passes", partition, nil},
		{"a table at the far corner passes", tableInput("18", 152, 94, 8, 6), nil},
		{"a rotated table checks its unrotated box", rotated, nil},
		{"a table without a label is required", tableInput("  ", 20, 30, 8, 6), map[string]string{"label": "required"}},
		{"a bar seat without a label is required", with(bar, func(in *domain.ObjectInput) { in.Label = ptr("") }), map[string]string{"label": "required"}},
		{"a label of 9 characters is too long", tableInput("Стол-1234", 20, 30, 8, 6), map[string]string{"label": "length"}},
		{"a partition label of 9 characters is too long", with(partition, func(in *domain.ObjectInput) { in.Label = ptr("123456789") }), map[string]string{"label": "length"}},
		{"a table past the right edge is out of range", tableInput("18", 153, 94, 8, 6), map[string]string{"x": "range"}},
		{"a table past the bottom edge is out of range", tableInput("18", 152, 95, 8, 6), map[string]string{"y": "range"}},
		{"a negative coordinate is out of range", tableInput("1", -1, -1, 8, 6), map[string]string{"x": "range", "y": "range"}},
		{"sizes of 0 and 61 are out of range", tableInput("1", 0, 0, 0, 61), map[string]string{"w": "range", "h": "range"}},
		{"a size of 60 passes", tableInput("1", 0, 0, 60, 60), nil},
		{"a rotation of 360 is out of range", with(tableInput("1", 0, 0, 8, 6), func(in *domain.ObjectInput) { in.Rotation = ptr(360) }), map[string]string{"rotation": "range"}},
		{"31 seats are out of range", with(tableInput("1", 0, 0, 8, 6), func(in *domain.ObjectInput) { in.Seats = ptr(31) }), map[string]string{"seats": "range"}},
		{"an unknown kind is malformed", with(tableInput("1", 0, 0, 8, 6), func(in *domain.ObjectInput) { in.Kind = ptr(domain.ObjectKind("sofa")) }), map[string]string{"kind": "format"}},
		{"an unknown shape is malformed", with(tableInput("1", 0, 0, 8, 6), func(in *domain.ObjectInput) { in.Shape = ptr(domain.Shape("star")) }), map[string]string{"shape": "format"}},
		{
			"every field is required", domain.ObjectInput{},
			map[string]string{"kind": "required", "label": "required", "shape": "required", "x": "required", "y": "required", "w": "required", "h": "required", "rotation": "required", "seats": "required"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			o, err := domain.NewObject(hall160, tc.in)
			require.Equal(t, tc.want, fieldsOf(t, err))
			if tc.want == nil {
				require.Equal(t, hall160.ID, o.HallID)
				require.Equal(t, *tc.in.Kind, o.Kind)
			}
		})
	}
}

func TestNewObjectTrimsTheLabel(t *testing.T) {
	o, err := domain.NewObject(hall160, tableInput(" 15 ", 20, 30, 8, 6))
	require.NoError(t, err)
	require.Equal(t, domain.HallObject{HallID: "hall-1", Kind: domain.ObjectTable, Label: "15", Shape: domain.ShapeRect, X: 20, Y: 30, W: 8, H: 6, Seats: 4}, o)
}

func TestPatchObject(t *testing.T) {
	table := domain.HallObject{ID: "o1", HallID: "hall-1", Kind: domain.ObjectTable, Label: "7", Shape: domain.ShapeRect, X: 40, Y: 42, W: 10, H: 6, Seats: 4}

	t.Run("only the given fields change", func(t *testing.T) {
		got, err := domain.PatchObject(table, hall160, domain.ObjectPatch{Label: ptr(" 22 "), Shape: ptr(domain.ShapeCircle), Seats: ptr(6)})
		require.NoError(t, err)
		want := table
		want.Label, want.Shape, want.Seats = "22", domain.ShapeCircle, 6
		require.Equal(t, want, got)
	})
	t.Run("a wider object must still fit the field", func(t *testing.T) {
		_, err := domain.PatchObject(table, hall160, domain.ObjectPatch{X: ptr(120), W: ptr(41)})
		require.Equal(t, map[string]string{"x": "range"}, fieldsOf(t, err))
	})
	t.Run("a table label cannot be cleared", func(t *testing.T) {
		_, err := domain.PatchObject(table, hall160, domain.ObjectPatch{Label: ptr("")})
		require.Equal(t, map[string]string{"label": "required"}, fieldsOf(t, err))
	})
	t.Run("an empty patch is empty", func(t *testing.T) {
		require.True(t, domain.ObjectPatch{}.Empty())
		require.False(t, domain.ObjectPatch{Rotation: ptr(0)}.Empty())
	})
}

func geometry(id string, x, y, w, h, rotation int) domain.ObjectGeometry {
	return domain.ObjectGeometry{ID: id, X: &x, Y: &y, W: &w, H: &h, Rotation: &rotation}
}

// tech.md §8 v5: the batch after a drag is checked as a whole before anything is written.
func TestCheckLayout(t *testing.T) {
	cases := []struct {
		name string
		in   domain.LayoutInput
		want map[string]string
	}{
		{"an empty batch passes", domain.LayoutInput{Objects: []domain.ObjectGeometry{}}, nil},
		{"a missing list is required", domain.LayoutInput{}, map[string]string{"objects": "required"}},
		{"two objects pass", domain.LayoutInput{Objects: []domain.ObjectGeometry{geometry("a", 1, 2, 8, 6, 0), geometry("b", 3, 4, 8, 6, 90)}}, nil},
		{"a repeated id is taken", domain.LayoutInput{Objects: []domain.ObjectGeometry{geometry("a", 1, 2, 8, 6, 0), geometry("a", 3, 4, 8, 6, 0)}}, map[string]string{"objects[1].id": "taken"}},
		{"a missing id is required", domain.LayoutInput{Objects: []domain.ObjectGeometry{geometry("", 1, 2, 8, 6, 0)}}, map[string]string{"objects[0].id": "required"}},
		{
			"missing numbers are required", domain.LayoutInput{Objects: []domain.ObjectGeometry{{ID: "a"}}},
			map[string]string{"objects[0].x": "required", "objects[0].y": "required", "objects[0].w": "required", "objects[0].h": "required", "objects[0].rotation": "required"},
		},
		{"a rotation off the range is out of range", domain.LayoutInput{Objects: []domain.ObjectGeometry{geometry("a", 1, 2, 8, 6, 375)}}, map[string]string{"objects[0].rotation": "range"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, fieldsOf(t, domain.CheckLayout(tc.in)))
		})
	}
}

func TestApplyLayout(t *testing.T) {
	current := []domain.HallObject{
		{ID: "a", Kind: domain.ObjectTable, Label: "1", Shape: domain.ShapeRect, X: 8, Y: 24, W: 8, H: 6, Seats: 4},
		{ID: "b", Kind: domain.ObjectPartition, Shape: domain.ShapeRect, X: 58, Y: 4, W: 2, H: 30},
	}

	t.Run("moves every object and keeps the rest of it", func(t *testing.T) {
		in := domain.LayoutInput{Objects: []domain.ObjectGeometry{geometry("a", 10, 20, 9, 9, 30), geometry("b", 60, 0, 30, 2, 0)}}
		got, err := domain.ApplyLayout(hall160, current, in)
		require.NoError(t, err)
		require.Equal(t, domain.HallObject{ID: "a", Kind: domain.ObjectTable, Label: "1", Shape: domain.ShapeRect, X: 10, Y: 20, W: 9, H: 9, Rotation: 30, Seats: 4}, got[0])
		require.Equal(t, domain.HallObject{ID: "b", Kind: domain.ObjectPartition, Shape: domain.ShapeRect, X: 60, Y: 0, W: 30, H: 2}, got[1])
	})
	t.Run("an object past the edge fails the whole batch", func(t *testing.T) {
		in := domain.LayoutInput{Objects: []domain.ObjectGeometry{geometry("a", 10, 20, 8, 6, 0), geometry("b", 131, 0, 30, 2, 0)}}
		got, err := domain.ApplyLayout(hall160, current, in)
		require.Nil(t, got)
		require.Equal(t, map[string]string{"objects[1].x": "range"}, fieldsOf(t, err))
	})
	t.Run("a length mismatch is a programming error", func(t *testing.T) {
		_, err := domain.ApplyLayout(hall160, current[:1], domain.LayoutInput{Objects: []domain.ObjectGeometry{}})
		require.Error(t, err)
		require.NotErrorIs(t, err, domain.ErrValidation)
	})
}

func TestOnlyOwnerAndAdminEditTheLayout(t *testing.T) {
	require.True(t, domain.RoleOwner.EditsLayout())
	require.True(t, domain.RoleAdmin.EditsLayout())
	require.False(t, domain.RoleMaster.EditsLayout())
}

// Any object NewObject accepts lies inside the field, and any valid object inside the field is accepted.
func TestNewObjectAcceptsExactlyTheObjectsInsideTheField(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		hall := domain.Hall{ID: "h", FieldW: rapid.IntRange(domain.FieldSizeMin, domain.FieldSizeMax).Draw(t, "field_w"), FieldH: rapid.IntRange(domain.FieldSizeMin, domain.FieldSizeMax).Draw(t, "field_h")}
		w := rapid.IntRange(domain.ObjectSizeMin, domain.ObjectSizeMax).Draw(t, "w")
		h := rapid.IntRange(domain.ObjectSizeMin, domain.ObjectSizeMax).Draw(t, "h")
		x := rapid.IntRange(-10, hall.FieldW+10).Draw(t, "x")
		y := rapid.IntRange(-10, hall.FieldH+10).Draw(t, "y")
		in := tableInput("1", x, y, w, h)
		in.Rotation = ptr(rapid.IntRange(0, domain.RotationMax).Draw(t, "rotation"))

		_, err := domain.NewObject(hall, in)
		inside := x >= 0 && y >= 0 && x+w <= hall.FieldW && y+h <= hall.FieldH
		if inside != (err == nil) {
			t.Fatalf("inside=%v but err=%v", inside, err)
		}
	})
}
