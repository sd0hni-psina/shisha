package layout

import (
	"fmt"
	"net/http"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

// Handler parses the request, calls the service and writes the answer; no SQL and no rules here.
type Handler struct {
	svc   *Service
	guard func(http.Handler) http.Handler
}

func NewHandler(svc *Service, guard func(http.Handler) http.Handler) *Handler {
	return &Handler{svc: svc, guard: guard}
}

func (h *Handler) Register(mux *http.ServeMux) {
	routes := map[string]http.HandlerFunc{
		"POST /api/v1/halls":                   h.createHall,
		"PATCH /api/v1/halls/{hall_id}":        h.updateHall,
		"DELETE /api/v1/halls/{hall_id}":       h.deleteHall,
		"POST /api/v1/halls/{hall_id}/objects": h.createObject,
		"PATCH /api/v1/objects/{object_id}":    h.updateObject,
		"DELETE /api/v1/objects/{object_id}":   h.archiveObject,
		"PUT /api/v1/halls/{hall_id}/layout":   h.placeObjects,
	}
	for pattern, fn := range routes {
		mux.Handle(pattern, h.guard(fn))
	}
}

func editor(r *http.Request) (Editor, error) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		return Editor{}, fmt.Errorf("layout: no claims: %w", domain.ErrUnauthorized)
	}
	return Editor{VenueID: claims.VenueID, Role: claims.Role}, nil
}

// decode reads the claims and the body; a failure is already written when ok is false.
func decode(w http.ResponseWriter, r *http.Request, body any) (Editor, bool) {
	e, err := editor(r)
	if err == nil && body != nil {
		err = httpx.DecodeJSON(w, r, body)
	}
	if err != nil {
		httpx.WriteError(w, r, err)
		return Editor{}, false
	}
	return e, true
}

func reply[T any](w http.ResponseWriter, r *http.Request, status int, v T, err error) {
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, status, v)
}

func done(w http.ResponseWriter, r *http.Request, err error) {
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) createHall(w http.ResponseWriter, r *http.Request) {
	var in domain.HallInput
	e, ok := decode(w, r, &in)
	if !ok {
		return
	}
	hall, err := h.svc.CreateHall(r.Context(), e, in)
	reply(w, r, http.StatusCreated, hall, err)
}

func (h *Handler) updateHall(w http.ResponseWriter, r *http.Request) {
	var in domain.HallInput
	e, ok := decode(w, r, &in)
	if !ok {
		return
	}
	hall, err := h.svc.UpdateHall(r.Context(), e, r.PathValue("hall_id"), in)
	reply(w, r, http.StatusOK, hall, err)
}

func (h *Handler) deleteHall(w http.ResponseWriter, r *http.Request) {
	e, ok := decode(w, r, nil)
	if !ok {
		return
	}
	done(w, r, h.svc.DeleteHall(r.Context(), e, r.PathValue("hall_id")))
}

func (h *Handler) createObject(w http.ResponseWriter, r *http.Request) {
	var in domain.ObjectInput
	e, ok := decode(w, r, &in)
	if !ok {
		return
	}
	o, err := h.svc.CreateObject(r.Context(), e, r.PathValue("hall_id"), in)
	reply(w, r, http.StatusCreated, o, err)
}

func (h *Handler) updateObject(w http.ResponseWriter, r *http.Request) {
	var p domain.ObjectPatch
	e, ok := decode(w, r, &p)
	if !ok {
		return
	}
	o, err := h.svc.UpdateObject(r.Context(), e, r.PathValue("object_id"), p)
	reply(w, r, http.StatusOK, o, err)
}

func (h *Handler) archiveObject(w http.ResponseWriter, r *http.Request) {
	e, ok := decode(w, r, nil)
	if !ok {
		return
	}
	done(w, r, h.svc.ArchiveObject(r.Context(), e, r.PathValue("object_id")))
}

func (h *Handler) placeObjects(w http.ResponseWriter, r *http.Request) {
	var in domain.LayoutInput
	e, ok := decode(w, r, &in)
	if !ok {
		return
	}
	objects, err := h.svc.PlaceObjects(r.Context(), e, r.PathValue("hall_id"), in)
	reply(w, r, http.StatusOK, objects, err)
}
