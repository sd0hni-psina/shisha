package domain

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

// Limits of halls and hall objects (tech.md §6 checks and §8 v5).
const (
	HallNameMax   = 40
	FieldSizeMin  = 40
	FieldSizeMax  = 400
	SortOrderMax  = 999
	LabelMax      = 8
	ObjectSizeMin = 1
	ObjectSizeMax = 60
	RotationMax   = 359
	SeatsMax      = 30
)

// EditsLayout reports whether the role may change halls and their objects (tech.md §8 v5).
func (r Role) EditsLayout() bool {
	return r == RoleOwner || r == RoleAdmin
}

// HallInput is the body of POST /halls, where every field is required, and of PATCH /halls/{id},
// where any subset is. Pointers tell a missing field from a zero.
type HallInput struct {
	Name      *string `json:"name"`
	FieldW    *int    `json:"field_w"`
	FieldH    *int    `json:"field_h"`
	SortOrder *int    `json:"sort_order"`
}

// Empty reports whether a PATCH body changes nothing.
func (in HallInput) Empty() bool {
	return in.Name == nil && in.FieldW == nil && in.FieldH == nil && in.SortOrder == nil
}

// NewHall checks a POST /halls body and returns the hall to insert.
func NewHall(venueID string, in HallInput) (Hall, error) {
	f := Fields{}
	h := Hall{
		VenueID:   venueID,
		Name:      f.HallName("name", deref(in.Name)),
		FieldW:    f.Int("field_w", in.FieldW, FieldSizeMin, FieldSizeMax),
		FieldH:    f.Int("field_h", in.FieldH, FieldSizeMin, FieldSizeMax),
		SortOrder: f.Int("sort_order", in.SortOrder, 0, SortOrderMax),
	}
	if err := f.Err(); err != nil {
		return Hall{}, err
	}
	return h, nil
}

// PatchHall applies a PATCH /halls body to h. Fields left out keep their value.
func PatchHall(h Hall, in HallInput) (Hall, error) {
	f := Fields{}
	if in.Name != nil {
		h.Name = f.HallName("name", *in.Name)
	}
	if in.FieldW != nil {
		h.FieldW = f.Int("field_w", in.FieldW, FieldSizeMin, FieldSizeMax)
	}
	if in.FieldH != nil {
		h.FieldH = f.Int("field_h", in.FieldH, FieldSizeMin, FieldSizeMax)
	}
	if in.SortOrder != nil {
		h.SortOrder = f.Int("sort_order", in.SortOrder, 0, SortOrderMax)
	}
	if err := f.Err(); err != nil {
		return Hall{}, err
	}
	return h, nil
}

// CheckFieldHolds refuses a field size that leaves a live object outside (tech.md §8 v5): shrinking
// the field must not hide a table the masters still serve.
func CheckFieldHolds(h Hall, objects []HallObject) error {
	f := Fields{}
	for _, o := range objects {
		if o.X+o.W > h.FieldW {
			f["field_w"] = ReasonRange
		}
		if o.Y+o.H > h.FieldH {
			f["field_h"] = ReasonRange
		}
	}
	return f.Err()
}

// ObjectInput is the body of POST /halls/{id}/objects; every field is required.
type ObjectInput struct {
	Kind     *ObjectKind `json:"kind"`
	Label    *string     `json:"label"`
	Shape    *Shape      `json:"shape"`
	X        *int        `json:"x"`
	Y        *int        `json:"y"`
	W        *int        `json:"w"`
	H        *int        `json:"h"`
	Rotation *int        `json:"rotation"`
	Seats    *int        `json:"seats"`
}

// ObjectPatch is the body of PATCH /objects/{id}. It has no kind: an object keeps the kind it was
// created with, and the strict decoder turns a kind in the body into validation_failed.
type ObjectPatch struct {
	Label    *string `json:"label"`
	Shape    *Shape  `json:"shape"`
	X        *int    `json:"x"`
	Y        *int    `json:"y"`
	W        *int    `json:"w"`
	H        *int    `json:"h"`
	Rotation *int    `json:"rotation"`
	Seats    *int    `json:"seats"`
}

// Empty reports whether the patch changes nothing.
func (p ObjectPatch) Empty() bool {
	return p.Label == nil && p.Shape == nil && p.X == nil && p.Y == nil && p.W == nil && p.H == nil &&
		p.Rotation == nil && p.Seats == nil
}

// NewObject checks a POST body against the hall and returns the object to insert. Label uniqueness is
// left to the unique index, which also holds under concurrent requests.
func NewObject(hall Hall, in ObjectInput) (HallObject, error) {
	f := Fields{}
	o := HallObject{
		HallID:   hall.ID,
		Label:    strings.TrimSpace(deref(in.Label)),
		X:        f.Int("x", in.X, 0, maxInt),
		Y:        f.Int("y", in.Y, 0, maxInt),
		W:        f.Int("w", in.W, ObjectSizeMin, ObjectSizeMax),
		H:        f.Int("h", in.H, ObjectSizeMin, ObjectSizeMax),
		Rotation: f.Int("rotation", in.Rotation, 0, RotationMax),
		Seats:    f.Int("seats", in.Seats, 0, SeatsMax),
	}
	if in.Kind == nil {
		f["kind"] = ReasonRequired
	} else {
		o.Kind = *in.Kind
	}
	if in.Shape == nil {
		f["shape"] = ReasonRequired
	} else {
		o.Shape = *in.Shape
	}
	if in.Label == nil {
		f["label"] = ReasonRequired
	}
	checkObject(f, "", o, hall)
	if err := f.Err(); err != nil {
		return HallObject{}, err
	}
	return o, nil
}

// PatchObject applies a PATCH body to o and checks the whole result against the hall.
func PatchObject(o HallObject, hall Hall, p ObjectPatch) (HallObject, error) {
	if p.Label != nil {
		o.Label = strings.TrimSpace(*p.Label)
	}
	if p.Shape != nil {
		o.Shape = *p.Shape
	}
	setInt(&o.X, p.X)
	setInt(&o.Y, p.Y)
	setInt(&o.W, p.W)
	setInt(&o.H, p.H)
	setInt(&o.Rotation, p.Rotation)
	setInt(&o.Seats, p.Seats)
	f := Fields{}
	checkObject(f, "", o, hall)
	if err := f.Err(); err != nil {
		return HallObject{}, err
	}
	return o, nil
}

// ObjectGeometry is one element of PUT /halls/{id}/layout: where an object stands after a drag.
type ObjectGeometry struct {
	ID       string `json:"id"`
	X        *int   `json:"x"`
	Y        *int   `json:"y"`
	W        *int   `json:"w"`
	H        *int   `json:"h"`
	Rotation *int   `json:"rotation"`
}

// LayoutInput is the body of PUT /halls/{id}/layout.
type LayoutInput struct {
	Objects []ObjectGeometry `json:"objects"`
}

// CheckLayout checks a batch before any object is read: the list is given, every element names an id
// once and carries every number. Fields are named objects[i].x (tech.md §8 v5).
func CheckLayout(in LayoutInput) error {
	f := Fields{}
	if in.Objects == nil {
		f["objects"] = ReasonRequired
		return f.Err()
	}
	seen := map[string]bool{}
	for i, g := range in.Objects {
		name := func(field string) string { return fmt.Sprintf("objects[%d].%s", i, field) }
		switch {
		case g.ID == "":
			f[name("id")] = ReasonRequired
		case seen[g.ID]:
			f[name("id")] = ReasonTaken
		}
		seen[g.ID] = true
		f.Int(name("x"), g.X, 0, maxInt)
		f.Int(name("y"), g.Y, 0, maxInt)
		f.Int(name("w"), g.W, ObjectSizeMin, ObjectSizeMax)
		f.Int(name("h"), g.H, ObjectSizeMin, ObjectSizeMax)
		f.Int(name("rotation"), g.Rotation, 0, RotationMax)
	}
	return f.Err()
}

// ApplyLayout moves current[i] to in.Objects[i] and checks every result against the hall. The caller
// passes the objects in the order of the batch, after CheckLayout passed.
func ApplyLayout(hall Hall, current []HallObject, in LayoutInput) ([]HallObject, error) {
	if len(current) != len(in.Objects) {
		return nil, fmt.Errorf("apply layout: %d objects for %d elements", len(current), len(in.Objects))
	}
	f := Fields{}
	out := make([]HallObject, len(current))
	for i, g := range in.Objects {
		o := current[i]
		setInt(&o.X, g.X)
		setInt(&o.Y, g.Y)
		setInt(&o.W, g.W)
		setInt(&o.H, g.H)
		setInt(&o.Rotation, g.Rotation)
		checkObject(f, fmt.Sprintf("objects[%d].", i), o, hall)
		out[i] = o
	}
	if err := f.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// LabelTaken is the answer to a label another live table or bar seat of the hall already holds.
func LabelTaken() error {
	return &ValidationError{Fields: map[string]string{"label": ReasonTaken}}
}

// HallNameTaken is the answer to a hall name the venue already uses.
func HallNameTaken() error {
	return &ValidationError{Fields: map[string]string{"name": ReasonTaken}}
}

// checkObject records every rule of tech.md §8 v5 the object breaks. A field that already failed keeps
// its first reason. Bounds use the unrotated box: a rotated corner may cross the edge.
func checkObject(f Fields, prefix string, o HallObject, hall Hall) {
	set := func(field, reason string) {
		if _, failed := f[prefix+field]; !failed {
			f[prefix+field] = reason
		}
	}
	if o.Kind != "" && !o.Kind.Valid() {
		set("kind", ReasonFormat)
	}
	if o.Shape != "" && !o.Shape.Valid() {
		set("shape", ReasonFormat)
	}
	n := utf8.RuneCountInString(o.Label)
	switch {
	case o.Kind.Serviceable() && n == 0:
		set("label", ReasonRequired)
	case n > LabelMax:
		set("label", ReasonLength)
	}
	inRange := func(field string, v, lo, hi int) bool {
		if v < lo || v > hi {
			set(field, ReasonRange)
			return false
		}
		return true
	}
	wOK := inRange("w", o.W, ObjectSizeMin, ObjectSizeMax)
	hOK := inRange("h", o.H, ObjectSizeMin, ObjectSizeMax)
	inRange("rotation", o.Rotation, 0, RotationMax)
	inRange("seats", o.Seats, 0, SeatsMax)
	if wOK {
		inRange("x", o.X, 0, hall.FieldW-o.W)
	}
	if hOK {
		inRange("y", o.Y, 0, hall.FieldH-o.H)
	}
}

// maxInt is the upper bound of a coordinate before the hall's own bound applies.
const maxInt = int(^uint(0) >> 1)

// HallName trims a hall name and keeps it within HallNameMax characters.
func (f Fields) HallName(name, raw string) string {
	return f.text(name, strings.TrimSpace(raw), 1, HallNameMax)
}

// Int wants a number in [lo, hi]: a missing one is required, one outside is out of range.
func (f Fields) Int(name string, v *int, lo, hi int) int {
	switch {
	case v == nil:
		f[name] = ReasonRequired
		return 0
	case *v < lo || *v > hi:
		f[name] = ReasonRange
		return *v
	}
	return *v
}

func setInt(dst *int, v *int) {
	if v != nil {
		*dst = *v
	}
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
