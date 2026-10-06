package domain

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

// Reasons in details.fields of validation_failed (tech.md §8 v4).
const (
	ReasonRequired = "required"
	ReasonLength   = "length"
	ReasonFormat   = "format"
	ReasonTaken    = "taken"
	// ReasonRange is a number outside its bounds, an object past the edge of the field included (v5).
	ReasonRange = "range"
)

// Field limits of tech.md §8 v4, in characters.
const (
	DisplayNameMax = 40
	VenueNameMax   = 80
	EmailMin       = 3
	EmailMax       = 254
	PasswordMin    = 8
	PasswordMax    = 128
)

var (
	joinCodePattern = regexp.MustCompile(`^[0-9]{4}$`)
	deviceIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
)

// Fields collects the reasons of one request's failed fields; the checks return the cleaned value.
type Fields map[string]string

// Err is a *ValidationError when a field failed, nil otherwise.
func (f Fields) Err() error {
	if len(f) == 0 {
		return nil
	}
	return &ValidationError{Fields: f}
}

// DisplayName trims a staff name and keeps it within DisplayNameMax characters.
func (f Fields) DisplayName(name, raw string) string {
	return f.text(name, strings.TrimSpace(raw), 1, DisplayNameMax)
}

// VenueName trims a venue name and keeps it within VenueNameMax characters.
func (f Fields) VenueName(name, raw string) string {
	return f.text(name, strings.TrimSpace(raw), 1, VenueNameMax)
}

// Email trims an address and wants an @ with something on both sides. The mailbox is never
// contacted, so a stricter grammar would only refuse real addresses.
func (f Fields) Email(name, raw string) string {
	v := f.text(name, strings.TrimSpace(raw), EmailMin, EmailMax)
	if v == "" {
		return ""
	}
	at := strings.Index(v, "@")
	if at <= 0 || at == len(v)-1 {
		f[name] = ReasonFormat
		return ""
	}
	return v
}

// Password is taken as typed: spaces are part of it.
func (f Fields) Password(name, raw string) string {
	return f.text(name, raw, PasswordMin, PasswordMax)
}

// JoinCode wants exactly four ASCII digits.
func (f Fields) JoinCode(name, raw string) string {
	return f.pattern(name, raw, joinCodePattern)
}

// DeviceID wants the client-generated id of tech.md §8 v4.
func (f Fields) DeviceID(name, raw string) string {
	return f.pattern(name, raw, deviceIDPattern)
}

func (f Fields) text(name, v string, minLen, maxLen int) string {
	n := utf8.RuneCountInString(v)
	switch {
	case n == 0:
		f[name] = ReasonRequired
		return ""
	case n < minLen || n > maxLen:
		f[name] = ReasonLength
		return ""
	}
	return v
}

func (f Fields) pattern(name, v string, re *regexp.Regexp) string {
	switch {
	case v == "":
		f[name] = ReasonRequired
		return ""
	case !re.MatchString(v):
		f[name] = ReasonFormat
		return ""
	}
	return v
}
