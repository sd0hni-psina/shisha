package httpx

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"

	"shisha/server/internal/domain"
)

// maxBodyBytes caps request bodies; no endpoint of tech.md §8 needs more than a layout batch.
const maxBodyBytes = 1 << 20

// JSON writes v with the given status. An encoding failure after the header is only logged:
// the status line is already on the wire.
func JSON(w http.ResponseWriter, r *http.Request, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		loggerFrom(r.Context()).ErrorContext(r.Context(), "write json response",
			"err", err, "request_id", RequestIDFrom(r.Context()))
	}
}

// DecodeJSON reads exactly one JSON value into dst. Any failure is a validation error on "body",
// so handlers answer 400 validation_failed without their own parsing branches.
func DecodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return bodyError(err)
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return bodyError(errors.New("body must hold a single JSON value"))
	}
	return nil
}

// DecodeOptionalJSON is DecodeJSON for a request whose body is itself optional: no bytes at all
// leaves dst at its zero value instead of failing with "body EOF" (tech.md §8 v13, POST
// /objects/{object_id}/hookah's started_offset_sec). A body that is present still has to be exactly
// one JSON value under the same rules as DecodeJSON.
func DecodeOptionalJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return nil
		}
		return bodyError(err)
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return bodyError(errors.New("body must hold a single JSON value"))
	}
	return nil
}

func bodyError(cause error) error {
	var tooLarge *http.MaxBytesError
	reason := cause.Error()
	if errors.As(cause, &tooLarge) {
		reason = fmt.Sprintf("body exceeds %d bytes", tooLarge.Limit)
	}
	return &domain.ValidationError{Fields: map[string]string{"body": reason}}
}
